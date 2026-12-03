import { z } from 'zod';
import pool from '../../config/database';
import { appelerControleur, type ReponseControleur } from './contexte';
import { enregistrer, type ResultatOutil } from './outils';
import { getEtatLocatif } from '../../controllers/etat_locatif.controller';
import { getImpayesReport } from '../../controllers/impayes.controller';
import { getAllEncaissements } from '../../controllers/encaissements.controller';

// Outils de lecture du connecteur Claude (spec § 7). Ils tournent dans la
// transaction RLS ouverte par `executer` (protocole.ts) : la personne ne voit
// ici que ce qu'elle voit a l'ecran. Aucun ne modifie quoi que ce soit.

const MAX_RECHERCHE = 20;
const MAX_LISTE = 100;
const MAX_ENCAISSEMENTS = 200;
const MAX_JOURS_PERIODE = 366;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

/** Date SQL (objet Date local ou texte) en AAAA-MM-JJ. */
export function ymd(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v).slice(0, 10);
}

/**
 * Reponse d'un controleur : 2xx = contenu, sinon erreur d'outil lisible (jamais
 * d'exception). `operation` nomme ce qui a echoue dans le message.
 */
export function resultatControleur(r: ReponseControleur, operation: 'lecture' | 'écriture' = 'lecture'): ResultatOutil {
  if (r.status >= 200 && r.status < 300) return { contenu: r.corps };
  const detail = typeof r.corps?.error === 'string' ? ` ${r.corps.error}` : '';
  if (r.status === 401 || r.status === 403) return { contenu: null, erreur: `Accès refusé : vos droits ne permettent pas cette ${operation}.` };
  if (r.status === 404) return { contenu: null, erreur: 'Introuvable, ou hors de votre périmètre.' };
  if (r.status === 400) return { contenu: null, erreur: `Paramètres invalides.${detail}` };
  if (r.status === 409) return { contenu: null, erreur: `Conflit avec une donnée existante.${detail}` };
  const pendant = operation === 'lecture' ? 'la lecture' : 'l\'écriture';
  return { contenu: null, erreur: `Une erreur est survenue pendant ${pendant}. Réessayez dans un instant.` };
}

const sciQuery = (sci_id?: number) => (sci_id ? { sci_id: String(sci_id) } : {});
const echapperLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const SCI_DE_IMMEUBLE = `(SELECT s.name FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id WHERE si.immeuble_id = IM.id ORDER BY s.id LIMIT 1)`;
/** Nom affiche d'un locataire (alias de table `LOC`). Partage avec outils-ecriture.ts. */
export const NOM_LOCATAIRE = `CASE WHEN LOC.type = 'entreprise' THEN LOC.company_name
                           ELSE TRIM(COALESCE(LOC.first_name, '') || ' ' || COALESCE(LOC.last_name, '')) END`;

/**
 * Libelle d'un lot (alias `l` et `IM`) : « Immeuble / code nom ». Le nom du
 * lot est facultatif : sans COALESCE, un nom NULL rendrait tout le libelle NULL.
 * Partage avec outils-ecriture.ts.
 */
export const LIBELLE_LOT = `(IM.name || ' / ' || l.code || COALESCE(' ' || l.name, ''))`;

type Trouve = { type: string; id: number; libelle: string; sci: string | null };

