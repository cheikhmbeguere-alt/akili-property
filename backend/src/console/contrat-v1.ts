// empreinte-contrat-v1: 7c6d06f8099126d9a8fd4ccd99eeca61ce97da8e022934b0f5f045820c5644ee
import { z } from 'zod'

/**
 * Le contrat de lecture de la console, version 1.
 *
 * ⚠️ Ce fichier est RECOPIE A L'IDENTIQUE dans chaque application branchee
 * (InLawyer et les autres applications) et dans la console. La PREMIERE ligne
 * porte le sha256 de tout ce qui suit (des le premier caractere de la ligne 2) ;
 * la console et chaque application portent la meme premiere ligne. Le test
 * tests/console/contrat-empreinte.test.ts la recalcule : modifier le contrat
 * sans recalculer l'empreinte le fait echouer, et deux copies qui different se
 * reconnaissent a leur premiere ligne.
 *
 * ⚠️ `.strict()` a TOUS les niveaux : c'est la regle « jamais le metier »
 * rendue mecanique. Une cle que le schema ne connait pas fait echouer la
 * validation, donc le test de non-fuite de l'application.
 *
 * `null` = inconnu. Jamais 0 ni false par defaut.
 */
const iso = z.string().datetime({ offset: true })

export const CronV1 = z.object({
  nom: z.string().min(1),
  intervalleMaxHeures: z.number().int().positive().nullable(),
  dernierDebut: iso.nullable(),
  derniereFin: iso.nullable(),
  ok: z.boolean().nullable(),
  message: z.string().max(200).nullable(),
}).strict()

export const SanteV1 = z.object({
  contrat: z.literal('v1'),
  application: z.string().min(1),
  version: z.string().min(1),
  construiteLe: iso.nullable(),
  base: z.object({ ok: z.boolean(), latenceMs: z.number().int().nonnegative().nullable() }).strict(),
  crons: z.array(CronV1),
  mail: z.object({ configure: z.boolean(), transport: z.string().nullable() }).strict(),
  sauvegarde: z.object({ derniere: iso, tailleOctets: z.number().int().nonnegative() }).strict().nullable(),
}).strict()

export const ConnecteurV1 = z.object({
  type: z.string().min(1),
  etat: z.enum(['actif', 'coupe', 'erreur', 'non-branche']),
  depuis: iso.nullable(),
  derniereSynchro: iso.nullable(),
  /** Booleens d'etat seulement (usages allumes, etc.), jamais un contenu. */
  detail: z.record(z.string(), z.union([z.boolean(), z.record(z.string(), z.boolean())])).nullable(),
}).strict()

export const ClientV1 = z.object({
  id: z.string().min(1),
  nom: z.string(),
  statut: z.enum(['actif', 'suspendu']),
  creeLe: iso.nullable(),
  modules: z.array(z.string()),
  connecteurs: z.array(ConnecteurV1),
  volumes: z.object({
    comptesActifs: z.number().int().nonnegative().nullable(),
    comptesDejaConnectes: z.number().int().nonnegative().nullable(),
    dossiers: z.number().int().nonnegative().nullable(),
    heuresSaisies30j: z.number().nonnegative().nullable(),
  }).strict(),
  derniereActivite: iso.nullable(),
}).strict()

export const ClientsV1 = z.object({ contrat: z.literal('v1'), clients: z.array(ClientV1) }).strict()

export const CompteV1 = z.object({
  id: z.string().min(1),
  nom: z.string(),
  email: z.string(),
  roles: z.array(z.string()),
  statut: z.enum(['actif', 'invite', 'desactive']),
  derniereConnexion: iso.nullable(),
  motDePasse: z.boolean().nullable(),
  microsoftLie: z.boolean().nullable(),
  agendaRelie: z.boolean().nullable(),
  complementUtilise: z.boolean().nullable(),
}).strict()

export const ComptesV1 = z.object({ contrat: z.literal('v1'), client: z.string().min(1), comptes: z.array(CompteV1) }).strict()

// ---- v1.1 : messagerie client (lot 2a) ----------------------------------
// Additif : les routes du lot 1 ne changent pas. Une image ne sort JAMAIS
// dans la liste : son type et son poids seulement ; les octets passent par
// une route a part, a la demande.
const texteContexte = z.string().max(300).nullable()

