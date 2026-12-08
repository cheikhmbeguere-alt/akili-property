import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest, resolveRequestSciIds } from '../middleware/auth.middleware';
import { geocoder } from '../services/geocodage.service';

// Patrimoine de l'utilisateur, immeuble par immeuble, pour la carte 3D de
// l'accueil : position, volume (niveaux, lots) et état locatif à ce jour.
// Les immeubles jamais géocodés le sont ici, une fois (résultat gardé en base).

const A_GEOCODER_PAR_APPEL = 25;

export const getPatrimoine = async (req: AuthRequest, res: Response) => {
  try {
    const sciIds = await resolveRequestSciIds(req);
    if (sciIds !== null && sciIds.length === 0) return res.json({ immeubles: [] });
    const params: any[] = [];
    const filtre = sciIds === null ? '' : `WHERE s.id = ANY($1)`;
    if (sciIds !== null) params.push(sciIds);

    const lire = () => pool.query(
      `WITH perimetre AS (
         SELECT DISTINCT i.* FROM immeubles i
           JOIN sci_immeuble si ON si.immeuble_id = i.id
           JOIN sci s ON s.id = si.sci_id
         ${filtre}
       ),
       bail_en_cours AS (
         SELECT DISTINCT ON (b.lot_id) b.*
           FROM baux b
          WHERE b.status = 'actif' AND b.start_date <= CURRENT_DATE
            AND (b.end_date IS NULL OR b.end_date >= CURRENT_DATE)
          ORDER BY b.lot_id, b.start_date DESC
       ),
       impayes AS (
         SELECT bail_id, SUM(total_ttc) AS du FROM quittances WHERE status = 'emis' GROUP BY bail_id
       )
       SELECT p.id, p.code, p.name, p.address, p.city, p.postal_code, p.latitude, p.longitude, p.geocode_at,
              (SELECT string_agg(DISTINCT s.name, ', ') FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id WHERE si.immeuble_id = p.id) AS scis,
              (SELECT json_object_agg(t.type, t.n) FROM (
                 SELECT COALESCE(NULLIF(l2.type, ''), 'a_preciser') AS type, COUNT(*)::int AS n
                   FROM lots l2 WHERE l2.immeuble_id = p.id GROUP BY 1) t) AS types,
              COUNT(l.id)::int                                   AS nb_lots,
              COUNT(b.id)::int                                   AS nb_loues,
              COALESCE(MAX(l.floor) FILTER (WHERE l.floor >= 0), 0)::int AS etage_max,
              COALESCE(SUM(l.surface), 0)::float                 AS surface,
              COALESCE(SUM(b.loyer_ht) FILTER (WHERE b.quittancement_frequency = 'trimestriel'), 0)::float / 3
                + COALESCE(SUM(b.loyer_ht) FILTER (WHERE b.quittancement_frequency = 'annuel'), 0)::float / 12
                + COALESCE(SUM(b.loyer_ht) FILTER (WHERE b.quittancement_frequency NOT IN ('trimestriel', 'annuel') OR b.quittancement_frequency IS NULL), 0)::float
                                                                 AS loyer_mensuel,
              COUNT(b.id) FILTER (WHERE COALESCE(b.solde_reprise, 0) + COALESCE(im.du, 0) > 0)::int AS nb_impayes,
              COUNT(b.id) FILTER (WHERE b.end_date IS NOT NULL AND b.end_date <= CURRENT_DATE + INTERVAL '6 months')::int AS nb_fins_proches
         FROM perimetre p
         LEFT JOIN lots l          ON l.immeuble_id = p.id
         LEFT JOIN bail_en_cours b ON b.lot_id = l.id
         LEFT JOIN impayes im      ON im.bail_id = b.id
        GROUP BY p.id, p.code, p.name, p.address, p.city, p.postal_code, p.latitude, p.longitude, p.geocode_at
        ORDER BY p.city NULLS LAST, p.name`, params);

    let r = await lire();
    // Jamais tenté, ou échec de plus d'un jour (adresse corrigée, service amélioré)
    const unJour = Date.now() - 24 * 3600 * 1000;
    const aGeocoder = r.rows
      .filter((x: any) => x.latitude == null && (x.geocode_at == null || new Date(x.geocode_at).getTime() < unJour))
      .slice(0, A_GEOCODER_PAR_APPEL);
    if (aGeocoder.length) {
      for (const x of aGeocoder) {
        const pos = await geocoder(x.address, x.postal_code, x.city);
        await pool.query(
          `UPDATE immeubles SET latitude = $2, longitude = $3, geocode_at = NOW(),
                  postal_code = COALESCE($4, postal_code)
            WHERE id = $1`,
          [x.id, pos?.latitude ?? null, pos?.longitude ?? null, pos?.code_postal ?? null]);
      }
      r = await lire();
    }

    res.json({
      immeubles: r.rows.map((x: any) => ({
        id: x.id, code: x.code, nom: x.name, adresse: x.address, ville: x.city, code_postal: x.postal_code,
        latitude: x.latitude != null ? Number(x.latitude) : null,
        longitude: x.longitude != null ? Number(x.longitude) : null,
        scis: x.scis, types: x.types ?? {}, nb_lots: x.nb_lots, nb_loues: x.nb_loues, etage_max: x.etage_max, surface: x.surface,
        loyer_mensuel: Math.round(x.loyer_mensuel * 100) / 100,
        nb_impayes: x.nb_impayes, nb_fins_proches: x.nb_fins_proches,
      })),
    });
  } catch (e) {
    console.error('[patrimoine]', e);
    res.status(500).json({ error: 'Lecture du patrimoine impossible' });
  }
};
