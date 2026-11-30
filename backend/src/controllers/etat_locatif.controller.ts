import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest, resolveRequestSciIds } from '../middleware/auth.middleware';

// ─── État locatif lot par lot, à une date de référence ───────────────────────
// Une ligne par (SCI, lot). Un lot sans bail en cours à la date = vacant.
// Bail en cours : actif ou terminé, dont la période couvre la date de référence.
// Solde dû (impayés) : solde_reprise + quittances émises non payées (même règle
// que le rapport Impayés), calculé à ce jour.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const toDate = (v: any): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Prochain anniversaire d'indexation (mois/jour du bail) au plus tôt à la date de référence
function prochaineIndexation(row: any, ref: Date): string | null {
  if (!row.indexation_applicable || !row.indexation_date_month) return null;
  const m = Number(row.indexation_date_month) - 1;
  const j = Number(row.indexation_date_day) || 1;
  let d = new Date(ref.getFullYear(), m, j);
  if (d < ref) d = new Date(ref.getFullYear() + 1, m, j);
  return ymd(d);
}

// Prochaine échéance triennale (bail commercial) : début + 3n ans, après la date de référence
function prochaineTriennale(row: any, ref: Date): string | null {
  if (row.type_bail !== 'commercial') return null;
  const debut = toDate(row.start_date);
  if (!debut) return null;
  let n = 1;
  let d = new Date(debut.getFullYear() + 3, debut.getMonth(), debut.getDate());
  while (d <= ref && n < 50) {
    n += 1;
    d = new Date(debut.getFullYear() + 3 * n, debut.getMonth(), debut.getDate());
  }
  const fin = toDate(row.end_date);
  if (fin && d >= fin) return null; // la fin du bail arrive avant
  return ymd(d);
}

export const getEtatLocatif = async (req: AuthRequest, res: Response) => {
  try {
    const dateParam = req.query.date ? String(req.query.date) : '';
    const refDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : ymd(new Date());

    const sciIds = await resolveRequestSciIds(req);
    if (sciIds !== null && sciIds.length === 0) return res.json({ date: refDate, lignes: [] });

    const params: any[] = [refDate];
    let sciFilter = '';
    if (sciIds !== null) {
      const ph = sciIds.map((_: any, i: number) => `$${i + 2}`).join(',');
      sciFilter = `WHERE s.id IN (${ph})`;
      params.push(...sciIds);
    }

    const result = await pool.query(
      `
      WITH bail_en_cours AS (
        SELECT DISTINCT ON (b.lot_id) b.*
        FROM baux b
        WHERE b.status IN ('actif', 'terminé')
          AND b.start_date <= $1::date
          AND (b.end_date IS NULL OR b.end_date >= $1::date)
        ORDER BY b.lot_id, (b.status = 'actif') DESC, b.start_date DESC
      ),
      quittances_ouvertes AS (
        SELECT bail_id, SUM(total_ttc) AS total_emis
        FROM quittances
        WHERE status = 'emis'
        GROUP BY bail_id
      )
      SELECT
        s.id   AS sci_id,   s.code AS sci_code,   s.name AS sci_name,
        i.id   AS immeuble_id, i.code AS immeuble_code, i.name AS immeuble_name, i.city AS immeuble_city,
        l.id   AS lot_id,   l.code AS lot_code,   l.name AS lot_name,
        l.type AS lot_type, l.surface, l.floor,
        b.id   AS bail_id,  b.code AS bail_code,  b.type_bail, b.status AS bail_status,
        b.start_date, b.end_date,
        b.loyer_ht, b.charges_ht, b.depot_garantie, b.quittancement_frequency,
        -- Montants ramenés au mois : le loyer d'un bail est saisi par échéance
        ROUND(b.loyer_ht / CASE b.quittancement_frequency WHEN 'trimestriel' THEN 3 WHEN 'annuel' THEN 12 ELSE 1 END, 2) AS loyer_mensuel,
        ROUND(COALESCE(b.charges_ht, 0) / CASE b.quittancement_frequency WHEN 'trimestriel' THEN 3 WHEN 'annuel' THEN 12 ELSE 1 END, 2) AS charges_mensuelles,
        b.indexation_applicable, b.indexation_date_month, b.indexation_date_day,
        COALESCE(b.last_indexation_date,
                 (SELECT MAX(ix.indexation_date) FROM indexations ix WHERE ix.bail_id = b.id)) AS last_indexation_date,
        b.budget_charges_annuel, b.taxe_fonciere_annuelle,
        loc.id AS locataire_id,
        CASE WHEN loc.type = 'entreprise' THEN loc.company_name
             ELSE TRIM(COALESCE(loc.first_name, '') || ' ' || COALESCE(loc.last_name, ''))
        END    AS locataire_nom,
        CASE WHEN b.id IS NULL THEN NULL
             ELSE COALESCE(b.solde_reprise, 0) + COALESCE(qo.total_emis, 0)
        END    AS solde_du
      FROM sci s
      JOIN sci_immeuble si   ON si.sci_id = s.id
      JOIN immeubles i       ON i.id = si.immeuble_id
      JOIN lots l            ON l.immeuble_id = i.id
      LEFT JOIN bail_en_cours b       ON b.lot_id = l.id
      LEFT JOIN locataires loc        ON loc.id = b.locataire_id
      LEFT JOIN quittances_ouvertes qo ON qo.bail_id = b.id
      ${sciFilter}
      ORDER BY s.name, s.id, i.name, i.id, l.code
      `,
      params
    );

    const ref = new Date(`${refDate}T00:00:00`);
    const lignes = result.rows.map((r: any) => ({
      ...r,
      start_date: r.start_date ? ymd(toDate(r.start_date)!) : null,
      end_date: r.end_date ? ymd(toDate(r.end_date)!) : null,
      last_indexation_date: r.last_indexation_date ? ymd(toDate(r.last_indexation_date)!) : null,
      prochaine_indexation: r.bail_id ? prochaineIndexation(r, ref) : null,
      prochaine_triennale: r.bail_id ? prochaineTriennale(r, ref) : null,
    }));

    res.json({ date: refDate, lignes });
  } catch (error) {
    console.error('getEtatLocatif error:', error);
    res.status(500).json({ error: 'Erreur état locatif' });
  }
};
