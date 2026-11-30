import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';

// Logo d'un client (tenant). Lecture : superadmin, ou utilisateur de ce client.
// Écriture : superadmin. Formats acceptés d'après les octets (pas l'extension) ;
// le SVG est refusé (il peut porter du script).
const TAILLE_MAX = 1_000_000;

function formatReel(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Identifiant de client valide (entier positif dans la plage int4)
const idValide = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Express 4 ne rattrape pas les rejets des fonctions async : chaque route
// répond 500 au lieu de laisser le rejet faire tomber le processus.
const protege = (f: (req: AuthRequest, res: Response) => Promise<unknown>) =>
  async (req: AuthRequest, res: Response) => {
    try { await f(req, res); }
    catch (e: any) {
      console.error('[logos-clients]', e?.message || e);
      if (!res.headersSent) res.status(500).json({ error: 'Opération sur le logo impossible' });
    }
  };

const peutLire = (req: AuthRequest, id: number) =>
  req.user!.role === 'superadmin' || Number(req.user!.tenantId) === id;

export const getLogo = protege(async (req, res) => {
  const id = idValide(req.params.id);
  if (id === null || !peutLire(req, id)) return res.status(404).end();
  // RLS de tenants : superadmin ou ligne de son propre client (contrôle doublé ci-dessus)
  const r = await pool.query('SELECT logo, logo_mime, logo_maj FROM tenants WHERE id = $1', [id]);
  const row = r.rows[0];
  if (!row?.logo) return res.status(404).end();
  res.setHeader('Content-Type', row.logo_mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(row.logo);
});

export const putLogo = protege(async (req, res) => {
  const id = idValide(req.params.id);
  const data = typeof req.body?.data === 'string' ? req.body.data : '';
  if (id === null || !data) return res.status(400).json({ error: 'Logo manquant' });
  const octets = Buffer.from(data.replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (octets.length === 0 || octets.length > TAILLE_MAX) return res.status(400).json({ error: 'Logo vide ou trop lourd (1 Mo au plus)' });
  const mime = formatReel(octets);
  if (!mime) return res.status(400).json({ error: 'Format refusé : PNG, JPEG ou WebP uniquement' });
  const r = await pool.query('UPDATE tenants SET logo = $1, logo_mime = $2, logo_maj = NOW() WHERE id = $3 RETURNING id', [octets, mime, id]);
  if (!r.rows.length) return res.status(404).json({ error: 'Client introuvable' });
  await pool.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'update', 'tenant_logo', $2, $3)`,
    [req.user!.id, id, JSON.stringify({ mime, taille: octets.length, source: req.body?.source || 'televersement' })]);
  res.json({ ok: true, mime, taille: octets.length });
});

export const deleteLogo = protege(async (req, res) => {
  const id = idValide(req.params.id);
  if (id === null) return res.status(400).json({ error: 'Client invalide' });
  await pool.query('UPDATE tenants SET logo = NULL, logo_mime = NULL, logo_maj = NOW() WHERE id = $1', [id]);
  await pool.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'delete', 'tenant_logo', $2, '{}')`, [req.user!.id, id]);
  res.json({ ok: true });
});
