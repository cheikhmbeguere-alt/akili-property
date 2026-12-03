import { z } from 'zod';
import pool from '../../config/database';
import { getAuthorizedSciIds } from '../../middleware/auth.middleware';
import { createImmeuble } from '../../controllers/immeubles.controller';
import { createLot, updateLot } from '../../controllers/lots.controller';
import { createLocataire, updateLocataire } from '../../controllers/locataires.controller';
import { createBail, updateBail } from '../../controllers/baux.controller';
import { appelerControleur, tousClients, type Appelant } from './contexte';
import { enregistrer, type Outil, type ResultatOutil } from './outils';
import { LIBELLE_LOT, NOM_LOCATAIRE, resultatControleur, ymd } from './outils-lecture';
import { consommer, empreinteInstantane, preparer } from './confirmation';

// Outils d'ecriture du connecteur Claude (spec § 2 et § 7) : paniers 1
// (remplir le patrimoine) et 2 (corriger un bail) SEULEMENT. Rien ici ne
// supprime, n'encaisse, n'indexe, ne termine un bail ni ne touche a la reprise.
//
// Chaque outil suit le meme cycle (`outilEcriture`) :
//  1. refus d'un viewer ;
//  2. verifications sous RLS (objet visible, champ vide, doublon, date de fin) ;
//  3. sans `confirmation` : apercu + jeton a usage unique, AUCUNE ecriture ;
//  4. avec : jeton consomme d'abord (personne + outil + arguments exacts),
//     verifications refaites, instantane de l'apercu compare a l'etat relu,
//     puis le controleur de l'ecran (sous un point de sauvegarde), puis une
//     ligne audit_logs `mcp:<outil>` via Claude.
// Les schemas sont `.strict()` : un champ non prevu (status, solde_reprise,
// user_id...) est refuse avec son nom par la validation du protocole.

const MESSAGE_APERCU = 'Rien n’est enregistré. Rappeler avec confirmation pour valider.';
const REFUS_CONFIRMATION =
  'Confirmation refusée : inconnue, expirée (10 minutes), déjà utilisée, délivrée à une autre personne ou pour d\'autres arguments. Rappelez l\'outil sans confirmation pour obtenir un nouvel aperçu, puis confirmez avec exactement les mêmes arguments.';
const INTROUVABLE = (quoi: string) => `${quoi} introuvable, ou hors de votre périmètre.`;
const PERIME: Record<string, string> = {
  bail: 'Le bail a changé depuis l\'aperçu, refaites l\'aperçu.',
  lot: 'Le lot a changé depuis l\'aperçu, refaites l\'aperçu.',
  locataire: 'Le locataire a changé depuis l\'aperçu, refaites l\'aperçu.',
  immeuble: 'Les données ont changé depuis l\'aperçu, refaites l\'aperçu.',
};