export const MessageV1 = z.object({
  id: z.string().uuid(),
  de: z.enum(['client', 'equipe']),
  texte: z.string(),
  image: z.object({ type: z.enum(['image/png', 'image/jpeg']), octets: z.number().int().positive() }).strict().nullable(),
  envoyeLe: iso,
  luParClientLe: iso.nullable(),
}).strict()

export const ConversationV1 = z.object({
  id: z.string().uuid(),
  client: z.string().min(1),
  auteur: z.object({ id: z.string().min(1), nom: z.string(), email: z.string() }).strict(),
  type: z.enum(['bug', 'besoin', 'question']),
  etat: z.enum(['nouveau', 'en_cours', 'resolu']),
  contexte: z.object({ page: texteContexte, version: texteContexte, navigateur: texteContexte }).strict(),
  creeeLe: iso,
  modifieeLe: iso,
  messages: z.array(MessageV1),
}).strict()

/** `curseur` est opaque pour la console ; `null` = rien vu encore. */
export const SupportV1 = z.object({
  contrat: z.literal('v1'),
  conversations: z.array(ConversationV1),
  curseur: z.string().min(1).nullable(),
  encore: z.boolean(),
}).strict()

export const ReponseSupportV1 = z.object({ id: z.string().uuid(), texte: z.string().min(1).max(10_000) }).strict()
export const EtatSupportV1 = z.object({ etat: z.enum(['en_cours', 'resolu']) }).strict()
/** `mail` : true envoye, false echec, null deja enregistree (rejeu) ou sans objet. */
export const AccuseSupportV1 = z.object({ ok: z.literal(true), mail: z.boolean().nullable() }).strict()

// ---- v1.2 : activite d'un compte (lot Utilisateurs, 12/11/2026) ----------
// Additif. Route : GET /api/console/v1/activite?compte=<id>, 30 jours au plus.
// NOMS D'ECRANS et COMPTEURS seulement : jamais un nom de dossier, d'entreprise,
// de client du cabinet, ni une recherche tapee. `ecran` est un libelle fixe
// choisi par l'application (« Planning »), jamais un chemin concret.
const jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const ConnexionV1 = z.object({
  le: iso,
  moyen: z.enum(['mot_de_passe', 'microsoft', 'lien', 'autre']).nullable(),
  appareil: z.enum(['ordinateur', 'telephone', 'tablette']).nullable(),
}).strict()

export const EcranV1 = z.object({ le: iso, ecran: z.string().min(1).max(80) }).strict()

/** Un compteur par jour et par sorte d'action (« heures_saisies », 7.5). */
export const ActionV1 = z.object({ jour, cle: z.string().min(1).max(40), libelle: z.string().min(1).max(60), nombre: z.number().nonnegative() }).strict()

/** Etape de prise en main ; `fait: null` = inconnu. */
export const EtapeV1 = z.object({ cle: z.string().min(1).max(40), libelle: z.string().min(1).max(60), fait: z.boolean().nullable() }).strict()

export const ActiviteV1 = z.object({
  contrat: z.literal('v1'),
  compte: z.string().min(1),
  depuis: iso,
  connexions: z.array(ConnexionV1).max(500),
  ecrans: z.array(EcranV1).max(3000),
  actions: z.array(ActionV1).max(2000),
  etapes: z.array(EtapeV1).max(20),
}).strict()

export type Sante = z.infer<typeof SanteV1>
export type CronV1 = z.infer<typeof CronV1>
export type ConnecteurV1 = z.infer<typeof ConnecteurV1>
export type ClientV1 = z.infer<typeof ClientV1>
export type Clients = z.infer<typeof ClientsV1>
export type CompteV1 = z.infer<typeof CompteV1>
export type Comptes = z.infer<typeof ComptesV1>
export type MessageV1 = z.infer<typeof MessageV1>
export type ConversationV1 = z.infer<typeof ConversationV1>
export type SupportV1 = z.infer<typeof SupportV1>
export type ReponseSupportV1 = z.infer<typeof ReponseSupportV1>
export type EtatSupportV1 = z.infer<typeof EtatSupportV1>
export type AccuseSupportV1 = z.infer<typeof AccuseSupportV1>
export type Activite = z.infer<typeof ActiviteV1>
export type ConnexionV1 = z.infer<typeof ConnexionV1>
export type EcranV1 = z.infer<typeof EcranV1>
export type ActionV1 = z.infer<typeof ActionV1>
export type EtapeV1 = z.infer<typeof EtapeV1>
