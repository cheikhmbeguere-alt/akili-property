// ─────────────────────────────────────────────────────────────────────────────
// Pennylane CABINET (Firm API v1) : portefeuille des sociétés du cabinet AKILI
// ─────────────────────────────────────────────────────────────────────────────
// Contrat (documentation Firm, déjà éprouvé dans le dépôt Increase) :
//   GET {BASE}/companies?page&per_page            scope companies:readonly
//       -> { items, total_pages, current_page, total_items, per_page }
//   GET {BASE}/companies/{id}/trial_balance?period_start&period_end&page&per_page
//       scope trial_balance:readonly
//       -> { items: [{ number, label, debits, credits }], total_pages, ... }
// Débit : 25 requêtes / 5 s par jeton, 429 avec retry-after.
//
// Le jeton (PENNYLANE_FIRM_TOKEN) ne quitte jamais ce module : il n'est ni
// renvoyé au front, ni loggé, ni placé dans une URL.
//
// Les fonctions pures (normalisation, détection, plan de rattachement) sont
// séparées du réseau pour être vérifiables sans Pennylane.
// ─────────────────────────────────────────────────────────────────────────────

export const BASE_FIRM = 'https://app.pennylane.com/api/external/firm/v1';
const MAX_PAGES = 100;

// ─── Types ────────────────────────────────────────────────────────────────────
export interface SocieteBrute {
  id: number | string;
  name?: string | null;
  billing_company_name?: string | null;
  siren?: string | null;
  siret?: string | null;
  reg_no?: string | null;
  registration_number?: string | null;
  address?: string | null;
  city?: string | null;
  postal_code?: string | null;
  activity_code?: string | null;
  external_id?: string | null;
  client_code?: string | null;
}

export interface SocieteCabinet {
  pennylaneId: string;
  nom: string;
  siren: string | null;
  siret: string | null;
  adresse: string | null;
  codePostal: string | null;
  ville: string | null;
  codeNaf: string | null;
  codeClient: string | null;
}

export interface Detection {
  immobilier: boolean;
  /** Raisons lisibles, vides si rien n'a été détecté. */
  raisons: string[];
}

export interface LigneBalance {
  compte: string;
  libelle: string;
  debit: number;
  credit: number;
}

export class ErreurPennylaneCabinet extends Error {
  constructor(message: string, readonly code: 'JETON_ABSENT' | 'JETON_REFUSE' | 'DROITS' | 'DEBIT' | 'INJOIGNABLE' | 'HTTP', readonly status?: number) {
    super(message);
  }
}

// ─── Normalisation (pur) ──────────────────────────────────────────────────────
const texte = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

const chiffres = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** C'est la LONGUEUR qui tranche (9 = SIREN, 14 = SIRET), pas le nom du champ. */
export function immatriculation(c: SocieteBrute): { siren: string | null; siret: string | null } {
  const candidats = [c.siret, c.reg_no, c.registration_number, c.siren].map(chiffres);
  const siret = candidats.find(x => x.length === 14) ?? null;
  const siren = candidats.find(x => x.length === 9) ?? (siret ? siret.slice(0, 9) : null);
  return { siren, siret };
}

export function normaliserSociete(c: SocieteBrute): SocieteCabinet | null {
  const nom = texte(c.name) ?? texte(c.billing_company_name);
  if (!nom || c.id === null || c.id === undefined || String(c.id).trim() === '') return null;
  const { siren, siret } = immatriculation(c);
  const naf = String(c.activity_code ?? '').replace(/[\s.]/g, '').toUpperCase();
  return {
    pennylaneId: String(c.id).trim(),
    nom,
    siren,
    siret,
    adresse: texte(c.address),
    codePostal: texte(c.postal_code),
    ville: texte(c.city),
    codeNaf: /^\d{4}[A-Z]$/.test(naf) ? naf : null,
    codeClient: texte(c.client_code),
  };
}

// ─── Détection « a de l'immobilier » (pur) ────────────────────────────────────
// Niveau 1, gratuit (aucun appel en plus de la liste) : forme juridique dans le
// nom, mots du métier, code NAF immobilier.
// Niveau 2, à la demande (un appel balance par société) : solde débiteur sur
// 211 (terrains) / 213 (constructions) / 214 (constructions sur sol d'autrui),
// ou produits de location (7083, ou 706x dont le libellé parle de loyer).