function dateValide(s: string): boolean {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.')
  .refine(dateValide, 'Date inexistante.');
const MONTANT = z.number().finite().nonnegative();
const POSITIF = z.number().finite().positive();
const ID = z.number().int().positive();
const TEXTE = z.string().trim().min(1);
const CONFIRMATION = z
  .string()
  .optional()
  .describe('Jeton rendu par le premier appel. Absent : l\'outil rend seulement l\'aperçu, rien n\'est enregistré.');

/** Date du jour a Paris (le serveur tourne en UTC). */
export function aujourdhuiParis(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
}

type Entite = 'immeuble' | 'lot' | 'locataire' | 'bail';
type Verification<E> =
  | { erreur: string }
  | {
      apercu: unknown;
      avertissement?: string;
      etat?: E;
      /** Valeurs « avant » montrees dans l'apercu : la confirmation est refusee si elles ont change. */
      instantane?: unknown;
    };

function outilEcriture<A extends Record<string, unknown>, E = undefined>(d: {
  nom: string;
  description: string;
  schema: z.ZodObject<any>;
  entite: Entite;
  destructif?: boolean;
  verifier(a: Appelant, args: A): Promise<Verification<E>>;
  /** Ecrit par le controleur de l'ecran ; `contenu` = la ligne ecrite (avec son id). */
  ecrire(a: Appelant, args: A, etat: E): Promise<ResultatOutil>;
}): Outil {
  return {
    nom: d.nom,
    description: d.description,
    schema: d.schema,
    lecture: false,
    destructif: d.destructif ?? false,
    async executer(a: Appelant, args: A & { confirmation?: string }): Promise<ResultatOutil> {
      if (a.role === 'viewer') return { contenu: null, erreur: 'Accès refusé : votre compte est en lecture seule.' };
      const { confirmation, ...donnees } = args;
      // Avec un jeton, il est consomme AVANT tout le reste : un jeton faux ou
      // rejoue ne declenche rien, et un jeton valide ne sert qu'une fois, meme
      // si les verifications ci-dessous (refaites : l'etat a pu changer) echouent.
      let instantaneApercu: string | null = null;
      if (confirmation !== undefined) {
        instantaneApercu = await consommer(a, d.nom, donnees, confirmation);
        if (instantaneApercu === null) return { contenu: null, erreur: REFUS_CONFIRMATION };
      }
      const v = await d.verifier(a, donnees as unknown as A);
      if ('erreur' in v) return { contenu: null, erreur: v.erreur };

      if (confirmation === undefined) {
        const jeton = await preparer(a, d.nom, donnees, v.instantane);
        return {
          contenu: {
            apercu: v.apercu,
            ...(v.avertissement ? { avertissement: v.avertissement } : {}),
            confirmation: jeton,
            message: MESSAGE_APERCU,
          },
        };
      }
      // Modifie a l'ecran entre l'apercu et la confirmation : on n'ecrit pas ce
      // que la personne n'a pas vu.
      if (empreinteInstantane(v.instantane) !== instantaneApercu) return { contenu: null, erreur: PERIME[d.entite] };

      // Point de sauvegarde : un controleur qui attrape une erreur SQL (409,
      // 404 sur cle etrangere, 500) laisse la transaction avortee ; sans lui,
      // le COMMIT d'`executer` deviendrait un ROLLBACK silencieux qui
      // ressusciterait le jeton. On revient au point de sauvegarde : rien
      // n'est ecrit, et le jeton reste consomme (il faut un nouvel apercu).
      // Une exception, elle, remonte : `executer` annule tout (jeton compris ;
      // seul createImmeuble, sur sa propre connexion, a pu valider avant).
      await pool.query('SAVEPOINT mcp_ecriture');
      const r = await d.ecrire(a, donnees as unknown as A, v.etat as E);
      if (r.erreur) {
        await pool.query('ROLLBACK TO SAVEPOINT mcp_ecriture');
        return r;
      }
      await pool.query('RELEASE SAVEPOINT mcp_ecriture');
      const ligne = r.contenu as { id: number };
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)`,
        [
          a.userId, `mcp:${d.nom}`, d.entite, ligne.id,
          JSON.stringify({ via: 'claude', superadmin: a.superadminReel, ...(tousClients(a) ? { tous_clients: true } : {}) }),
        ],
      );
      return { contenu: { enregistre: true, [d.entite]: ligne } };
    },
  };
}

/** Les champs fournis (hors identifiant), dans l'ordre du schema. */
const champsFournis = (args: Record<string, unknown>, id: string) =>
  Object.entries(args).filter(([k, v]) => k !== id && v !== undefined) as [string, unknown][];

// ─── Client (tenant) concerne, en tete de chaque apercu (spec § 14) ───────────

/** Client d'un immeuble (expression SQL de son id) : celui de sa premiere SCI, comme createImmeuble, sinon le sien. */
const TENANT_IMMEUBLE = (immeuble: string) => `COALESCE(
  (SELECT s.tenant_id FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id
    WHERE si.immeuble_id = ${immeuble} ORDER BY si.sci_id LIMIT 1),
  (SELECT IM2.tenant_id FROM immeubles IM2 WHERE IM2.id = ${immeuble}))`;

const TENANT_DE: Record<'sci' | 'immeuble' | 'lot' | 'bail' | 'locataire', string> = {
  sci: `(SELECT tenant_id FROM sci WHERE id = $1)`,
  immeuble: TENANT_IMMEUBLE('$1'),
  lot: TENANT_IMMEUBLE('(SELECT immeuble_id FROM lots WHERE id = $1)'),
  bail: TENANT_IMMEUBLE('(SELECT l.immeuble_id FROM baux b JOIN lots l ON l.id = b.lot_id WHERE b.id = $1)'),
  locataire: `(SELECT tenant_id FROM locataires WHERE id = $1)`,
};

/**
 * Nom du client (tenant) auquel appartient l'objet vise, ou null s'il n'en a
 * pas encore (locataire cree par le superadmin, rattache a son premier bail).
 * Lu sous RLS, comme le reste : l'objet a deja ete trouve visible.
 */
async function clientDe(quoi: keyof typeof TENANT_DE, idObjet: number): Promise<string | null> {
  const r = await pool.query<{ nom: string }>(`SELECT name AS nom FROM tenants WHERE id = ${TENANT_DE[quoi]}`, [idObjet]);
  return r.rows[0]?.nom ?? null;
}

// ─── Creer ───────────────────────────────────────────────────────────────────

const creerImmeuble = outilEcriture<{ sci_id: number; code: string; [k: string]: unknown }>({
  nom: 'creer_immeuble',
  description:
    'Crée un immeuble rattaché à une SCI. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : création.',
  entite: 'immeuble',
  schema: z
    .object({
      sci_id: ID.describe('SCI propriétaire (voir « rechercher »).'),
      code: TEXTE.max(50).describe('Code unique de l\'immeuble.'),
      name: TEXTE.max(255),
      address: TEXTE,
      city: TEXTE.max(100).optional(),
      postal_code: TEXTE.max(10).optional(),
      total_surface: POSITIF.optional().describe('Surface totale en m².'),
      construction_year: z.number().int().min(1000).max(2100).optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(a, args) {
    const sci = await pool.query(`SELECT name FROM sci WHERE id = $1`, [args.sci_id]);
    if (!sci.rows.length) return { erreur: INTROUVABLE('SCI') };
    const autorisees = await getAuthorizedSciIds(a.userId, a.role, a.tenantId);
    if (!autorisees.includes(args.sci_id)) return { erreur: 'Accès refusé : cette SCI est hors de vos droits.' };
    const pris = await pool.query(`SELECT 1 FROM immeubles WHERE code = $1`, [args.code]);
    if (pris.rows.length) return { erreur: `Le code d'immeuble ${args.code} existe déjà.` };
    const { sci_id: _s, ...immeuble } = args;
    return { apercu: { client: await clientDe('sci', args.sci_id), action: 'Créer un immeuble', sci: sci.rows[0].name, immeuble } };
  },
  async ecrire(a, { sci_id, ...corps }) {
    return resultatControleur(
      await appelerControleur(a, createImmeuble as any, { body: { ...corps, sci_links: [{ sci_id }] } }),
      'écriture',
    );
  },
});

