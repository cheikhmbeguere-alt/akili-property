import { randomUUID } from 'crypto';
import { rawPool } from '../../config/database';
import { empreinte, jetonAleatoire, verifierPkce } from './crypto';
import { DEFI_PKCE, DUREE_ACCES_S, DUREE_CODE_S, DUREE_RENOUVELLEMENT_S, RESSOURCE, retourAutorise, sansBarreFinale } from './config';

// Serveur d'autorisation OAuth 2.1 du connecteur Claude : codes, jetons,
// rotation, revocation. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.
//
// Acces par `rawPool`, hors contexte RLS : la recherche d'un jeton par son
// empreinte a lieu AVANT de connaitre le tenant. Les tables oauth_* n'ont pas
// de RLS ; elles ne contiennent que des empreintes, des identifiants et des dates.
// Toutes les dates sont celles de la base (now()), jamais l'horloge du processus.
//
// Etats d'un jeton de renouvellement :
//   - `dernier_usage` pose  = deja echange (rotation normale, usage unique) ;
//   - `revoque_le` pose     = famille coupee (revocation ou vol detecte).
// La rotation ne pose JAMAIS `revoque_le` : un `revoque_le` dans une famille ne
// peut venir que d'une coupure, et coupe toute la famille.

export type Jetons = { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: 3600 };

/** Un refus OAuth, avec son code RFC 6749 / 7591 (`invalid_grant`, `invalid_client`...). */
export class ErreurOAuth extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'ErreurOAuth';
    this.code = code;
  }
}


// ── Inscription (RFC 7591) ───────────────────────────────────────────────────

export async function inscrireClient(nom: string, redirectUris: string[]): Promise<{ client_id: string }> {
  const uris = Array.isArray(redirectUris) ? [...new Set(redirectUris)] : [];
  if (uris.length === 0 || uris.length > 10 || !uris.every(retourAutorise)) {
    throw new ErreurOAuth('invalid_redirect_uri', 'Adresse de retour non autorisée par akiliproperty.');
  }
  const clientId = jetonAleatoire();
  const libelle = typeof nom === 'string' && nom.trim() ? nom.trim().slice(0, 120) : null;
  await rawPool.query('INSERT INTO oauth_clients (client_id, nom, redirect_uris) VALUES ($1, $2, $3)', [
    clientId,
    libelle,
    uris,
  ]);
  return { client_id: clientId };
}

// ── Code d'autorisation ──────────────────────────────────────────────────────

/**
 * Emet un code (60 s, usage unique) apres le consentement. Revalide le client,
 * l'adresse de retour, la ressource et le defi, meme si la route l'a deja fait.
 * Rend le code EN CLAIR, une seule fois ; seule son empreinte est stockee.
 */
export async function emettreCode(p: {
  clientId: string;
  userId: number;
  /** null = « Tous les clients » (superadmin seulement, controle par la route et par le contexte MCP). */
  tenantId: number | null;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
}): Promise<string> {
  const { rows } = await rawPool.query<{ redirect_uris: string[] }>(
    'SELECT redirect_uris FROM oauth_clients WHERE client_id = $1',
    [p.clientId],
  );
  if (rows.length === 0) throw new ErreurOAuth('invalid_client', 'Application inconnue.');
  if (!rows[0].redirect_uris.includes(p.redirectUri) || !retourAutorise(p.redirectUri)) {
    throw new ErreurOAuth('invalid_redirect_uri', 'Adresse de retour non reconnue pour cette application.');
  }
  if (typeof p.resource !== 'string' || sansBarreFinale(p.resource) !== RESSOURCE) {
    throw new ErreurOAuth('invalid_target', 'Ressource inconnue.');
  }
  if (typeof p.codeChallenge !== 'string' || !DEFI_PKCE.test(p.codeChallenge)) {
    throw new ErreurOAuth('invalid_request', 'PKCE S256 obligatoire.');
  }
  if (!Number.isInteger(p.userId) || (p.tenantId !== null && !Number.isInteger(p.tenantId))) {
    throw new ErreurOAuth('invalid_request', 'Utilisateur ou client manquant.');
  }

  const code = jetonAleatoire();
  await rawPool.query(
    `INSERT INTO oauth_codes (empreinte, client_id, user_id, tenant_id, redirect_uri, code_challenge, resource, expire_le)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))`,
    [empreinte(code), p.clientId, p.userId, p.tenantId, p.redirectUri, p.codeChallenge, RESSOURCE, DUREE_CODE_S],
  );
  return code;
}

