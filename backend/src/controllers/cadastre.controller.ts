import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest, getAuthorizedSciIds } from '../middleware/auth.middleware';
import { ImmeublePropose, LocalCadastre, proposer } from '../services/cadastre.service';

// Biens proposés depuis le cadastre pour UNE SCI : immeubles (une adresse) et
// lots (un local). Lecture de la SCI sous RLS + contrôle des SCI autorisées :
// on ne propose et ne crée que pour une SCI que l'utilisateur gère.

interface SciCible { id: number; code: string; name: string; siret: string | null; tenant_id: number | null }

async function sciAutorisee(req: AuthRequest, sciId: number): Promise<SciCible | { erreur: number; message: string }> {
  if (!Number.isInteger(sciId) || sciId <= 0) return { erreur: 400, message: 'SCI invalide' };
  const { role, id, tenantId } = req.user!;
  if (role !== 'superadmin') {
    const autorisees = await getAuthorizedSciIds(id, role, tenantId ?? null);
    if (!autorisees.includes(sciId)) return { erreur: 403, message: 'SCI non autorisée' };
  }
  const r = await pool.query<SciCible>('SELECT id, code, name, siret, tenant_id FROM sci WHERE id = $1', [sciId]);
  if (!r.rows[0]) return { erreur: 404, message: 'SCI introuvable' };
  return r.rows[0];
}

const sirenDe = (siret: string | null) => {
  const c = (siret ?? '').replace(/\D/g, '');
  return c.length >= 9 ? c.slice(0, 9) : null;
};

async function locauxDe(siren: string): Promise<LocalCadastre[]> {
  const r = await pool.query<LocalCadastre>(
    `SELECT millesime, code_insee, nom_commune, prefixe, section, numero_parcelle, batiment, entree,
            niveau, porte, numero_voirie, indice_de_repetition, code_voie_majic, nature_voie, nom_voie
       FROM cadastre_locaux WHERE siren = $1`, [siren]);
  return r.rows;
}

interface ImmeubleEtat extends ImmeublePropose {
  existant: { id: number; code: string; lie: boolean } | null;
  lots: (ImmeublePropose['lots'][number] & { existant: boolean })[];
  a_creer: number;
}

// Rapproche la proposition de ce qui existe déjà (par référence cadastrale).
async function etat(sci: SciCible, propositions: ImmeublePropose[]): Promise<ImmeubleEtat[]> {
  if (propositions.length === 0) return [];
  const refs = propositions.map(p => p.ref);
  const imm = await pool.query(
    `SELECT i.id, i.code, i.cadastre_ref,
            EXISTS (SELECT 1 FROM sci_immeuble si WHERE si.immeuble_id = i.id AND si.sci_id = $3) AS lie
       FROM immeubles i
      WHERE i.cadastre_ref = ANY($1) AND i.tenant_id IS NOT DISTINCT FROM $2`,
    [refs, sci.tenant_id, sci.id]);
  const parRef = new Map(imm.rows.map((r: any) => [r.cadastre_ref, r]));
  const ids = imm.rows.map((r: any) => r.id);
  const lots = ids.length
    ? await pool.query('SELECT immeuble_id, cadastre_ref FROM lots WHERE immeuble_id = ANY($1) AND cadastre_ref IS NOT NULL', [ids])
    : { rows: [] as any[] };
  const lotsExistants = new Set(lots.rows.map((r: any) => `${r.immeuble_id}|${r.cadastre_ref}`));

  return propositions.map(p => {
    const e: any = parRef.get(p.ref);
    const lotsEtat = p.lots.map(l => ({ ...l, existant: !!e && lotsExistants.has(`${e.id}|${l.ref}`) }));
    const a_creer = lotsEtat.filter(l => !l.existant).length + (e ? 0 : 1) + (e && !e.lie ? 1 : 0);
    return { ...p, existant: e ? { id: e.id, code: e.code, lie: e.lie } : null, lots: lotsEtat, a_creer };
  });
}

export const propositions = async (req: AuthRequest, res: Response) => {
  try {
    const sci = await sciAutorisee(req, Number(req.query.sci_id));
    if ('erreur' in sci) return res.status(sci.erreur).json({ error: sci.message });
    const siren = sirenDe(sci.siret);
    if (!siren) {
      return res.json({ sci: { id: sci.id, code: sci.code, nom: sci.name }, siren: null, millesime: null, immeubles: [],
        message: "Cette SCI n'a pas de SIRET : renseignez-le pour retrouver ses biens au cadastre." });
    }
    const locaux = await locauxDe(siren);
    const millesime = locaux[0]?.millesime ?? null;
    const immeubles = await etat(sci, proposer(locaux));
    res.json({
      sci: { id: sci.id, code: sci.code, nom: sci.name }, siren, millesime, immeubles,
      message: locaux.length ? null : "Aucun local au cadastre pour ce SIREN (ou référentiel pas encore actualisé pour cette société).",
    });
  } catch (e) {
    console.error('[cadastre] propositions:', e);
    res.status(500).json({ error: 'Lecture du cadastre impossible' });
  }
};

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');