const creerLot = outilEcriture<{ immeuble_id: number; code: string; [k: string]: unknown }>({
  nom: 'creer_lot',
  description:
    'Crée un lot dans un immeuble. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : création.',
  entite: 'lot',
  schema: z
    .object({
      immeuble_id: ID.describe('Immeuble (voir « rechercher »).'),
      code: TEXTE.max(50).describe('Code du lot, unique dans l\'immeuble.'),
      name: TEXTE.max(255).optional(),
      surface: POSITIF.describe('Surface en m².'),
      floor: z.number().int().optional().describe('Étage.'),
      type: TEXTE.max(50).optional().describe('Type de lot : bureau, commerce, logement, parking...'),
      description: TEXTE.optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(a, args) {
    const im = await pool.query(`SELECT name FROM immeubles WHERE id = $1`, [args.immeuble_id]);
    if (!im.rows.length) return { erreur: INTROUVABLE('Immeuble') };
    // Un immeuble du client sans SCI est visible de l'editeur, mais un lot n'y
    // serait ni visible ni autorise (RLS des lots) : refus clair des l'apercu.
    const scis = await pool.query<{ sci_id: number }>(`SELECT sci_id FROM sci_immeuble WHERE immeuble_id = $1`, [args.immeuble_id]);
    const autorisees = await getAuthorizedSciIds(a.userId, a.role, a.tenantId);
    if (!scis.rows.some((r) => autorisees.includes(r.sci_id))) {
      return { erreur: 'Accès refusé : cet immeuble n\'est rattaché à aucune SCI de vos droits. Rattachez-le à une SCI à l\'écran avant d\'y créer un lot.' };
    }
    const pris = await pool.query(`SELECT 1 FROM lots WHERE immeuble_id = $1 AND code = $2`, [args.immeuble_id, args.code]);
    if (pris.rows.length) return { erreur: `Le lot ${args.code} existe déjà dans cet immeuble.` };
    const { immeuble_id: _i, ...lot } = args;
    return { apercu: { client: await clientDe('immeuble', args.immeuble_id), action: 'Créer un lot', immeuble: im.rows[0].name, lot } };
  },
  async ecrire(a, args) {
    return resultatControleur(await appelerControleur(a, createLot as any, { body: args }), 'écriture');
  },
});

type ArgsLocataire = {
  code: string;
  type: 'particulier' | 'entreprise';
  company_name?: string;
  first_name?: string;
  last_name?: string;
  [k: string]: unknown;
};

const creerLocataire = outilEcriture<ArgsLocataire>({
  nom: 'creer_locataire',
  description:
    'Crée un locataire (particulier : prénom et nom ; entreprise : raison sociale). Signale un homonyme déjà présent. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : création.',
  entite: 'locataire',
  schema: z
    .object({
      code: TEXTE.max(50).describe('Code unique du locataire.'),
      type: z.enum(['particulier', 'entreprise']),
      company_name: TEXTE.max(255).optional().describe('Raison sociale (entreprise).'),
      siret: TEXTE.max(14).optional(),
      first_name: TEXTE.max(100).optional(),
      last_name: TEXTE.max(100).optional(),
      email: z.string().email().optional(),
      phone: TEXTE.max(20).optional(),
      address: TEXTE.optional(),
      city: TEXTE.max(100).optional(),
      postal_code: TEXTE.max(10).optional(),
      tva_number: TEXTE.max(20).optional(),
      notes: TEXTE.optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(a, args) {
    if (args.type === 'entreprise' && !args.company_name) return { erreur: 'Une entreprise demande une raison sociale (company_name).' };
    if (args.type === 'particulier' && (!args.first_name || !args.last_name)) {
      return { erreur: 'Un particulier demande un prénom et un nom (first_name, last_name).' };
    }
    const pris = await pool.query(`SELECT 1 FROM locataires WHERE code = $1`, [args.code]);
    if (pris.rows.length) return { erreur: `Le code de locataire ${args.code} existe déjà.` };
    // Homonyme parmi les locataires que la personne voit (RLS) : signale, ne bloque pas.
    const h = await pool.query<{ code: string }>(
      args.type === 'entreprise'
        ? `SELECT code FROM locataires WHERE type = 'entreprise' AND lower(trim(company_name)) = lower($1) ORDER BY id LIMIT 5`
        : `SELECT code FROM locataires WHERE type = 'particulier'
              AND lower(trim(first_name)) = lower($1) AND lower(trim(last_name)) = lower($2) ORDER BY id LIMIT 5`,
      args.type === 'entreprise' ? [args.company_name] : [args.first_name, args.last_name],
    );
    const homonymes = h.rows.map((r) => r.code);
    // Connexion liee : le locataire prend le client du jeton (createLocataire).
    // « Tous les clients » : comme a l'ecran du superadmin, il n'a pas de client
    // avant son premier bail, qui lui donne celui du lot (createBail).
    const client = tousClients(a)
      ? { client: null, rattachement: 'Aucun client pour l\'instant : le locataire sera rattaché au client du lot de son premier bail.' }
      : { client: (await pool.query<{ nom: string }>(`SELECT name AS nom FROM tenants WHERE id = $1`, [a.tenantId])).rows[0]?.nom ?? null };
    return {
      apercu: { ...client, action: 'Créer un locataire', locataire: args, ...(homonymes.length ? { homonymes } : {}) },
      ...(homonymes.length
        ? { avertissement: `Homonyme déjà présent (${homonymes.join(', ')}). Vérifiez avec la personne qu'il ne s'agit pas du même locataire avant de confirmer.` }
        : {}),
    };
  },
  async ecrire(a, args) {
    return resultatControleur(await appelerControleur(a, createLocataire as any, { body: args }), 'écriture');
  },
});

/** Clauses communes a creer_bail et modifier_bail (hors champs interdits). */
const CLAUSES_BAIL = {
  loyer_ht: POSITIF.describe('Loyer annuel ou périodique HT, comme à l\'écran.'),
  charges_ht: MONTANT,
  tva_applicable: z.boolean(),
  tva_rate: z.number().finite().min(0).max(100).describe('Taux de TVA en %.'),
  tva_on_charges: z.boolean(),
  start_date: DATE,
  end_date: DATE,
  notice_period_months: z.number().int().min(0).max(120).describe('Préavis en mois.'),
  depot_garantie: MONTANT.describe('Montant du dépôt de garantie.'),
  franchise_start_date: DATE,
  franchise_end_date: DATE,
  quittancement_frequency: z.enum(['mensuel', 'trimestriel', 'annuel']),
};
const COMPLEMENTS_BAIL = {
  last_indexation_date: DATE.describe('Date de dernière indexation.'),
  budget_charges_annuel: MONTANT.describe('Budget de charges annuel.'),
  taxe_fonciere_annuelle: MONTANT.describe('Taxe foncière annuelle.'),
};

/** Coherence des dates d'un bail ; rend le motif du refus, ou null. */
function verifierDates(debut: string | null, fin: string | null, franchiseDebut?: string | null, franchiseFin?: string | null): string | null {
  if (debut && fin && fin <= debut) return 'La date de fin doit être postérieure à la date de début.';
  if (franchiseDebut && franchiseFin && franchiseFin < franchiseDebut) {
    return 'La fin de la franchise ne peut pas précéder son début.';
  }
  return null;
}

/** Un AUTRE bail actif du lot chevauchant [debut, fin] (fin nulle = sans terme) : motif du refus, ou null. */
async function chevauchement(lotId: number, debut: string, fin: string | null, exclureBailId?: number): Promise<string | null> {
  const r = await pool.query<{ code: string }>(
    `SELECT code FROM baux
      WHERE lot_id = $1 AND status = 'actif' AND id <> COALESCE($4::int, 0)
        AND start_date <= COALESCE($3::date, 'infinity'::date)
        AND COALESCE(end_date, 'infinity'::date) >= $2::date
      ORDER BY start_date LIMIT 1`,
    [lotId, debut, fin, exclureBailId ?? null],
  );
  return r.rows.length ? `Refusé : le lot a déjà un bail actif sur ces dates (${r.rows[0].code}).` : null;
}

type ArgsBail = { code: string; lot_id: number; locataire_id: number; start_date: string; end_date?: string; [k: string]: unknown };

const creerBail = outilEcriture<ArgsBail>({
  nom: 'creer_bail',
  description:
    'Crée un bail actif entre un lot et un locataire, avec ses clauses (loyer, charges, TVA, dates, préavis, dépôt, franchise, quittancement, indexation). Refuse un bail actif qui chevauche sur le même lot. Le solde ou loyer de reprise, la réception du dépôt et le statut se saisissent à l\'écran. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : création.',
  entite: 'bail',
  schema: z
    .object({
      code: TEXTE.max(50).describe('Code unique du bail.'),
      lot_id: ID.describe('Lot loué (voir « rechercher »).'),
      locataire_id: ID.describe('Locataire (voir « rechercher »).'),
      type_bail: z.enum(['habitation', 'commercial', 'professionnel', 'mixte']).optional(),
      ...CLAUSES_BAIL,
      end_date: DATE.optional(),
      charges_ht: MONTANT.optional(),
      tva_applicable: z.boolean().optional(),
      tva_rate: CLAUSES_BAIL.tva_rate.optional(),
      tva_on_charges: z.boolean().optional(),
      notice_period_months: CLAUSES_BAIL.notice_period_months.optional(),
      depot_garantie: CLAUSES_BAIL.depot_garantie.optional(),
      franchise_start_date: DATE.optional(),
      franchise_end_date: DATE.optional(),
      quittancement_frequency: CLAUSES_BAIL.quittancement_frequency.optional(),
      indexation_applicable: z.boolean().optional(),
      indice_id: ID.optional().describe('Indice de référence (ILC, ILAT, IRL...).'),
      indice_base_value: POSITIF.optional(),
      indice_base_year: z.number().int().min(1900).max(2100).optional(),
      indice_base_quarter: z.number().int().min(1).max(4).optional(),
      indexation_date_month: z.number().int().min(1).max(12).optional(),
      indexation_date_day: z.number().int().min(1).max(31).optional(),
      indexation_frequency: z.enum(['annuelle', 'triennale']).optional(),
      notes: TEXTE.optional(),
      last_indexation_date: COMPLEMENTS_BAIL.last_indexation_date.optional(),
      budget_charges_annuel: COMPLEMENTS_BAIL.budget_charges_annuel.optional(),
      taxe_fonciere_annuelle: COMPLEMENTS_BAIL.taxe_fonciere_annuelle.optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(_a, args) {
    const lot = await pool.query(
      `SELECT ${LIBELLE_LOT} AS libelle FROM lots l JOIN immeubles IM ON IM.id = l.immeuble_id WHERE l.id = $1`,
      [args.lot_id],
    );
    if (!lot.rows.length) return { erreur: INTROUVABLE('Lot') };
    const loc = await pool.query(`SELECT ${NOM_LOCATAIRE} AS nom, LOC.tenant_id FROM locataires LOC WHERE id = $1`, [args.locataire_id]);
    if (!loc.rows.length) return { erreur: INTROUVABLE('Locataire') };
    // Meme regle que createBail, dite des l'apercu : un locataire deja rattache
    // a un client ne peut pas louer un lot d'un autre client.
    const tenantLot = (await pool.query<{ t: number | null }>(`SELECT ${TENANT_DE.lot} AS t`, [args.lot_id])).rows[0].t;
    if (loc.rows[0].tenant_id !== null && tenantLot !== null && loc.rows[0].tenant_id !== tenantLot) {
      return { erreur: 'Refusé : le locataire appartient à un autre client que le lot.' };
    }
    const dates = verifierDates(args.start_date, args.end_date ?? null, args.franchise_start_date as string | undefined, args.franchise_end_date as string | undefined);
    if (dates) return { erreur: dates };
    const pris = await pool.query(`SELECT 1 FROM baux WHERE code = $1`, [args.code]);
    if (pris.rows.length) return { erreur: `Le code de bail ${args.code} existe déjà.` };
    const chevauche = await chevauchement(args.lot_id, args.start_date, args.end_date ?? null);
    if (chevauche) return { erreur: chevauche };
    const { lot_id: _l, locataire_id: _lo, ...bail } = args;
    return {
      apercu: { client: await clientDe('lot', args.lot_id), action: 'Créer un bail', lot: lot.rows[0].libelle, locataire: loc.rows[0].nom, bail },
    };
  },
  async ecrire(a, args) {
    return resultatControleur(await appelerControleur(a, createBail as any, { body: args }), 'écriture');
  },
});

// ─── Completer (panier 1) : seulement des champs vides ─────────────────────

type Changement = { champ: string; avant: unknown; apres: unknown };

/**
 * Lit la ligne visible (RLS) et verrouillee, et refuse tout champ deja rempli.
 * Vide = NULL ou texte blanc ; pour la surface d'un lot, 0 compte aussi pour vide.
 */
async function verifierVides(
  sql: string,
  idObjet: number,
  quoi: string,
  args: Record<string, unknown>,
  cle: string,
  dejaRempli: (champ: string) => string,
  quoiClient: 'lot' | 'locataire',
): Promise<Verification<Record<string, unknown>>> {
  const champs = champsFournis(args, cle);
  if (!champs.length) return { erreur: 'Indiquez au moins un champ à compléter.' };
  const r = await pool.query(sql, [idObjet]);
  if (!r.rows.length) return { erreur: INTROUVABLE(quoi) };
  const ligne = r.rows[0];
  for (const [champ] of champs) {
    const v = ligne[champ];
    const vide = v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (champ === 'surface' && Number(v) === 0);
    if (!vide) return { erreur: dejaRempli(champ) };
  }
  const changements: Changement[] = champs.map(([champ, apres]) => ({ champ, avant: null, apres }));
  return {
    apercu: { client: await clientDe(quoiClient, idObjet), [quoi.toLowerCase()]: ligne.libelle, changements },
    etat: ligne,
    instantane: ligne,
  };
}

const completerLot = outilEcriture<{ lot_id: number; surface?: number; type?: string }>({
  nom: 'completer_lot',
  description:
    'Renseigne la surface ou le type d\'un lot, seulement si le champ est vide (surface à 0 comprise). Un champ déjà rempli est refusé. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : enregistrement.',
  entite: 'lot',
  schema: z
    .object({
      lot_id: ID.describe('Lot (voir « rechercher » ou « elements_manquants »).'),
      surface: POSITIF.optional().describe('Surface en m².'),
      type: TEXTE.max(50).optional().describe('Type de lot : bureau, commerce, logement, parking...'),
      confirmation: CONFIRMATION,
    })
    .strict(),
  verifier(_a, args) {
    return verifierVides(
      `SELECT ${LIBELLE_LOT} AS libelle, l.surface, l.type
         FROM lots l JOIN immeubles IM ON IM.id = l.immeuble_id WHERE l.id = $1 FOR UPDATE OF l`,
      args.lot_id, 'Lot', args, 'lot_id',
      (champ) => `Ce champ est déjà rempli (${champ}) ; le corriger se fait à l'écran.`,
      'lot',
    ) as Promise<Verification<undefined>>;
  },
  async ecrire(a, { lot_id, ...corps }) {
    return resultatControleur(await appelerControleur(a, updateLot as any, { params: { id: String(lot_id) }, body: corps }), 'écriture');
  },
});

const completerLocataire = outilEcriture<{ locataire_id: number; [k: string]: unknown }>({
  nom: 'completer_locataire',
  description:
    'Renseigne les coordonnées vides d\'un locataire : e-mail, téléphone, adresse, ville, code postal. Un champ déjà rempli est refusé. Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : enregistrement.',
  entite: 'locataire',
  schema: z
    .object({
      locataire_id: ID.describe('Locataire (voir « rechercher » ou « elements_manquants »).'),
      email: z.string().email().optional(),
      phone: TEXTE.max(20).optional(),
      address: TEXTE.optional(),
      city: TEXTE.max(100).optional(),
      postal_code: TEXTE.max(10).optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  verifier(_a, args) {
    return verifierVides(
      `SELECT ${NOM_LOCATAIRE} AS libelle, email, phone, address, city, postal_code
         FROM locataires LOC WHERE id = $1 FOR UPDATE`,
      args.locataire_id, 'Locataire', args, 'locataire_id',
      (champ) => `Ce champ est déjà rempli (${champ}) ; le corriger se fait à l'écran.`,
      'locataire',
    ) as Promise<Verification<undefined>>;
  },
  async ecrire(a, { locataire_id, ...corps }) {
    return resultatControleur(
      await appelerControleur(a, updateLocataire as any, { params: { id: String(locataire_id) }, body: corps }),
      'écriture',
    );
  },
});

// ─── Bail : relecture complete puis updateBail ─────────────────────────────

/**
 * Champs que `updateBail` lit dans le corps. ⚠️ Il ecrit `solde_reprise_date`
 * et `loyer_reprise` sans COALESCE : un corps partiel les effacerait. On lui
 * passe donc toujours le bail relu en entier, modifie des seuls changements.
 */
const CORPS_UPDATE_BAIL = [
  'start_date', 'loyer_ht', 'charges_ht', 'tva_applicable', 'tva_rate', 'tva_on_charges', 'end_date',
  'notice_period_months', 'depot_garantie', 'depot_garantie_received_date', 'indexation_applicable', 'indice_id',
  'indice_base_value', 'indice_base_year', 'indice_base_quarter', 'indexation_date_month', 'indexation_date_day',
  'indexation_frequency', 'franchise_start_date', 'franchise_end_date', 'quittancement_frequency', 'type_bail',
  'status', 'notes', 'solde_reprise', 'solde_reprise_date', 'loyer_reprise',
] as const;
const NUMERIQUES = new Set([
  'loyer_ht', 'charges_ht', 'tva_rate', 'depot_garantie', 'budget_charges_annuel', 'taxe_fonciere_annuelle',
]);

type Bail = Record<string, any>;

/** Les valeurs modifiables d'un bail, lisibles : l'instantane d'un apercu. */
const instantaneBail = (bail: Bail) =>
  Object.fromEntries([...CORPS_UPDATE_BAIL, ...Object.keys(COMPLEMENTS_BAIL)].map((k) => [k, lisible(k, bail[k])]));

/** Un bail non actif (termine) releve de la fin de bail, panier 3 : ecran seulement. */
const BAIL_NON_ACTIF = 'Un bail terminé se gère à l\'écran.';

const lireBail = async (id: number): Promise<Bail | null> =>
  (await pool.query(`SELECT * FROM baux WHERE id = $1 FOR UPDATE`, [id])).rows[0] ?? null;

/** Valeur lisible dans un apercu : dates en AAAA-MM-JJ, montants en nombres. */
function lisible(champ: string, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return ymd(v);
  if (NUMERIQUES.has(champ)) return Number(v);
  return v;
}

/** Valeur brute renvoyee au controleur : seules les dates sont remises en texte. */
const brut = (v: unknown) => (v instanceof Date ? ymd(v) : v);

async function majBail(a: Appelant, bail: Bail, changements: [string, unknown][]): Promise<ResultatOutil> {
  const corps: Record<string, unknown> = Object.fromEntries(CORPS_UPDATE_BAIL.map((k) => [k, brut(bail[k])]));
  for (const [champ, v] of changements) corps[champ] = v;
  return resultatControleur(
    await appelerControleur(a, updateBail as any, { params: { id: String(bail.id) }, body: corps }),
    'écriture',
  );
}

const completerBail = outilEcriture<{ bail_id: number; [k: string]: unknown }, Bail>({
  nom: 'completer_bail',
  description:
    'Renseigne la date de dernière indexation, le budget de charges annuel ou la taxe foncière annuelle d\'un bail, seulement si le champ est vide. Un champ déjà rempli se corrige avec « modifier_bail ». Premier appel : aperçu et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : enregistrement.',
  entite: 'bail',
  schema: z
    .object({
      bail_id: ID.describe('Bail (voir « rechercher » ou « elements_manquants »).'),
      last_indexation_date: COMPLEMENTS_BAIL.last_indexation_date.optional(),
      budget_charges_annuel: COMPLEMENTS_BAIL.budget_charges_annuel.optional(),
      taxe_fonciere_annuelle: COMPLEMENTS_BAIL.taxe_fonciere_annuelle.optional(),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(_a, args) {
    const champs = champsFournis(args, 'bail_id');
    if (!champs.length) return { erreur: 'Indiquez au moins un champ à compléter.' };
    const bail = await lireBail(args.bail_id);
    if (!bail) return { erreur: INTROUVABLE('Bail') };
    if (bail.status !== 'actif') return { erreur: BAIL_NON_ACTIF };
    for (const [champ] of champs) {
      if (bail[champ] !== null && bail[champ] !== undefined) {
        return { erreur: `Ce champ est déjà rempli, utilisez modifier_bail (${champ}).` };
      }
    }
    return {
      apercu: {
        client: await clientDe('bail', bail.id),
        bail: bail.code,
        changements: champs.map(([champ, apres]) => ({ champ, avant: null, apres })),
      },
      etat: bail,
      instantane: instantaneBail(bail),
    };
  },
  ecrire(a, args, bail) {
    return majBail(a, bail, champsFournis(args, 'bail_id'));
  },
});

const modifierBail = outilEcriture<{ bail_id: number; [k: string]: unknown }, Bail>({
  nom: 'modifier_bail',
  destructif: true,
  description:
    'Corrige un bail existant : loyer, charges, TVA, dates, préavis, montant du dépôt, franchise, fréquence de quittancement, date de dernière indexation, budget de charges, taxe foncière. La date de fin doit rester postérieure à aujourd\'hui, et celle d\'un bail déjà échu ne se change pas ici. Un bail terminé, le statut, la reprise et la réception du dépôt se gèrent à l\'écran. Premier appel : aperçu avant/après et jeton de confirmation, rien n\'est enregistré. Second appel avec les mêmes arguments et « confirmation » : enregistrement.',
  entite: 'bail',
  schema: z
    .object({
      bail_id: ID.describe('Bail (voir « rechercher »).'),
      ...Object.fromEntries(Object.entries(CLAUSES_BAIL).map(([k, s]) => [k, s.optional()])),
      ...Object.fromEntries(Object.entries(COMPLEMENTS_BAIL).map(([k, s]) => [k, s.optional()])),
      confirmation: CONFIRMATION,
    })
    .strict(),
  async verifier(_a, args) {
    const champs = champsFournis(args, 'bail_id');
    if (!champs.length) return { erreur: 'Indiquez au moins un champ à modifier.' };
    const bail = await lireBail(args.bail_id);
    if (!bail) return { erreur: INTROUVABLE('Bail') };
    if (bail.status !== 'actif') return { erreur: BAIL_NON_ACTIF };

    // Spec § 13.4 : la date de fin reste future. Un bail deja echu ne se
    // rouvre pas ici (fin de bail, panier 3) ; la nouvelle date doit etre future.
    const fin = args.end_date as string | undefined;
    if (fin !== undefined) {
      const auj = aujourdhuiParis();
      const finActuelle = ymd(bail.end_date);
      if (finActuelle !== null && finActuelle <= auj) {
        return { erreur: `Ce bail est arrivé à son terme le ${finActuelle} : sa date de fin ne se change pas ici. Une fin de bail ou une prolongation se gère à l'écran.` };
      }
      if (fin <= auj) {
        return { erreur: `La date de fin doit rester postérieure à aujourd'hui (${auj}). Une fin de bail se fait à l'écran.` };
      }
    }
    const debut = (args.start_date as string | undefined) ?? ymd(bail.start_date)!;
    const finRetenue = fin ?? ymd(bail.end_date);
    const dates = verifierDates(
      debut, finRetenue,
      (args.franchise_start_date as string | undefined) ?? ymd(bail.franchise_start_date),
      (args.franchise_end_date as string | undefined) ?? ymd(bail.franchise_end_date),
    );
    if (dates) return { erreur: dates };
    if (args.start_date !== undefined || fin !== undefined) {
      const chevauche = await chevauchement(bail.lot_id, debut, finRetenue, bail.id);
      if (chevauche) return { erreur: chevauche };
    }

    const changements: Changement[] = champs
      .map(([champ, apres]) => ({ champ, avant: lisible(champ, bail[champ]), apres }))
      .filter((c) => c.avant !== c.apres);
    if (!changements.length) return { erreur: 'Aucun changement : les valeurs demandées sont déjà celles du bail.' };
    return { apercu: { client: await clientDe('bail', bail.id), bail: bail.code, changements }, etat: bail, instantane: instantaneBail(bail) };
  },
  ecrire(a, args, bail) {
    return majBail(a, bail, champsFournis(args, 'bail_id'));
  },
});

/** Enregistre les huit outils d'ecriture (idempotent). */
export function enregistrerOutilsEcriture(): void {
  for (const o of [creerImmeuble, creerLot, creerLocataire, creerBail, completerLot, completerLocataire, completerBail, modifierBail]) {
    enregistrer(o);
  }
}