/** Une requete par type ; chacune rend { id, libelle, sci } et prend `$1` = motif ILIKE, `$2` = limite. */
const RECHERCHES: Record<string, string> = {
  sci: `SELECT s.id, s.name AS libelle, s.name AS sci FROM sci s
         WHERE s.name ILIKE $1 OR s.code ILIKE $1 OR s.address ILIKE $1
         ORDER BY s.name, s.id LIMIT $2`,
  immeuble: `SELECT IM.id, IM.name AS libelle, ${SCI_DE_IMMEUBLE} AS sci FROM immeubles IM
              WHERE IM.name ILIKE $1 OR IM.code ILIKE $1 OR IM.address ILIKE $1 OR IM.city ILIKE $1
              ORDER BY IM.name, IM.id LIMIT $2`,
  lot: `SELECT l.id, ${LIBELLE_LOT} AS libelle, ${SCI_DE_IMMEUBLE} AS sci
          FROM lots l JOIN immeubles IM ON IM.id = l.immeuble_id
         WHERE l.name ILIKE $1 OR l.code ILIKE $1
         ORDER BY IM.name, l.code, l.id LIMIT $2`,
  locataire: `SELECT LOC.id, (${NOM_LOCATAIRE}) AS libelle,
                     (SELECT s.name FROM baux b JOIN lots l ON l.id = b.lot_id
                        JOIN sci_immeuble si ON si.immeuble_id = l.immeuble_id JOIN sci s ON s.id = si.sci_id
                       WHERE b.locataire_id = LOC.id ORDER BY b.start_date DESC, s.id LIMIT 1) AS sci
                FROM locataires LOC
               WHERE LOC.code ILIKE $1 OR LOC.first_name ILIKE $1 OR LOC.last_name ILIKE $1
                  OR LOC.company_name ILIKE $1 OR LOC.email ILIKE $1
               ORDER BY LOC.id LIMIT $2`,
  bail: `SELECT b.id, (b.code || ' (' || (${NOM_LOCATAIRE}) || ')') AS libelle, ${SCI_DE_IMMEUBLE} AS sci
           FROM baux b JOIN lots l ON l.id = b.lot_id JOIN immeubles IM ON IM.id = l.immeuble_id
           JOIN locataires LOC ON LOC.id = b.locataire_id
          WHERE b.code ILIKE $1 OR LOC.last_name ILIKE $1 OR LOC.company_name ILIKE $1
          ORDER BY b.code, b.id LIMIT $2`,
};

const rechercher = {
  nom: 'rechercher',
  description:
    'Cherche une SCI, un immeuble, un lot, un locataire ou un bail par nom, code ou adresse. À utiliser en premier pour obtenir l\'identifiant d\'un objet avant d\'appeler un autre outil. 20 résultats au plus, « tronque » vaut vrai s\'il y en a davantage.',
  schema: z.object({
    terme: z.string().min(2).describe('Texte à chercher (2 caractères au moins).'),
    type: z.enum(['sci', 'immeuble', 'lot', 'locataire', 'bail']).optional().describe('Limiter la recherche à un type.'),
  }),
  lecture: true,
  async executer(_a: unknown, args: { terme: string; type?: string }): Promise<ResultatOutil> {
    const motif = `%${echapperLike(args.terme.trim())}%`;
    const types = args.type ? [args.type] : Object.keys(RECHERCHES);
    const trouves: Trouve[] = [];
    for (const type of types) {
      const reste = MAX_RECHERCHE + 1 - trouves.length;
      if (reste <= 0) break;
      const r = await pool.query(RECHERCHES[type], [motif, reste]);
      for (const row of r.rows) trouves.push({ type, id: row.id, libelle: row.libelle, sci: row.sci ?? null });
    }
    return { contenu: { resultats: trouves.slice(0, MAX_RECHERCHE), tronque: trouves.length > MAX_RECHERCHE } };
  },
};

const etatLocatif = {
  nom: 'etat_locatif',
  description:
    'État locatif lot par lot (bail en cours, loyer, charges, solde, prochaine indexation). À utiliser pour une vue d\'ensemble d\'une SCI ou de tout le portefeuille.',
  schema: z.object({ sci_id: z.number().int().optional().describe('Limiter à une SCI (voir « rechercher »).') }),
  lecture: true,
  async executer(a: any, args: { sci_id?: number }): Promise<ResultatOutil> {
    return resultatControleur(await appelerControleur(a, getEtatLocatif as any, { query: sciQuery(args.sci_id) }));
  },
};

type Manque = { id: number; libelle: string; manque: string[] };

