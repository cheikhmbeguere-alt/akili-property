import { z } from 'zod';
import pool from '../../config/database';
import { appelerControleur, type ReponseControleur } from './contexte';
import { enregistrer, type ResultatOutil } from './outils';
import { getEtatLocatif } from '../../controllers/etat_locatif.controller';
import { getImpayesReport } from '../../controllers/impayes.controller';
import { getBauxAIndexer } from '../../controllers/indexation.controller';
import { getAllEncaissements } from '../../controllers/encaissements.controller';

// Outils de lecture du connecteur Claude (spec § 7). Ils tournent dans la
// transaction RLS ouverte par `executer` (protocole.ts) : la personne ne voit
// ici que ce qu'elle voit a l'ecran. Aucun ne modifie quoi que ce soit.

const MAX_RECHERCHE = 20;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

/** Date SQL (objet Date local ou texte) en AAAA-MM-JJ. */
function ymd(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v).slice(0, 10);
}

/** Reponse d'un controleur : 2xx = contenu, sinon erreur d'outil lisible (jamais d'exception). */
export function resultatControleur(r: ReponseControleur): ResultatOutil {
  if (r.status >= 200 && r.status < 300) return { contenu: r.corps };
  if (r.status === 401 || r.status === 403) return { contenu: null, erreur: 'Accès refusé : vos droits ne permettent pas cette lecture.' };
  if (r.status === 404) return { contenu: null, erreur: 'Introuvable, ou hors de votre périmètre.' };
  if (r.status === 400) {
    const m = typeof r.corps?.error === 'string' ? ` ${r.corps.error}` : '';
    return { contenu: null, erreur: `Paramètres invalides.${m}` };
  }
  return { contenu: null, erreur: 'Une erreur est survenue pendant la lecture. Réessayez dans un instant.' };
}

const sciQuery = (sci_id?: number) => (sci_id ? { sci_id: String(sci_id) } : {});
const echapperLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const SCI_DE_IMMEUBLE = `(SELECT s.name FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id WHERE si.immeuble_id = IM.id ORDER BY s.id LIMIT 1)`;
const NOM_LOCATAIRE = `CASE WHEN LOC.type = 'entreprise' THEN LOC.company_name
                           ELSE TRIM(COALESCE(LOC.first_name, '') || ' ' || COALESCE(LOC.last_name, '')) END`;

type Trouve = { type: string; id: number; libelle: string; sci: string | null };

/** Une requete par type ; chacune rend { id, libelle, sci } et prend `$1` = motif ILIKE, `$2` = limite. */
const RECHERCHES: Record<string, string> = {
  sci: `SELECT s.id, s.name AS libelle, s.name AS sci FROM sci s
         WHERE s.name ILIKE $1 OR s.code ILIKE $1 OR s.address ILIKE $1
         ORDER BY s.name, s.id LIMIT $2`,
  immeuble: `SELECT IM.id, IM.name AS libelle, ${SCI_DE_IMMEUBLE} AS sci FROM immeubles IM
              WHERE IM.name ILIKE $1 OR IM.code ILIKE $1 OR IM.address ILIKE $1 OR IM.city ILIKE $1
              ORDER BY IM.name, IM.id LIMIT $2`,
  lot: `SELECT l.id, (IM.name || ' / ' || l.code || ' ' || l.name) AS libelle, ${SCI_DE_IMMEUBLE} AS sci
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
      `SELECT l.id, (IM.name || ' / ' || l.code || ' ' || l.name) AS libelle,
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
              (b.indexation_applicable IS NOT FALSE AND b.last_indexation_date IS NULL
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

    return {
      contenu: {
        lots: liste(lots.rows, [['sans_surface', 'surface'], ['sans_type', 'type'], ['sans_bail', 'bail actif']]),
        baux: liste(baux.rows, [
          ['sans_indexation', 'date de derniere indexation'],
          ['sans_budget', 'budget de charges annuel'],
          ['sans_taxe', 'taxe fonciere annuelle'],
        ]),
        locataires: locataires.rows.map((r) => ({ id: r.id, libelle: r.libelle, manque: ['e-mail'] })),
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

const indexationsAVenir = {
  nom: 'indexations_a_venir',
  description:
    'Indexations de loyer dues sur une période, avec l\'indice et le nouveau loyer calculés. À utiliser pour préparer les indexations ; elles ne sont pas appliquées par cet outil.',
  schema: z.object({
    du: DATE.describe('Début de la période (AAAA-MM-JJ).'),
    au: DATE.describe('Fin de la période (AAAA-MM-JJ).'),
  }),
  lecture: true,
  async executer(a: any, args: { du: string; au: string }): Promise<ResultatOutil> {
    if (args.du > args.au) return { contenu: null, erreur: 'La période est inversée : « du » doit précéder « au ».' };
    const r = resultatControleur(await appelerControleur(a, getBauxAIndexer as any, {}));
    if (r.erreur) return r;
    const indexations = (r.contenu as any[])
      .map((b) => ({ ...b, date_prevue: ymd(b.date_prevue), last_indexation_date: ymd(b.last_indexation_date), start_date: ymd(b.start_date) }))
      .filter((b) => b.date_prevue && b.date_prevue >= args.du && b.date_prevue <= args.au);
    return { contenu: { indexations, note: 'À appliquer depuis l\'écran Indexations.' } };
  },
};

const encaissements = {
  nom: 'encaissements',
  description:
    'Encaissements (paiements reçus), les plus récents d\'abord. À utiliser pour vérifier ce qu\'un bail a payé ou ce qui a été encaissé sur une période.',
  schema: z.object({
    bail_id: z.number().int().optional().describe('Limiter à un bail (voir « rechercher »).'),
    du: DATE.optional().describe('Date de paiement minimale (AAAA-MM-JJ).'),
    au: DATE.optional().describe('Date de paiement maximale (AAAA-MM-JJ).'),
  }),
  lecture: true,
  async executer(a: any, args: { bail_id?: number; du?: string; au?: string }): Promise<ResultatOutil> {
    if (args.du && args.au && args.du > args.au) return { contenu: null, erreur: 'La période est inversée : « du » doit précéder « au ».' };
    const query = args.bail_id ? { bail_id: String(args.bail_id) } : {};
    const r = resultatControleur(await appelerControleur(a, getAllEncaissements as any, { query }));
    if (r.erreur) return r;
    const lignes = (r.contenu as any[])
      .map((e) => ({ ...e, payment_date: ymd(e.payment_date) }))
      .filter((e) => (!args.du || e.payment_date >= args.du) && (!args.au || e.payment_date <= args.au));
    return { contenu: { encaissements: lignes } };
  },
};

/** Enregistre les six outils de lecture. Sans danger si appelee plusieurs fois. */
export function enregistrerOutilsLecture(): void {
  for (const o of [rechercher, etatLocatif, elementsManquants, impayes, indexationsAVenir, encaissements]) {
    enregistrer(o as any);
  }
}