const NAF_IMMO: Record<string, string> = {
  '6820A': 'location de logements',
  '6820B': 'location de terrains et autres biens immobiliers',
  '6810Z': 'marchand de biens',
  '6832A': 'administration d\'immeubles',
  '4110A': 'promotion immobilière de logements',
  '4110B': 'promotion immobilière de bureaux',
  '4110C': 'promotion immobilière d\'autres bâtiments',
  '4110D': 'supports juridiques de programmes',
};

const sansAccents = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

export function detecterParIdentite(s: Pick<SocieteCabinet, 'nom' | 'codeNaf'>): Detection {
  const raisons: string[] = [];
  const nom = sansAccents(s.nom);
  const forme = /\b(SCI|SCCV|SCPI|SCIA|S\.C\.I\.?)\b/.exec(nom);
  if (forme) raisons.push(`Forme ${forme[1].replace(/\./g, '')} dans le nom`);
  else if (/SOCIETE CIVILE IMMOBILIERE/.test(nom)) raisons.push('Société civile immobilière dans le nom');
  else if (/\b(IMMO|IMMOBILIER|IMMOBILIERE|FONCIER|FONCIERE|PATRIMOINE|PATRIMONIALE)\b/.test(nom)) {
    raisons.push('Nom évoquant l\'immobilier');
  }
  if (s.codeNaf && NAF_IMMO[s.codeNaf]) raisons.push(`Code NAF ${s.codeNaf} (${NAF_IMMO[s.codeNaf]})`);
  return { immobilier: raisons.length > 0, raisons };
}

const fmtEuros = (n: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);

export function detecterParBalance(lignes: LigneBalance[]): Detection {
  const raisons: string[] = [];
  const solde = (prefixe: string) =>
    lignes.filter(l => l.compte.startsWith(prefixe)).reduce((t, l) => t + l.debit - l.credit, 0);
  const immos: [string, string][] = [['211', 'terrains'], ['213', 'constructions'], ['214', 'constructions sur sol d\'autrui']];
  for (const [p, lib] of immos) {
    const v = solde(p);
    if (v > 0.5) raisons.push(`Compte ${p} (${lib}) : ${fmtEuros(v)}`);
  }
  const loyers = lignes
    .filter(l => l.compte.startsWith('7083') ||
      (l.compte.startsWith('706') && /LOYER|LOCATI/.test(sansAccents(l.libelle))))
    .reduce((t, l) => t + l.credit - l.debit, 0);
  if (loyers > 0.5) raisons.push(`Loyers en produits : ${fmtEuros(loyers)}`);
  return { immobilier: raisons.length > 0, raisons };
}

// ─── Rattachement (pur) ───────────────────────────────────────────────────────
export interface SciExistante {
  id: number;
  code: string;
  name: string;
  siret: string | null;
  tenant_id: number | null;
  tenant_name: string | null;
  pennylane_company_id: string | null;
}

export type DecisionRattachement =
  | { action: 'creer'; societe: SocieteCabinet }
  | { action: 'deja_rattachee'; societe: SocieteCabinet; sci: SciExistante; lierPennylane: boolean }
  | { action: 'autre_client'; societe: SocieteCabinet; sci: SciExistante }
  | { action: 'introuvable'; pennylaneId: string };

const siren9 = (s: string | null | undefined) => {
  const d = chiffres(s);
  return d.length >= 9 ? d.slice(0, 9) : null;
};

/** SCI déjà connue : même identifiant Pennylane d'abord, sinon même SIREN (9 premiers chiffres du SIRET stocké). */
export function trouverSciExistante(s: SocieteCabinet, scis: SciExistante[]): SciExistante | null {
  const parId = scis.find(x => x.pennylane_company_id === s.pennylaneId);
  if (parId) return parId;
  if (!s.siren) return null;
  return scis.find(x => !x.pennylane_company_id && siren9(x.siret) === s.siren) ?? null;
}