// ── Jetons ───────────────────────────────────────────────────────────────────

/** `tenantId` null = connexion « Tous les clients » (spec § 14). */
type Connexion = { famille: string; clientId: string; userId: number; tenantId: number | null };

/** Emet une paire acces + renouvellement dans la famille. Rend les jetons EN CLAIR, une seule fois. */
async function emettreJetons(c: Connexion): Promise<Jetons> {
  const acces = jetonAleatoire();
  const renouvellement = jetonAleatoire();
  await rawPool.query(
    `INSERT INTO oauth_jetons (empreinte, type, famille, client_id, user_id, tenant_id, expire_le) VALUES
       ($1, 'acces',          $3, $4, $5, $6, now() + make_interval(secs => $7)),
       ($2, 'renouvellement', $3, $4, $5, $6, now() + make_interval(secs => $8))`,
    [empreinte(acces), empreinte(renouvellement), c.famille, c.clientId, c.userId, c.tenantId, DUREE_ACCES_S, DUREE_RENOUVELLEMENT_S],
  );
  return { access_token: acces, refresh_token: renouvellement, token_type: 'Bearer', expires_in: DUREE_ACCES_S };
}

/** Une famille est coupee des qu'un seul de ses jetons porte `revoque_le`. */
async function familleCoupee(famille: string): Promise<boolean> {
  const { rows } = await rawPool.query(
    'SELECT 1 FROM oauth_jetons WHERE famille = $1 AND revoque_le IS NOT NULL LIMIT 1',
    [famille],
  );
  return rows.length > 0;
}

export async function revoquerFamille(famille: string): Promise<void> {
  await rawPool.query('UPDATE oauth_jetons SET revoque_le = now() WHERE famille = $1 AND revoque_le IS NULL', [famille]);
}

/**
 * Coupe les connexions d'un client : toutes (`eteint`), ou celles des non superadmins (`cabinet`).
 * Les connexions « Tous les clients » (tenant_id NULL) ne sont pas touchees : elles se coupent
 * dans « Applications connectees » (spec § 14).
 */
export async function revoquerTenant(tenantId: number, opts: { saufSuperadmins?: boolean } = {}): Promise<void> {
  // Mode `cabinet` : seuls les superadmins gardent l'acces, on ne coupe que les autres.
  const filtre = opts.saufSuperadmins
    ? ` AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'superadmin')`
    : '';
  await rawPool.query(`UPDATE oauth_jetons SET revoque_le = now() WHERE tenant_id = $1 AND revoque_le IS NULL${filtre}`, [tenantId]);
  // Un code emis juste avant ne doit pas pouvoir etre echange apres.
  await rawPool.query(`UPDATE oauth_codes SET utilise_le = now() WHERE tenant_id = $1 AND utilise_le IS NULL${filtre}`, [tenantId]);
}

const refusCode = () => new ErreurOAuth('invalid_grant', 'Code invalide, expiré ou déjà utilisé.');

/** Echange un code contre une premiere paire de jetons (nouvelle famille). */
export async function echangerCode(p: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  resource: string;
}): Promise<Jetons> {
  if (!p.code || !p.codeVerifier) throw new ErreurOAuth('invalid_request', 'code et code_verifier sont requis.');

  // Consomme d'abord, atomiquement : un code ne sert qu'une fois, meme quand la
  // suite echoue, et deux echanges simultanes ne peuvent pas reussir tous les deux.
  const { rows } = await rawPool.query<{
    client_id: string;
    user_id: number;
    tenant_id: number | null;
    redirect_uri: string;
    code_challenge: string;
    resource: string;
    valide: boolean;
  }>(
    `UPDATE oauth_codes SET utilise_le = now()
      WHERE empreinte = $1 AND utilise_le IS NULL
      RETURNING client_id, user_id, tenant_id, redirect_uri, code_challenge, resource, (expire_le > now()) AS valide`,
    [empreinte(p.code)],
  );
  const c = rows[0];
  if (!c || !c.valide) throw refusCode();
  if (c.client_id !== p.clientId) throw refusCode();
  if (c.redirect_uri !== p.redirectUri) throw refusCode();
  if (typeof p.resource !== 'string' || sansBarreFinale(p.resource) !== c.resource || c.resource !== RESSOURCE) {
    throw refusCode();
  }
  if (!verifierPkce(p.codeVerifier, c.code_challenge)) throw refusCode();

  return emettreJetons({ famille: randomUUID(), clientId: c.client_id, userId: c.user_id, tenantId: c.tenant_id });
}

