import { Response, NextFunction } from 'express';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';
import {
  ErreurPennylaneCabinet,
  SciExistante,
  SocieteCabinet,
  adresseComplete,
  analyserBalance,
  detecterParIdentite,
  detectionBalanceEnCache,
  genererCode,
  planifierRattachement,
  slugifier,
  societesCabinet,
  trouverSciExistante,
} from '../services/pennylane-cabinet.service';

// ─── Garde : superadmin AKILI uniquement (requireRole ne suffit pas) ──────────
export const superadminSeulement = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Accès réservé au superadmin AKILI' });
  }
  next();
};

// Jamais de 401 vers le front : son intercepteur déconnecterait l'utilisateur.
// Un refus de Pennylane devient donc 502 (passerelle), un jeton absent 503.
export function repondreErreur(res: Response, e: unknown, contexte: string) {
  if (e instanceof ErreurPennylaneCabinet) {
    const status = e.code === 'JETON_ABSENT' ? 503 : e.code === 'DEBIT' ? 429 : 502;
    return res.status(status).json({ error: e.message, code: e.code });
  }
  console.error(`[pennylane-cabinet] ${contexte}:`, e instanceof Error ? e.message : e);
  return res.status(500).json({ error: 'Erreur serveur' });
}

export async function scisConnues(): Promise<SciExistante[]> {
  const r = await pool.query<SciExistante>(
    `SELECT s.id, s.code, s.name, s.siret, s.tenant_id, t.name AS tenant_name, s.pennylane_company_id
       FROM sci s LEFT JOIN tenants t ON t.id = s.tenant_id
      ORDER BY s.id`
  );
  return r.rows;
}

// ─── GET /api/pennylane-cabinet/societes[?rafraichir=1] ───────────────────────
export const listerSocietes = async (req: AuthRequest, res: Response) => {
  try {
    const societes = await societesCabinet({ rafraichir: req.query.rafraichir === '1' });
    const scis = await scisConnues();
    res.json(societes.map(s => {
      const identite = detecterParIdentite(s);
      const balance = detectionBalanceEnCache(s.pennylaneId);
      const sci = trouverSciExistante(s, scis);
      return {
        pennylane_id: s.pennylaneId,
        nom: s.nom,
        siren: s.siren,
        siret: s.siret,
        adresse: adresseComplete(s),
        code_naf: s.codeNaf,
        code_client: s.codeClient,
        immobilier: identite.immobilier || !!balance?.immobilier,
        raisons: [...identite.raisons, ...(balance?.raisons ?? [])],
        balance_analysee: !!balance,
        rattachement: sci
          ? { sci_id: sci.id, sci_code: sci.code, sci_nom: sci.name, tenant_id: sci.tenant_id, tenant_nom: sci.tenant_name }
          : null,
      };
    }));
  } catch (e) {
    repondreErreur(res, e, 'listerSocietes');
  }
};

// ─── POST /api/pennylane-cabinet/analyser { ids: string[] } (10 max) ──────────
// Lecture de la balance, une société après l'autre ; un échec n'arrête pas les autres.
export const analyserSocietes = async (req: AuthRequest, res: Response) => {
  const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map((x: unknown) => String(x).trim()).filter(Boolean) : [];
  if (ids.length === 0) return res.status(400).json({ error: 'ids requis' });
  if (ids.length > 10) return res.status(400).json({ error: '10 sociétés au plus par appel' });
  try {
    const connues = new Set((await societesCabinet()).map(s => s.pennylaneId));
    const resultats = [];
    for (const id of [...new Set(ids)]) {
      if (!connues.has(id)) { resultats.push({ pennylane_id: id, erreur: 'Société inconnue du cabinet' }); continue; }
      try {
        const d = await analyserBalance(id);
        resultats.push({ pennylane_id: id, immobilier: d.immobilier, raisons: d.raisons });
      } catch (e) {
        if (e instanceof ErreurPennylaneCabinet && (e.code === 'JETON_ABSENT' || e.code === 'JETON_REFUSE')) throw e;
        resultats.push({ pennylane_id: id, erreur: e instanceof Error ? e.message : 'Erreur' });
      }
    }
    res.json(resultats);
  } catch (e) {
    repondreErreur(res, e, 'analyserSocietes');
  }
};