export function planifierRattachement(
  ids: string[],
  catalogue: SocieteCabinet[],
  scis: SciExistante[],
  tenantId: number,
): DecisionRattachement[] {
  const parId = new Map(catalogue.map(s => [s.pennylaneId, s]));
  const vus = new Set<string>();
  const out: DecisionRattachement[] = [];
  for (const brut of ids) {
    const id = String(brut).trim();
    if (!id || vus.has(id)) continue;
    vus.add(id);
    const societe = parId.get(id);
    if (!societe) { out.push({ action: 'introuvable', pennylaneId: id }); continue; }
    const sci = trouverSciExistante(societe, scis);
    if (!sci) out.push({ action: 'creer', societe });
    else if (sci.tenant_id === tenantId) out.push({ action: 'deja_rattachee', societe, sci, lierPennylane: !sci.pennylane_company_id });
    else out.push({ action: 'autre_client', societe, sci });
  }
  return out;
}

/** Code SCI lisible tiré du nom, rendu unique parmi `pris` (comparaison sans casse). */
export function genererCode(nom: string, pris: Set<string>): string {
  const base = (sansAccents(nom).replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'SCI').replace(/-+$/, '');
  let code = base;
  for (let n = 2; pris.has(code.toUpperCase()); n++) code = `${base}-${n}`;
  pris.add(code.toUpperCase());
  return code;
}

export function adresseComplete(s: SocieteCabinet): string | null {
  const ville = [s.codePostal, s.ville].filter(Boolean).join(' ');
  const a = [s.adresse, ville].filter(Boolean).join(', ');
  return a || null;
}

export function slugifier(str: string): string {
  return str.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
}

// ─── Réseau ───────────────────────────────────────────────────────────────────
export type Appel = (url: string, init: RequestInit) => Promise<Response>;
const appelDefaut: Appel = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });

export function jetonCabinet(): string {
  const j = process.env.PENNYLANE_FIRM_TOKEN?.trim();
  if (!j) {
    throw new ErreurPennylaneCabinet(
      'Jeton Pennylane cabinet absent : renseignez PENNYLANE_FIRM_TOKEN dans la configuration du serveur (Pennylane, Paramètres du cabinet, Jetons, scopes companies:readonly et trial_balance:readonly).',
      'JETON_ABSENT',
    );
  }
  return j;
}

/** Espacement des appels du processus (25 req / 5 s partagées par le jeton). */
export const regulateur = {
  intervalleMs: 250,
  essais429: 3,
  attendreMaxMs: 15_000,
  dernierAppel: 0,
  attendre: (ms: number) => new Promise<void>(ok => setTimeout(ok, ms)),
};

async function getJson<T>(url: string, jeton: string, appel: Appel): Promise<T> {
  let r: Response | undefined;
  for (let essai = 0; ; essai++) {
    const reste = regulateur.dernierAppel + regulateur.intervalleMs - Date.now();
    if (reste > 0) await regulateur.attendre(reste);
    regulateur.dernierAppel = Date.now();
    try {
      r = await appel(url, { headers: { Authorization: `Bearer ${jeton}`, Accept: 'application/json' } });
    } catch {
      throw new ErreurPennylaneCabinet('Pennylane ne répond pas (réseau ou délai dépassé).', 'INJOIGNABLE');
    }
    if (r.status !== 429 || essai >= regulateur.essais429) break;
    const s = Number(r.headers.get('retry-after'));
    await regulateur.attendre(Math.min(regulateur.attendreMaxMs, Number.isFinite(s) && s > 0 ? s * 1000 : 2000));
  }
  if (r.status === 401) throw new ErreurPennylaneCabinet('Le jeton Pennylane cabinet est refusé (expiré ou révoqué) : générez-en un nouveau et mettez à jour PENNYLANE_FIRM_TOKEN.', 'JETON_REFUSE', 401);
  if (r.status === 403) throw new ErreurPennylaneCabinet('Le jeton Pennylane cabinet n\'a pas les droits nécessaires (companies:readonly, trial_balance:readonly).', 'DROITS', 403);
  if (r.status === 429) throw new ErreurPennylaneCabinet('Pennylane limite le nombre d\'appels : réessayez dans quelques secondes.', 'DEBIT', 429);
  if (!r.ok) throw new ErreurPennylaneCabinet(`Pennylane a refusé l'appel (HTTP ${r.status}).`, 'HTTP', r.status);
  return (await r.json()) as T;
}

type Page<T> = { items?: T[]; total_pages?: number; has_more?: boolean; next_cursor?: string | null };