const elementsManquants = {
  nom: 'elements_manquants',
  description:
    'Liste ce qu\'il reste à renseigner : lots sans surface, sans type ou sans bail actif ; baux actifs sans date de dernière indexation, sans budget de charges ou sans taxe foncière ; locataires sans e-mail. À utiliser pour préparer un nettoyage des données.',
  schema: z.object({ sci_id: z.number().int().optional().describe('Limiter à une SCI.') }),
  lecture: true,
  async executer(_a: unknown, args: { sci_id?: number }): Promise<ResultatOutil> {
    const sci = args.sci_id ?? null;
    // $1 = SCI voulue ou NULL ; la RLS borne le reste au perimetre de la personne.
    const dansSci = (immeuble: string) =>
      `($1::int IS NULL OR EXISTS (SELECT 1 FROM sci_immeuble si WHERE si.immeuble_id = ${immeuble} AND si.sci_id = $1::int))`;

    const lots = await pool.query(
      `SELECT l.id, ${LIBELLE_LOT} AS libelle,
              (l.surface IS NULL OR l.surface = 0) AS sans_surface,
              (l.type IS NULL OR TRIM(l.type) = '') AS sans_type,
              NOT EXISTS (SELECT 1 FROM baux b WHERE b.lot_id = l.id AND b.status = 'actif') AS sans_bail
         FROM lots l JOIN immeubles IM ON IM.id = l.immeuble_id
        WHERE ${dansSci('l.immeuble_id')}
        ORDER BY IM.name, l.code, l.id`,
      [sci],
    );
    const baux = await pool.query(
      `SELECT b.id, b.code AS libelle,
              (b.indexation_applicable = true AND b.last_indexation_date IS NULL
                 AND NOT EXISTS (SELECT 1 FROM indexations ix WHERE ix.bail_id = b.id)) AS sans_indexation,
              (b.budget_charges_annuel IS NULL) AS sans_budget,
              (b.taxe_fonciere_annuelle IS NULL) AS sans_taxe
         FROM baux b JOIN lots l ON l.id = b.lot_id
        WHERE b.status = 'actif' AND ${dansSci('l.immeuble_id')}
        ORDER BY b.code, b.id`,
      [sci],
    );
    const locataires = await pool.query(
      `SELECT LOC.id, (${NOM_LOCATAIRE}) AS libelle
         FROM locataires LOC
        WHERE (LOC.email IS NULL OR TRIM(LOC.email) = '')
          AND EXISTS (SELECT 1 FROM baux b JOIN lots l ON l.id = b.lot_id
                       WHERE b.locataire_id = LOC.id AND b.status = 'actif' AND ${dansSci('l.immeuble_id')})
        ORDER BY LOC.id`,
      [sci],
    );

    const liste = (rows: any[], regles: [string, string][]): Manque[] =>
      rows
        .map((r) => ({ id: r.id, libelle: r.libelle, manque: regles.filter(([col]) => r[col]).map(([, m]) => m) }))
        .filter((e) => e.manque.length > 0);
    const plafonner = (l: Manque[]) => ({ liste: l.slice(0, MAX_LISTE), tronque: l.length > MAX_LISTE });
    const l = plafonner(liste(lots.rows, [['sans_surface', 'surface'], ['sans_type', 'type'], ['sans_bail', 'bail actif']]));
    const b = plafonner(liste(baux.rows, [
      ['sans_indexation', 'date de derniere indexation'],
      ['sans_budget', 'budget de charges annuel'],
      ['sans_taxe', 'taxe fonciere annuelle'],
    ]));
    const loc = plafonner(locataires.rows.map((r) => ({ id: r.id, libelle: r.libelle, manque: ['e-mail'] })));

    return {
      contenu: {
        lots: l.liste,
        baux: b.liste,
        locataires: loc.liste,
        tronque: { lots: l.tronque, baux: b.tronque, locataires: loc.tronque },
      },
    };
  },
};