// ─── POST /api/pennylane-cabinet/rattacher ────────────────────────────────────
// { tenantId } ou { nouveauClientNom }, et societes: [pennylaneId...]
// Idempotent : une société déjà rattachée (même id Pennylane ou même SIREN) n'est
// jamais recréée ; rattachée à un AUTRE client, elle n'est pas déplacée.
export const rattacher = async (req: AuthRequest, res: Response) => {
  const ids: string[] = Array.isArray(req.body?.societes)
    ? req.body.societes.map((x: unknown) => String(x).trim()).filter(Boolean) : [];
  const tenantIdBrut = req.body?.tenantId;
  const nouveauNom = typeof req.body?.nouveauClientNom === 'string' ? req.body.nouveauClientNom.trim() : '';
  if (ids.length === 0) return res.status(400).json({ error: 'Aucune société sélectionnée' });
  if (ids.length > 300) return res.status(400).json({ error: 'Trop de sociétés en une fois (300 au plus)' });
  if (!tenantIdBrut && !nouveauNom) return res.status(400).json({ error: 'Choisissez un client existant ou saisissez le nom d\'un nouveau client' });

  try {
    // Pennylane d'abord (aucune donnée du front n'est crue pour le nom/SIREN/adresse)
    const catalogue = await societesCabinet();
    await executerRattachement(req, res, ids, catalogue,
      { tenantId: tenantIdBrut ? Number(tenantIdBrut) : undefined, nouveauNom }, 'pennylane_cabinet');
  } catch (e) {
    repondreErreur(res, e, 'rattacher');
  }
};

// Clé d'une société sans identifiant Pennylane (sociétés venues d'akili-pilot) :
// elle sert au plan de rattachement, jamais stockée dans sci.pennylane_company_id.
export const PREFIXE_SANS_PENNYLANE = 'pilot:';

export interface ChoixClient {
  tenantId?: number;
  nouveauNom?: string;
  // Client akili-pilot d'origine : le tenant y est lié (tenants.pilot_client_id).
  pilotClient?: { id: string; nom: string };
}

