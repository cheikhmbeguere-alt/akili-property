import { Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';
import { trouverSciExistante } from '../services/pennylane-cabinet.service';
import {
  PiloteNonConfigure, clientPilote, contactsPilote, clientsPilote, immobilierProbable, societesPilote, versSocieteCabinet,
} from '../services/pilot-clients.service';
import { executerRattachement, repondreErreur, scisConnues } from './pennylane-cabinet.controller';

function erreur(res: Response, e: unknown, contexte: string) {
  if (e instanceof PiloteNonConfigure) return res.status(503).json({ error: e.message, code: 'PILOTE_NON_CONFIGURE' });
  if (e && typeof e === 'object' && 'code' in e && typeof (e as any).code === 'string' && /^(ECONNREFUSED|ENOTFOUND|28P01|3D000)$/.test((e as any).code)) {
    console.error('[pilot-clients] base injoignable:', (e as any).code);
    return res.status(502).json({ error: 'Base akili-pilot injoignable' });
  }
  return repondreErreur(res, e, `pilot-clients ${contexte}`);
}

// GET /api/pilot-clients : clients akili-pilot + client akiliproperty lié
export const listerClients = async (_req: AuthRequest, res: Response) => {
  try {
    const clients = await clientsPilote();
    const lies = await pool.query('SELECT id, name, pilot_client_id FROM tenants WHERE pilot_client_id IS NOT NULL');
    const parPilote = new Map(lies.rows.map((t: any) => [t.pilot_client_id, { id: t.id, nom: t.name }]));
    res.json(clients.map(c => ({ ...c, tenant: parPilote.get(c.id) ?? null })));
  } catch (e) { erreur(res, e, 'listerClients'); }
};

// GET /api/pilot-clients/:id/societes
export const listerSocietes = async (req: AuthRequest, res: Response) => {
  try {
    const client = await clientPilote(String(req.params.id));
    if (!client) return res.status(404).json({ error: 'Client akili-pilot introuvable' });
    const scis = await scisConnues();
    const societes = await societesPilote(client.id);
    res.json(societes.map(s => {
      const cle = versSocieteCabinet(s);
      const sci = trouverSciExistante(cle, scis);
      return {
        cle: cle.pennylaneId,
        nom: s.nom,
        siret: s.siret,
        forme_juridique: s.forme_juridique,
        adresse: s.adresse,
        pennylane: s.pennylane_company_id != null,
        ...immobilierProbable(s),
        rattachement: sci
          ? { sci_id: sci.id, sci_code: sci.code, tenant_id: sci.tenant_id, tenant_nom: sci.tenant_name }
          : null,
      };
    }));
  } catch (e) { erreur(res, e, 'listerSocietes'); }
};

// POST /api/pilot-clients/:id/importer { societes: cle[] }
// Le client akiliproperty est celui lié au client akili-pilot (créé au besoin).
export const importer = async (req: AuthRequest, res: Response) => {
  const ids: string[] = Array.isArray(req.body?.societes)
    ? req.body.societes.map((x: unknown) => String(x).trim()).filter(Boolean) : [];
  if (ids.length === 0) return res.status(400).json({ error: 'Aucune société sélectionnée' });
  if (ids.length > 300) return res.status(400).json({ error: 'Trop de sociétés en une fois (300 au plus)' });
  try {
    const client = await clientPilote(String(req.params.id));
    if (!client) return res.status(404).json({ error: 'Client akili-pilot introuvable' });
    // Catalogue = les sociétés de CE client seulement (rien n'est cru du front)
    const catalogue = (await societesPilote(client.id)).map(versSocieteCabinet);
    await executerRattachement(req, res, ids, catalogue,
      { pilotClient: { id: client.id, nom: client.nom } }, 'akili_pilot');
  } catch (e) { erreur(res, e, 'importer'); }
};

// ─── Accès des clients : contacts akili-pilot → comptes éditeurs ─────────────
// Contact du client entier → toutes les SCI importées du client ; contact d'une
// société → la SCI de cette société seulement. Un même e-mail cumule ses fiches.

interface LigneAcces {
  email: string;
  nom: string;
  portee: 'client' | 'societes';
  scis: { id: number; code: string; nom: string }[];
  non_importees: string[];          // sociétés du contact pas encore importées
  compte: { id: number; actif: boolean; role: string; gere: boolean } | null;
  action: 'creer' | 'mettre_a_jour' | 'a_jour' | 'conflit' | 'sans_sci';
  message: string;
}

async function planAcces(clientId: string) {
  const client = await clientPilote(clientId);
  if (!client) return { erreur: 404 as const };
  const t = await pool.query('SELECT id, name FROM tenants WHERE pilot_client_id = $1', [clientId]);
  if (!t.rows.length) return { erreur: 409 as const };
  const tenant = t.rows[0] as { id: number; name: string };

  const scisTenant = (await scisConnues()).filter(x => x.tenant_id === tenant.id);
  const contacts = await contactsPilote(clientId);

  // Regroupement par e-mail
  const parEmail = new Map<string, { nom: string; client: boolean; societes: typeof contacts[number]['societe'][] }>();
  for (const c of contacts) {
    const g = parEmail.get(c.email) ?? { nom: `${c.prenom} ${c.nom}`.trim(), client: false, societes: [] };
    if (c.societe) g.societes.push(c.societe); else g.client = true;
    parEmail.set(c.email, g);
  }

  const emails = [...parEmail.keys()];
  const users = emails.length
    ? (await pool.query('SELECT id, lower(email) AS email, role, is_active, tenant_id, pilot_gere FROM users WHERE lower(email) = ANY($1)', [emails])).rows
    : [];
  const userPar = new Map(users.map((u: any) => [u.email, u]));
  const permsActuelles = new Map<number, Set<number>>();
  if (users.length) {
    const p = await pool.query('SELECT user_id, sci_id FROM user_sci_permissions WHERE user_id = ANY($1)', [users.map((u: any) => u.id)]);
    for (const r of p.rows) {
      if (!permsActuelles.has(r.user_id)) permsActuelles.set(r.user_id, new Set());
      permsActuelles.get(r.user_id)!.add(r.sci_id);
    }
  }

  const lignes: LigneAcces[] = [];
  for (const [email, g] of parEmail) {
    const nonImportees: string[] = [];
    let scis: { id: number; code: string; nom: string }[];
    if (g.client) {
      scis = scisTenant.map(x => ({ id: x.id, code: x.code, nom: x.name }));
    } else {
      const vus = new Map<number, { id: number; code: string; nom: string }>();
      for (const so of g.societes) {
        const sci = trouverSciExistante(versSocieteCabinet(so!), scisTenant);
        if (sci) vus.set(sci.id, { id: sci.id, code: sci.code, nom: sci.name });
        else nonImportees.push(so!.nom);
      }
      scis = [...vus.values()];
    }
    const u: any = userPar.get(email);
    const compte = u ? { id: u.id, actif: u.is_active, role: u.role, gere: u.pilot_gere } : null;
    const base = { email, nom: g.nom, portee: (g.client ? 'client' : 'societes') as LigneAcces['portee'], scis, non_importees: nonImportees, compte };

    if (u && (u.tenant_id !== tenant.id || !['editor', 'viewer'].includes(u.role))) {
      lignes.push({ ...base, action: 'conflit', message: u.tenant_id !== tenant.id
        ? 'Un compte existe déjà avec cet e-mail chez un autre client : non modifié'
        : `Compte ${u.role} existant : non modifié` });
    } else if (scis.length === 0) {
      lignes.push({ ...base, action: 'sans_sci', message: 'Aucune de ses sociétés n\'est importée : pas d\'accès' });
    } else if (!u) {
      lignes.push({ ...base, action: 'creer', message: `Compte éditeur à créer (${scis.length} SCI)` });
    } else {
      const act = permsActuelles.get(u.id) ?? new Set<number>();
      const memes = act.size === scis.length && scis.every(x => act.has(x.id));
      lignes.push(memes && u.is_active && u.pilot_gere
        ? { ...base, action: 'a_jour', message: 'À jour' }
        : { ...base, action: 'mettre_a_jour', message: !u.is_active ? 'Compte à réactiver, droits à aligner' : 'Droits à aligner' });
    }
  }

  // Comptes gérés par akili-pilot qui n'ont plus de contact : à désactiver
  const retires = (await pool.query(
    `SELECT id, email, first_name, last_name FROM users
      WHERE tenant_id = $1 AND pilot_gere AND is_active AND NOT (lower(email) = ANY($2))`,
    [tenant.id, emails])).rows;

  return { client, tenant, lignes, retires, nb_contacts: contacts.length };
}

// GET /api/pilot-clients/:id/acces : aperçu, ne modifie rien
export const apercuAcces = async (req: AuthRequest, res: Response) => {
  try {
    const p = await planAcces(String(req.params.id));
    if ('erreur' in p) return res.status(p.erreur as number).json({ error: p.erreur === 404 ? 'Client akili-pilot introuvable' : 'Importez d\'abord les sociétés de ce client' });
    res.json({ tenant: p.tenant, lignes: p.lignes, retires: p.retires, nb_contacts: p.nb_contacts });
  } catch (e) { erreur(res, e, 'apercuAcces'); }
};

const motDePasseProvisoire = () => crypto.randomBytes(12).toString('base64url');

// POST /api/pilot-clients/:id/acces/synchroniser
// Crée les comptes manquants (mot de passe provisoire renvoyé UNE fois), aligne
// les droits SCI, désactive les comptes gérés dont le contact a disparu.
export const synchroniserAcces = async (req: AuthRequest, res: Response) => {
  try {
    const p = await planAcces(String(req.params.id));
    if ('erreur' in p) return res.status(p.erreur as number).json({ error: p.erreur === 404 ? 'Client akili-pilot introuvable' : 'Importez d\'abord les sociétés de ce client' });
    const resultats: any[] = [];
    let n = 0;
    for (const l of p.lignes) {
      if (l.action === 'conflit' || l.action === 'sans_sci' || l.action === 'a_jour') {
        resultats.push({ email: l.email, nom: l.nom, statut: l.action, message: l.message });
        continue;
      }
      const sp = `acces_${++n}`;
      await pool.query(`SAVEPOINT ${sp}`);
      try {
        let userId: number;
        let motDePasse: string | undefined;
        if (l.action === 'creer') {
          motDePasse = motDePasseProvisoire();
          const [prenom, ...reste] = l.nom.split(' ');
          const ins = await pool.query(
            `INSERT INTO users (email, password_hash, first_name, last_name, role, is_active, tenant_id, pilot_gere)
             VALUES ($1, $2, $3, $4, 'editor', true, $5, true) RETURNING id`,
            [l.email, await bcrypt.hash(motDePasse, 12), prenom || l.email, reste.join(' ') || '-', p.tenant.id]);
          userId = ins.rows[0].id;
        } else {
          userId = l.compte!.id;
          await pool.query('UPDATE users SET is_active = true, pilot_gere = true WHERE id = $1', [userId]);
        }
        await pool.query('DELETE FROM user_sci_permissions WHERE user_id = $1', [userId]);
        await pool.query(
          'INSERT INTO user_sci_permissions (user_id, sci_id) SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING',
          [userId, l.scis.map(x => x.id)]);
        await pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, $2, 'user', $3, $4)`,
          [req.user!.id, l.action === 'creer' ? 'create' : 'update', userId,
           JSON.stringify({ source: 'akili_pilot', email: l.email, sci_ids: l.scis.map(x => x.id) })]);
        await pool.query(`RELEASE SAVEPOINT ${sp}`);
        resultats.push({ email: l.email, nom: l.nom, statut: l.action === 'creer' ? 'cree' : 'mis_a_jour',
          message: `${l.scis.length} SCI : ${l.scis.map(x => x.code).join(', ')}`, mot_de_passe: motDePasse });
      } catch (e: any) {
        await pool.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        console.error('[pilot-clients] acces:', e?.code, e?.message);
        resultats.push({ email: l.email, nom: l.nom, statut: 'erreur', message: 'Erreur lors de la mise à jour du compte' });
      }
    }
    for (const r of p.retires) {
      await pool.query('UPDATE users SET is_active = false WHERE id = $1', [r.id]);
      await pool.query('DELETE FROM user_sci_permissions WHERE user_id = $1', [r.id]);
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'update', 'user', $2, $3)`,
        [req.user!.id, r.id, JSON.stringify({ source: 'akili_pilot', desactive: true, raison: 'contact absent d\'akili-pilot' })]);
      resultats.push({ email: r.email, nom: `${r.first_name} ${r.last_name}`, statut: 'desactive', message: 'Plus de contact dans akili-pilot : compte désactivé' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ tenant: p.tenant, resultats });
  } catch (e) { erreur(res, e, 'synchroniserAcces'); }
};
