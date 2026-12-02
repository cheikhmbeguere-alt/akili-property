// Connecteur Claude : interrupteur par client et applications connectees.
// Routes de l'application (JWT de l'appli), pas du protocole MCP.
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 6.
//   PUT    /tenants/:id               interrupteur trois etats (superadmin seul)
//   GET    /tenants/:id/connexions    connexions actives d'un client (superadmin)
//   DELETE /tenants/:id/connexions    coupe toutes les connexions du client (superadmin)
//   GET    /mes-connexions            mes applications connectees
//   DELETE /mes-connexions/:famille   couper l'une d'elles
// oauth_* n'a pas de RLS : on filtre nous-memes par user_id / tenant_id.
// Une connexion « Tous les clients » (tenant_id NULL) n'appartient a aucun client :
// elle n'apparait que dans « mes-connexions » de son superadmin, qui la coupe la.
import { Router, type Response } from 'express';
import { authMiddleware, type AuthRequest } from '../middleware/auth.middleware';
import pool, { rawPool } from '../config/database';
import { revoquerFamille, revoquerTenant } from './oauth/service';

const router = Router();
router.use(authMiddleware);

const MODES = ['eteint', 'cabinet', 'client'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// requireRole laisse toujours passer le superadmin : ici on exige le superadmin lui-meme.
function superadminSeul(req: AuthRequest, res: Response): boolean {
  if (req.user?.role === 'superadmin') return true;
  res.status(403).json({ error: 'Réservé au superadmin' });
  return false;
}

/** Connexions actives : une famille avec un renouvellement non consomme, non expire, sans revocation. */
async function connexionsActives(filtre: { userId?: number; tenantId?: number }) {
  const { rows } = await pool.query(
    `SELECT r.famille, c.nom AS client, t.name AS tenant, r.tenant_id, r.user_id, u.email,
            (SELECT min(f.cree_le) FROM oauth_jetons f WHERE f.famille = r.famille) AS cree_le,
            (SELECT max(a.dernier_usage) FROM oauth_jetons a WHERE a.famille = r.famille AND a.type = 'acces') AS dernier_usage
       FROM oauth_jetons r
       JOIN oauth_clients c ON c.client_id = r.client_id
       LEFT JOIN tenants t ON t.id = r.tenant_id
       LEFT JOIN users u ON u.id = r.user_id
      WHERE r.type = 'renouvellement' AND r.dernier_usage IS NULL AND r.expire_le > now()
        AND NOT EXISTS (SELECT 1 FROM oauth_jetons x WHERE x.famille = r.famille AND x.revoque_le IS NOT NULL)
        AND ($1::int IS NULL OR r.user_id = $1)
        AND ($2::int IS NULL OR r.tenant_id = $2)
      ORDER BY cree_le DESC, r.famille`,
    [filtre.userId ?? null, filtre.tenantId ?? null],
  );
  return rows;
}

router.put('/tenants/:id', async (req: AuthRequest, res: Response) => {
  if (!superadminSeul(req, res)) return;
  const id = Number(req.params.id);
  const mode = req.body?.mode;
  if (!Number.isInteger(id) || !MODES.includes(mode)) {
    return res.status(400).json({ error: 'Mode invalide (eteint, cabinet ou client)' });
  }
  try {
    const r = await pool.query('UPDATE tenants SET connecteur_claude = $1 WHERE id = $2 RETURNING id', [mode, id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Client introuvable' });
    // Eteindre coupe aussi les connexions : rallumer ne doit pas restaurer d'anciens jetons.
    // Passer en `cabinet` coupe de meme celles des comptes du client (les superadmins gardent les leurs).
    if (mode === 'eteint') await revoquerTenant(id);
    else if (mode === 'cabinet') await revoquerTenant(id, { saufSuperadmins: true });
    res.json({ id, mode });
  } catch (e) {
    console.error('connecteur interrupteur error:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.get('/tenants/:id/connexions', async (req: AuthRequest, res: Response) => {
  if (!superadminSeul(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Client invalide' });
  try {
    res.json(await connexionsActives({ tenantId: id }));
  } catch (e) {
    console.error('connecteur connexions error:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/tenants/:id/connexions', async (req: AuthRequest, res: Response) => {
  if (!superadminSeul(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Client invalide' });
  try {
    await revoquerTenant(id);
    res.json({ ok: true });
  } catch (e) {
    console.error('connecteur coupure error:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.get('/mes-connexions', async (req: AuthRequest, res: Response) => {
  try {
    const rows = await connexionsActives({ userId: req.user!.id });
    // tenant_id NULL = connexion « Tous les clients » d'un superadmin (spec § 14).
    res.json(rows.map(({ famille, client, tenant, tenant_id, cree_le, dernier_usage }) =>
      ({ famille, client, tenant, tous_clients: tenant_id === null, cree_le, dernier_usage })));
  } catch (e) {
    console.error('connecteur mes-connexions error:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/mes-connexions/:famille', async (req: AuthRequest, res: Response) => {
  const famille = req.params.famille;
  if (!UUID.test(famille)) return res.status(404).json({ error: 'Connexion introuvable' });
  try {
    const { rows } = await rawPool.query('SELECT 1 FROM oauth_jetons WHERE famille = $1 AND user_id = $2 LIMIT 1', [famille, req.user!.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Connexion introuvable' });
    await revoquerFamille(famille);
    res.json({ ok: true });
  } catch (e) {
    console.error('connecteur coupure error:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

export default router;