// Code d'immeuble : unique sur TOUTE la base (contrainte globale), mais la RLS
// masque les codes des autres clients. On essaie donc l'insertion sous un point
// de reprise et on suffixe le code en cas de collision.
async function insererImmeuble(client: any, base: string, valeurs: any[]): Promise<number> {
  const racine = base.slice(0, 44);
  for (let n = 1; n <= 50; n++) {
    const code = n === 1 ? racine : `${racine}-${n}`;
    await client.query('SAVEPOINT code_immeuble');
    try {
      const r = await client.query(
        `INSERT INTO immeubles (code, name, address, city, postal_code, tenant_id, cadastre_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [code, ...valeurs]);
      await client.query('RELEASE SAVEPOINT code_immeuble');
      return r.rows[0].id;
    } catch (e: any) {
      await client.query('ROLLBACK TO SAVEPOINT code_immeuble');
      if (!(e?.code === '23505' && e?.constraint === 'immeubles_code_key')) throw e;
    }
  }
  throw new Error(`Aucun code libre pour ${racine}`);
}

export const creer = async (req: AuthRequest, res: Response) => {
  const sciId = Number(req.body?.sci_id);
  const refs: unknown = req.body?.refs;
  if (!Array.isArray(refs) || refs.length === 0 || refs.some(r => typeof r !== 'string')) {
    return res.status(400).json({ error: 'Choisissez au moins un immeuble' });
  }
  const sci = await sciAutorisee(req, sciId).catch(() => null);
  if (!sci) return res.status(500).json({ error: 'Lecture de la SCI impossible' });
  if ('erreur' in sci) return res.status(sci.erreur).json({ error: sci.message });
  const siren = sirenDe(sci.siret);
  if (!siren) return res.status(400).json({ error: "Cette SCI n'a pas de SIRET" });
  if (sci.tenant_id == null) return res.status(400).json({ error: "Cette SCI n'est rattachée à aucun client" });

  const voulus = new Set(refs as string[]);
  const client = await pool.connect();
  const bilan = { immeubles_crees: 0, immeubles_lies: 0, lots_crees: 0 };
  try {
    const props = (await etat(sci, proposer(await locauxDe(siren)))).filter(p => voulus.has(p.ref));
    if (props.length === 0) return res.status(400).json({ error: 'Aucun des immeubles choisis ne figure au cadastre de cette SCI' });

    await client.query('BEGIN');
    for (const p of props) {
      let immeubleId: number;
      if (p.existant) {
        immeubleId = p.existant.id;
      } else {
        immeubleId = await insererImmeuble(client, slug(`${p.code_postal ?? p.ville ?? p.insee} ${p.nom}`) || `CAD-${sci.code}`,
          [p.nom.slice(0, 255), p.adresse, p.ville?.slice(0, 100) ?? null, p.code_postal, sci.tenant_id, p.ref]);
        bilan.immeubles_crees++;
      }
      if (!p.existant?.lie) {
        await client.query(
          'INSERT INTO sci_immeuble (sci_id, immeuble_id) VALUES ($1, $2) ON CONFLICT (sci_id, immeuble_id) DO NOTHING',
          [sci.id, immeubleId]);
        if (p.existant) bilan.immeubles_lies++;
      }
      const codesPris = new Set(
        (await client.query('SELECT code FROM lots WHERE immeuble_id = $1', [immeubleId])).rows.map((x: any) => x.code));
      for (const lot of p.lots.filter(l => !l.existant)) {
        let code = lot.code.slice(0, 46);
        for (let n = 2; codesPris.has(code); n++) code = `${lot.code.slice(0, 46)}-${n}`;
        codesPris.add(code);
        await client.query(
          `INSERT INTO lots (immeuble_id, code, name, surface, floor, type, description, cadastre_ref)
           VALUES ($1, $2, $3, 0, $4, NULL, $5, $6)`,
          [immeubleId, code, lot.nom.slice(0, 255), lot.etage, lot.description, lot.ref]);
        bilan.lots_crees++;
      }
    }
    await client.query('COMMIT');
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'cadastre', $2, $3)`,
      [req.user!.id, sci.id, JSON.stringify({ sci: sci.code, refs: props.map(p => p.ref), ...bilan })]);
    res.status(201).json(bilan);
  } catch (e: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[cadastre] creer:', e);
    if (e?.code === '23505') {
      return res.status(409).json({ error: "Un de ces immeubles existe déjà pour une autre SCI du client que vous ne gérez pas. Demandez à l'administrateur du client." });
    }
    res.status(500).json({ error: 'La création a échoué ; rien n’a été enregistré.' });
  } finally {
    client.release();
  }
};