const refusRenouvellement = () => new ErreurOAuth('invalid_grant', 'Jeton de renouvellement invalide.');

/**
 * Rotation : le jeton de renouvellement presente est consomme et une paire neuve
 * est emise dans la meme famille. La reutilisation d'un jeton deja tourne est un
 * signe de vol : on ne sait pas qui, du voleur ou de la personne, l'a utilise en
 * premier, donc toute la famille est coupee.
 */
export async function renouveler(p: { refreshToken: string; clientId: string }): Promise<Jetons> {
  if (!p.refreshToken) throw refusRenouvellement();
  const e = empreinte(p.refreshToken);
  const { rows } = await rawPool.query<{
    type: string;
    famille: string;
    client_id: string;
    user_id: number;
    tenant_id: number | null;
    revoque: boolean;
  }>(
    `SELECT type, famille, client_id, user_id, tenant_id, (revoque_le IS NOT NULL) AS revoque
       FROM oauth_jetons WHERE empreinte = $1`,
    [e],
  );
  const j = rows[0];
  if (!j || j.type !== 'renouvellement' || j.client_id !== p.clientId || j.revoque) throw refusRenouvellement();

  // Consommation atomique : une seule rotation peut reussir pour ce jeton.
  const pris = await rawPool.query<{ valide: boolean }>(
    `UPDATE oauth_jetons SET dernier_usage = now()
      WHERE empreinte = $1 AND dernier_usage IS NULL AND revoque_le IS NULL
      RETURNING (expire_le > now()) AS valide`,
    [e],
  );
  if (pris.rows.length === 0) {
    await revoquerFamille(j.famille);
    throw refusRenouvellement();
  }
  if (!pris.rows[0].valide) throw refusRenouvellement();
  if (await familleCoupee(j.famille)) throw refusRenouvellement();

  const n = await emettreJetons({ famille: j.famille, clientId: j.client_id, userId: j.user_id, tenantId: j.tenant_id });
  // Une coupure arrivee PENDANT cette rotation a revoque les lignes existantes,
  // pas la paire neuve : on la revoque avec le reste et on ne la rend pas.
  if (await familleCoupee(j.famille)) {
    await revoquerFamille(j.famille);
    throw refusRenouvellement();
  }
  return n;
}

// ── Revocation (RFC 7009) ────────────────────────────────────────────────────

/** Coupe toute la connexion du jeton (acces ou renouvellement). Un jeton inconnu est ignore. */
export async function revoquer(jeton: string): Promise<void> {
  if (!jeton) return;
  await rawPool.query(
    `UPDATE oauth_jetons SET revoque_le = now()
      WHERE revoque_le IS NULL AND famille = (SELECT famille FROM oauth_jetons WHERE empreinte = $1)`,
    [empreinte(jeton)],
  );
}

// ── Verification d'un jeton d'acces (serveur MCP) ────────────────────────────

/**
 * L'identite portee par un jeton d'acces, ou null s'il est inconnu, expire,
 * revoque ou de famille coupee. Ne juge NI le compte NI l'interrupteur du
 * tenant : c'est le role de l'appelant (contexte MCP).
 */
export async function verifierAcces(
  jeton: string,
): Promise<{ userId: number; tenantId: number | null; clientId: string } | null> {
  if (!jeton) return null;
  const e = empreinte(jeton);
  const { rows } = await rawPool.query<{ user_id: number; tenant_id: number | null; client_id: string }>(
    `SELECT j.user_id, j.tenant_id, j.client_id
       FROM oauth_jetons j
      WHERE j.empreinte = $1 AND j.type = 'acces' AND j.revoque_le IS NULL AND j.expire_le > now()
        AND NOT EXISTS (SELECT 1 FROM oauth_jetons f WHERE f.famille = j.famille AND f.revoque_le IS NOT NULL)`,
    [e],
  );
  if (rows.length === 0) return null;
  // Une ecriture par minute au plus suffit a dater le dernier usage.
  await rawPool.query(
    `UPDATE oauth_jetons SET dernier_usage = now()
      WHERE empreinte = $1 AND (dernier_usage IS NULL OR dernier_usage < now() - interval '1 minute')`,
    [e],
  );
  return { userId: rows[0].user_id, tenantId: rows[0].tenant_id, clientId: rows[0].client_id };
}