const impayes = {
  nom: 'impayes',
  description:
    'Impayés des baux actifs : solde dû, quittances ouvertes, jours de retard, dernière relance. À utiliser pour savoir qui doit de l\'argent et depuis quand.',
  schema: z.object({ sci_id: z.number().int().optional().describe('Limiter à une SCI.') }),
  lecture: true,
  async executer(a: any, args: { sci_id?: number }): Promise<ResultatOutil> {
    return resultatControleur(await appelerControleur(a, getImpayesReport as any, { query: sciQuery(args.sci_id) }));
  },
};

const dateLocale = (a: number, m: number, j: number) => ymd(new Date(a, m - 1, j)) as string;
const parseYmd = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));

/** Erreur francaise si `s` n'est pas une vraie date du calendrier (2026-02-30, 2026-13-01, annee hors 1900-2100). */
function erreurDate(champ: string, s: string): string | null {
  const d = parseYmd(s);
  if (ymd(d) !== s || d.getFullYear() < 1900 || d.getFullYear() > 2100) {
    return `La date « ${champ} » est invalide : « ${s} » n'est pas une date réelle (AAAA-MM-JJ, entre 1900 et 2100).`;
  }
  return null;
}

const indexationsAVenir = {
  nom: 'indexations_a_venir',
  description:
    'Indexations de loyer qui tombent dans une période (366 jours au plus, futur compris), avec l\'indice et le loyer actuel. À utiliser pour préparer les indexations d\'un mois ; elles ne sont pas appliquées par cet outil.',
  schema: z.object({
    du: DATE.describe('Début de la période (AAAA-MM-JJ).'),
    au: DATE.describe('Fin de la période (AAAA-MM-JJ).'),
  }),
  lecture: true,
  async executer(_a: unknown, args: { du: string; au: string }): Promise<ResultatOutil> {
    const invalide = erreurDate('du', args.du) ?? erreurDate('au', args.au);
    if (invalide) return { contenu: null, erreur: invalide };
    if (args.du > args.au) return { contenu: null, erreur: 'La période est inversée : « du » doit précéder « au ».' };
    const jours = (parseYmd(args.au).getTime() - parseYmd(args.du).getTime()) / 86_400_000;
    if (jours > MAX_JOURS_PERIODE) return { contenu: null, erreur: 'La période est trop longue : 366 jours au plus.' };

    // Memes regles que l'ecran Indexations (indexation.controller) : bail actif, indexation applicable,
    // indice et valeur de base connus ; annuelle = pas encore indexe cette annee-la, triennale = 3 ans ecoules.
    const r = await pool.query(
      `SELECT b.id AS bail_id, b.code, b.start_date, b.end_date, b.indexation_date_month AS mois,
              COALESCE(b.indexation_date_day, 1) AS jour,
              COALESCE(b.indexation_frequency, 'annuelle') AS frequence,
              COALESCE(b.last_indexation_date, (SELECT MAX(ix.indexation_date) FROM indexations ix WHERE ix.bail_id = b.id)) AS derniere,
              COALESCE(last_ix.nouveau_loyer_ht, b.loyer_ht) AS loyer_actuel,
              i.id AS indice_id, i.code AS indice_code, i.name AS indice_nom, b.indice_base_value,
              CASE WHEN LOC.type = 'entreprise' THEN LOC.company_name
                   ELSE TRIM(COALESCE(LOC.first_name, '') || ' ' || COALESCE(LOC.last_name, '')) END AS locataire,
              (SELECT s.name FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id
                WHERE si.immeuble_id = l.immeuble_id ORDER BY s.id LIMIT 1) AS sci
         FROM baux b
         JOIN lots l ON l.id = b.lot_id
         JOIN locataires LOC ON LOC.id = b.locataire_id
         JOIN indices i ON i.id = b.indice_id
         LEFT JOIN LATERAL (SELECT nouveau_loyer_ht FROM indexations WHERE bail_id = b.id ORDER BY indexation_date DESC LIMIT 1) last_ix ON true
        WHERE b.status = 'actif' AND b.indexation_applicable = true
          AND b.indice_base_value IS NOT NULL AND b.indexation_date_month IS NOT NULL
        ORDER BY b.code, b.id`,
    );

    const anneeDu = parseYmd(args.du).getFullYear();
    const anneeAu = parseYmd(args.au).getFullYear();
    const indexations: unknown[] = [];
    for (const b of r.rows) {
      const derniere = ymd(b.derniere);
      const debut = ymd(b.start_date);
      const fin = ymd(b.end_date);
      for (let a = anneeDu; a <= anneeAu; a++) {
        const mois = Number(b.mois);
        const jour = Math.min(Number(b.jour), new Date(a, mois, 0).getDate());
        const date = dateLocale(a, mois, jour);
        if (date < args.du || date > args.au) continue;
        if (debut && date < debut) continue;
        if (fin && date > fin) continue;
        if (derniere) {
          const an = Number(derniere.slice(0, 4));
          const due = b.frequence === 'triennale' ? an + 3 <= a : an < a;
          if (!due) continue;
        }
        indexations.push({
          bail_id: b.bail_id,
          code: b.code,
          locataire: b.locataire,
          sci: b.sci ?? null,
          date_prevue: date,
          frequence: b.frequence,
          loyer_actuel: Number(b.loyer_actuel),
          indice: { id: b.indice_id, code: b.indice_code, nom: b.indice_nom, base: Number(b.indice_base_value) },
        });
      }
    }
    return { contenu: { indexations, note: 'À appliquer depuis l\'écran Indexations.' } };
  },
};