// Crée / retrouve le client cible puis rattache chaque société du catalogue
// (idempotent, une société par point de reprise). Envoie la réponse.
export async function executerRattachement(
  req: AuthRequest, res: Response, ids: string[], catalogue: SocieteCabinet[],
  choix: ChoixClient, source: string,
) {
    // 1. Client cible
    let tenant: { id: number; name: string; cree: boolean };
    const tenantIdBrut = choix.tenantId;
    const nouveauNom = choix.nouveauNom ?? '';
    if (choix.pilotClient) {
      const pc = choix.pilotClient;
      const lie = await pool.query('SELECT id, name FROM tenants WHERE pilot_client_id = $1', [pc.id]);
      if (lie.rows.length) {
        tenant = { ...lie.rows[0], cree: false };
      } else {
        const slug = slugifier(pc.nom) || `client-${pc.id.slice(0, 8)}`;
        const exist = await pool.query('SELECT id, name, pilot_client_id FROM tenants WHERE slug = $1', [slug]);
        if (exist.rows.length && !exist.rows[0].pilot_client_id) {
          await pool.query('UPDATE tenants SET pilot_client_id = $1 WHERE id = $2', [pc.id, exist.rows[0].id]);
          tenant = { id: exist.rows[0].id, name: exist.rows[0].name, cree: false };
        } else {
          const slugLibre = exist.rows.length ? `${slug}-${pc.id.slice(0, 6).toLowerCase()}` : slug;
          const ins = await pool.query(
            'INSERT INTO tenants (name, slug, pilot_client_id) VALUES ($1, $2, $3) RETURNING id, name',
            [pc.nom, slugLibre, pc.id]);
          tenant = { ...ins.rows[0], cree: true };
          await pool.query(
            `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'tenant', $2, $3)`,
            [req.user!.id, tenant.id, JSON.stringify({ source, name: pc.nom, slug: slugLibre, pilot_client_id: pc.id })]
          );
        }
      }
    } else if (tenantIdBrut) {
      const r = await pool.query('SELECT id, name FROM tenants WHERE id = $1', [Number(tenantIdBrut)]);
      if (!r.rows.length) return res.status(404).json({ error: 'Client introuvable' });
      tenant = { ...r.rows[0], cree: false };
    } else {
      const slug = slugifier(nouveauNom);
      if (!slug) return res.status(400).json({ error: 'Nom de client invalide' });
      const exist = await pool.query('SELECT id, name FROM tenants WHERE slug = $1', [slug]);
      if (exist.rows.length) {
        tenant = { ...exist.rows[0], cree: false };
      } else {
        const ins = await pool.query('INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id, name', [nouveauNom, slug]);
        tenant = { ...ins.rows[0], cree: true };
        await pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'tenant', $2, $3)`,
          [req.user!.id, tenant.id, JSON.stringify({ source, name: nouveauNom, slug })]
        );
      }
    }

    // 2. Plan
    const scis = await scisConnues();
    const plan = planifierRattachement(ids, catalogue, scis, tenant.id);
    const codesPris = new Set(scis.map(s => s.code.toUpperCase()));

    // 3. Exécution, une société après l'autre, chacune sous un point de reprise :
    //    un échec n'annule pas les autres (la transaction de la requête continue).
    const resultats: any[] = [];
    let n = 0;
    for (const d of plan) {
      if (d.action === 'introuvable') {
        resultats.push({ pennylane_id: d.pennylaneId, statut: 'introuvable', message: 'Société absente du portefeuille Pennylane' });
        continue;
      }
      const base = { pennylane_id: d.societe.pennylaneId, nom: d.societe.nom };
      if (d.action === 'autre_client') {
        resultats.push({ ...base, statut: 'autre_client', sci_id: d.sci.id, sci_code: d.sci.code,
          message: `Déjà rattachée au client ${d.sci.tenant_name ?? 'sans client'} (SCI ${d.sci.code}) : non déplacée` });
        continue;
      }
      const sp = `rattacher_${++n}`;
      await pool.query(`SAVEPOINT ${sp}`);
      try {
        if (d.action === 'deja_rattachee') {
          const lier = d.lierPennylane && !!idPennylane(d.societe.pennylaneId);
          if (lier) {
            await pool.query('UPDATE sci SET pennylane_company_id = $1 WHERE id = $2', [d.societe.pennylaneId, d.sci.id]);
            await pool.query(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'update', 'sci', $2, $3)`,
              [req.user!.id, d.sci.id, JSON.stringify({ source, pennylane_company_id: d.societe.pennylaneId })]
            );
          }
          resultats.push({ ...base, statut: 'deja_rattachee', sci_id: d.sci.id, sci_code: d.sci.code,
            message: lier ? 'Déjà présente (SIREN identique), liée à Pennylane' : 'Déjà présente' });
        } else {
          const code = genererCode(d.societe.nom, codesPris);
          const siret = d.societe.siret ?? d.societe.siren;
          const ins = await pool.query(
            `INSERT INTO sci (code, name, siret, address, tenant_id, pennylane_company_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [code, d.societe.nom.slice(0, 255), siret, adresseComplete(d.societe), tenant.id, idPennylane(d.societe.pennylaneId)]
          );
          const sciId = ins.rows[0].id;
          await pool.query(
            `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'sci', $2, $3)`,
            [req.user!.id, sciId, JSON.stringify({ source, pennylane_company_id: idPennylane(d.societe.pennylaneId), tenant_id: tenant.id, code, siret })]
          );
          resultats.push({ ...base, statut: 'creee', sci_id: sciId, sci_code: code, message: `SCI ${code} créée` });
        }
        await pool.query(`RELEASE SAVEPOINT ${sp}`);
      } catch (e: any) {
        await pool.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        console.error('[pennylane-cabinet] rattacher:', e?.code, e?.message);
        resultats.push({ ...base, statut: 'erreur',
          message: e?.code === '23505' ? 'Conflit : cette société ou ce code existe déjà (réessayez)' : 'Erreur lors de la création' });
      }
    }

    res.json({ tenant, resultats });
}

const idPennylane = (cle: string) => (cle.startsWith(PREFIXE_SANS_PENNYLANE) ? null : cle);
