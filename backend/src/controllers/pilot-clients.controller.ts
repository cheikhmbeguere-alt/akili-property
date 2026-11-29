import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';
import { trouverSciExistante } from '../services/pennylane-cabinet.service';
import {
  PiloteNonConfigure, clientPilote, clientsPilote, immobilierProbable, societesPilote, versSocieteCabinet,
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