const encaissements = {
  nom: 'encaissements',
  description:
    'Encaissements (paiements reçus), les plus récents d\'abord, 200 au plus (« tronque » vaut vrai s\'il y en a davantage : resserrer la période ou choisir un bail). À utiliser pour vérifier ce qu\'un bail a payé ou ce qui a été encaissé sur une période.',
  schema: z.object({
    bail_id: z.number().int().optional().describe('Limiter à un bail (voir « rechercher »).'),
    du: DATE.optional().describe('Date de paiement minimale (AAAA-MM-JJ).'),
    au: DATE.optional().describe('Date de paiement maximale (AAAA-MM-JJ).'),
  }),
  lecture: true,
  async executer(a: any, args: { bail_id?: number; du?: string; au?: string }): Promise<ResultatOutil> {
    const invalide = (args.du && erreurDate('du', args.du)) || (args.au && erreurDate('au', args.au));
    if (invalide) return { contenu: null, erreur: invalide };
    if (args.du && args.au && args.du > args.au) return { contenu: null, erreur: 'La période est inversée : « du » doit précéder « au ».' };
    const query: Record<string, string> = args.bail_id ? { bail_id: String(args.bail_id) } : {};
    // Meme mois : le controleur filtre deja (year/month) ; sinon on filtre apres coup.
    if (args.du && args.au && args.du.slice(0, 7) === args.au.slice(0, 7)) {
      query.year = String(Number(args.du.slice(0, 4)));
      query.month = String(Number(args.du.slice(5, 7)));
    }
    const r = resultatControleur(await appelerControleur(a, getAllEncaissements as any, { query }));
    if (r.erreur) return r;
    const lignes = (r.contenu as any[])
      .map((e) => ({ ...e, payment_date: ymd(e.payment_date) }))
      .filter((e) => (!args.du || e.payment_date >= args.du) && (!args.au || e.payment_date <= args.au));
    return { contenu: { encaissements: lignes.slice(0, MAX_ENCAISSEMENTS), tronque: lignes.length > MAX_ENCAISSEMENTS } };
  },
};

/** Enregistre les six outils de lecture. Sans danger si appelee plusieurs fois. */
export function enregistrerOutilsLecture(): void {
  for (const o of [rechercher, etatLocatif, elementsManquants, impayes, indexationsAVenir, encaissements]) {
    enregistrer(o as any);
  }
}