/**
 * Déroule une pagination page/per_page sans se fier au seul `total_pages` :
 * une page PLEINE est suivie d'une autre (leçon d'une balance tronquée à
 * exactement per_page lignes). Accepte aussi un curseur si Pennylane en rend un.
 */
async function toutesLesPages<T>(urlDe: (page: number, curseur: string | null) => string, parPage: number, jeton: string, appel: Appel): Promise<T[]> {
  const out: T[] = [];
  let curseur: string | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const j: Page<T> = await getJson<Page<T>>(urlDe(page, curseur), jeton, appel);
    const items = j.items ?? [];
    out.push(...items);
    if (typeof j.has_more === 'boolean') {
      if (!j.has_more) return out;
      curseur = texte(j.next_cursor);
      continue;
    }
    const total = j.total_pages ?? 0;
    if (page >= total && items.length < parPage) return out;
  }
  throw new ErreurPennylaneCabinet('Pagination Pennylane sans fin : arrêt au garde-fou.', 'HTTP');
}

export async function listerSocietesCabinet(jeton: string, appel: Appel = appelDefaut): Promise<SocieteCabinet[]> {
  const parPage = 100;
  const brutes = await toutesLesPages<SocieteBrute>(
    (page, curseur) => `${BASE_FIRM}/companies?per_page=${parPage}&page=${page}${curseur ? `&cursor=${encodeURIComponent(curseur)}` : ''}`,
    parPage, jeton, appel,
  );
  return brutes.map(normaliserSociete).filter((s): s is SocieteCabinet => s !== null);
}

/** Balance sur l'année civile précédente et l'année en cours (à-nouveaux inclus pour un exercice civil). */
export function periodeBalance(jour = new Date()): { debut: string; fin: string } {
  return { debut: `${jour.getUTCFullYear() - 1}-01-01`, fin: jour.toISOString().slice(0, 10) };
}

export async function lireBalance(jeton: string, pennylaneId: string, appel: Appel = appelDefaut, jour = new Date()): Promise<LigneBalance[]> {
  const { debut, fin } = periodeBalance(jour);
  const parPage = 500;
  const brutes = await toutesLesPages<{ number?: string | null; formatted_number?: string | null; label?: string | null; debits?: string | number | null; credits?: string | number | null }>(
    page => `${BASE_FIRM}/companies/${encodeURIComponent(pennylaneId)}/trial_balance?period_start=${debut}&period_end=${fin}&page=${page}&per_page=${parPage}`,
    parPage, jeton, appel,
  );
  const montant = (v: unknown) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  return brutes
    .map(l => ({ compte: texte(l.number) ?? texte(l.formatted_number) ?? '', libelle: texte(l.label) ?? '', debit: montant(l.debits), credit: montant(l.credits) }))
    .filter(l => l.compte);
}

// ─── Caches en mémoire (portefeuille ~100 sociétés) ───────────────────────────
const DUREE_LISTE_MS = 10 * 60 * 1000;
const DUREE_BALANCE_MS = 6 * 60 * 60 * 1000;
let cacheListe: { quand: number; societes: SocieteCabinet[] } | null = null;
const cacheBalance = new Map<string, { quand: number; detection: Detection }>();

export async function societesCabinet(opts: { rafraichir?: boolean; appel?: Appel } = {}): Promise<SocieteCabinet[]> {
  const jeton = jetonCabinet();
  if (!opts.rafraichir && cacheListe && Date.now() - cacheListe.quand < DUREE_LISTE_MS) return cacheListe.societes;
  const societes = await listerSocietesCabinet(jeton, opts.appel);
  cacheListe = { quand: Date.now(), societes };
  return societes;
}

export function detectionBalanceEnCache(pennylaneId: string): Detection | null {
  const c = cacheBalance.get(pennylaneId);
  return c && Date.now() - c.quand < DUREE_BALANCE_MS ? c.detection : null;
}

export async function analyserBalance(pennylaneId: string, appel?: Appel): Promise<Detection> {
  const enCache = detectionBalanceEnCache(pennylaneId);
  if (enCache) return enCache;
  const detection = detecterParBalance(await lireBalance(jetonCabinet(), pennylaneId, appel));
  cacheBalance.set(pennylaneId, { quand: Date.now(), detection });
  return detection;
}
