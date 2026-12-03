import express, { NextFunction, Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import pool, { rawPool } from '../../config/database';
import { authMiddleware, AuthRequest } from '../../middleware/auth.middleware';
import { DEFI_PKCE, EMETTEUR, RESSOURCE, retourAutorise, sansBarreFinale } from './config';
import { echangerCode, emettreCode, ErreurOAuth, inscrireClient, renouveler, revoquer } from './service';

// Routes OAuth 2.1 du connecteur Claude. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.
//
// ⚠️ Montees dans src/index.ts AVANT `cors` (qui repond 500 a une origine
// inconnue) et avant le `express.json()` global. Le routeur est monte a la
// racine : les lecteurs de corps sont donc poses ROUTE PAR ROUTE, jamais en
// `router.use`, sinon ils s'appliqueraient a toutes les requetes de l'appli.
//
// CORS ouvert (`*`) sur les seules routes publiques (metadonnees, inscription,
// jeton, revocation) : aucune n'utilise de cookie. Les routes `/oauth/autoriser/*`
// (jeton de session de l'appli) restent sans CORS : seule l'appli les appelle.

const router = Router();

// ── Reponses communes ────────────────────────────────────────────────────────

function corsOuvert(_req: Request, res: Response, next: NextFunction) {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version',
  });
  next();
}

/** RFC 6749 § 5.1 : rien de ce qui touche aux jetons ne se met en cache. */
function sansCache(res: Response) {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
}

function erreurOAuth(res: Response, statut: number, error: string, description?: string) {
  sansCache(res);
  return res.status(statut).json(description ? { error, error_description: description } : { error });
}

/** Lecteur de corps dont l'echec (JSON illisible, trop gros) rend une erreur OAuth, pas la page d'erreur d'Express. */
function lecteur(parseur: express.RequestHandler, codeErreur: string): express.RequestHandler {
  return (req, res, next) =>
    parseur(req, res, (err?: unknown) => (err ? erreurOAuth(res, 400, codeErreur, 'Corps illisible.') : next()));
}
const lireJson = (code: string) => lecteur(express.json({ limit: '32kb' }), code);
const lireFormulaire = (code: string) => lecteur(express.urlencoded({ extended: false, limit: '32kb' }), code);

/** Une seule valeur texte non vide par parametre : un parametre repete ou d'un autre type est refuse. */
const texte = z.string().min(1).max(2048);

// ── Metadonnees (RFC 8414, RFC 9728) ─────────────────────────────────────────

function metadonneesServeur() {
  return {
    issuer: EMETTEUR,
    authorization_endpoint: `${EMETTEUR}/oauth/authorize`,
    token_endpoint: `${EMETTEUR}/oauth/token`,
    registration_endpoint: `${EMETTEUR}/oauth/register`,
    revocation_endpoint: `${EMETTEUR}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    // RFC 9207 : l'emetteur est rendu dans la redirection (pour ChatGPT plus tard).
    authorization_response_iss_parameter_supported: true,
  };
}

function metadonneesRessource() {
  return {
    resource: RESSOURCE,
    authorization_servers: [EMETTEUR],
    bearer_methods_supported: ['header'],
    resource_name: 'akiliproperty',
  };
}

const CHEMINS_SERVEUR = ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/api/mcp'];
const CHEMINS_RESSOURCE = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp'];

router.options([...CHEMINS_SERVEUR, ...CHEMINS_RESSOURCE], corsOuvert, (_req, res) => res.sendStatus(204));
router.get(CHEMINS_SERVEUR, corsOuvert, (_req, res) => res.json(metadonneesServeur()));
router.get(CHEMINS_RESSOURCE, corsOuvert, (_req, res) => res.json(metadonneesRessource()));

// ── Inscription (RFC 7591) ───────────────────────────────────────────────────

// ⚠️ Les inscriptions viennent des serveurs d'Anthropic, partages entre tous
// leurs clients : plafond large, il ne sert qu'a eviter qu'on remplisse la table.
// La liste blanche des adresses de retour est la vraie barriere.
const limiteInscription = rateLimit({ windowMs: 3600_000, max: 300, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => erreurOAuth(res, 429, 'slow_down', 'Trop de demandes.') });

const MetaClient = z.object({
  client_name: z.string().max(500).optional(),
  redirect_uris: z.array(z.string().max(2048)).min(1).max(10),
});

router.options('/oauth/register', corsOuvert, (_req, res) => res.sendStatus(204));
router.post('/oauth/register', corsOuvert, limiteInscription, lireJson('invalid_client_metadata'), async (req, res) => {
  const meta = MetaClient.safeParse(req.body);
  if (!meta.success) return erreurOAuth(res, 400, 'invalid_client_metadata', 'redirect_uris (liste) est requis.');
  try {
    const { client_id } = await inscrireClient(meta.data.client_name ?? '', meta.data.redirect_uris);
    sansCache(res);
    return res.status(201).json({
      client_id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: meta.data.client_name,
      redirect_uris: [...new Set(meta.data.redirect_uris)],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    });
  } catch (e) {
    if (e instanceof ErreurOAuth) return erreurOAuth(res, 400, 'invalid_redirect_uri', e.message);
    console.error('[oauth] inscription :', e);
    return erreurOAuth(res, 500, 'server_error');
  }
});

// ── Demande d'autorisation ───────────────────────────────────────────────────

const Demande = z.object({
  response_type: texte,
  client_id: texte,
  redirect_uri: texte,
  code_challenge: texte,
  code_challenge_method: texte,
  resource: texte,
  state: z.string().max(2048).optional(),
  scope: z.string().max(2048).optional(),
});
type Demande = z.infer<typeof Demande>;

type Client = { nom: string | null; redirect_uris: string[] };

async function lireClient(clientId: string): Promise<Client | null> {
  const { rows } = await rawPool.query<Client>('SELECT nom, redirect_uris FROM oauth_clients WHERE client_id = $1', [clientId]);
  return rows[0] ?? null;
}

/** Le client existe et l'adresse de retour est inscrite pour lui ET en liste blanche : seule une telle adresse recoit une redirection. */
async function retourVerifie(clientId: string, redirectUri: string): Promise<Client | null> {
  const c = await lireClient(clientId);
  return c && c.redirect_uris.includes(redirectUri) && retourAutorise(redirectUri) ? c : null;
}

/** Le premier defaut d'une demande dont le client et l'adresse de retour sont deja verifies, ou null. */
function defautDemande(d: Demande): { error: string; description: string } | null {
  if (d.response_type !== 'code') return { error: 'unsupported_response_type', description: 'Seul response_type=code est accepte.' };
  if (d.code_challenge_method !== 'S256') return { error: 'invalid_request', description: 'PKCE S256 obligatoire.' };
  if (!DEFI_PKCE.test(d.code_challenge)) return { error: 'invalid_request', description: 'code_challenge invalide.' };
  if (sansBarreFinale(d.resource) !== RESSOURCE) return { error: 'invalid_target', description: 'Ressource inconnue.' };
  return null;
}

/** Adresse de retour vers le client (deja verifiee), avec `state` et `iss` (RFC 9207). */
function retourVers(redirectUri: string, state: string | undefined, champs: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(champs)) url.searchParams.set(k, v);
  if (state) url.searchParams.set('state', state);
  url.searchParams.set('iss', EMETTEUR);
  return url.toString();
}

/** Les parametres d'origine, reconstruits a partir des seuls champs connus. */
function parametresDemande(d: Demande): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of Object.keys(Demande.shape) as (keyof Demande)[]) {
    const v = d[k];
    if (typeof v === 'string') p.set(k, v);
  }
  return p;
}

function pageRefus(res: Response, message: string) {
  sansCache(res);
  return res.status(400).type('text/plain; charset=utf-8').send(`Connexion impossible : ${message}`);
}

router.get('/oauth/authorize', async (req, res) => {
  const d = Demande.safeParse(req.query);
  if (!d.success) return pageRefus(res, 'demande incomplète ou mal formée.');
  try {
    // Client ou adresse de retour douteux : JAMAIS de redirection.
    if (!(await retourVerifie(d.data.client_id, d.data.redirect_uri))) {
      return pageRefus(res, 'application inconnue ou adresse de retour non autorisée.');
    }
    const defaut = defautDemande(d.data);
    if (defaut) {
      sansCache(res);
      return res.redirect(302, retourVers(d.data.redirect_uri, d.data.state, { error: defaut.error, error_description: defaut.description }));
    }
    sansCache(res);
    // Chemin relatif : la page de consentement de l'appli React, meme origine.
    return res.redirect(302, `/autoriser?${parametresDemande(d.data)}`);
  } catch (e) {
    console.error('[oauth] authorize :', e);
    return res.status(500).type('text/plain; charset=utf-8').send('Erreur serveur.');
  }
});

// ── Consentement (jeton de session de l'appli) ───────────────────────────────

/**
 * Les clients (tenants) pour lesquels cette personne peut connecter Claude :
 * superadmin, tous ceux dont l'interrupteur n'est pas `eteint` (il en choisit
 * un) ; autres roles, le sien s'il est en mode `client`. Lu dans le contexte
 * RLS de la requete (`pool`), pose par `authMiddleware`.
 */
async function clientsAutorises(user: NonNullable<AuthRequest['user']>): Promise<{ id: number; nom: string }[]> {
  if (user.role === 'superadmin') {
    const { rows } = await pool.query<{ id: number; nom: string }>(
      `SELECT id, name AS nom FROM tenants WHERE connecteur_claude <> 'eteint' ORDER BY name, id`,
    );
    return rows;
  }
  if (user.tenantId === null) return [];
  const { rows } = await pool.query<{ id: number; nom: string }>(
    `SELECT id, name AS nom FROM tenants WHERE id = $1 AND connecteur_claude = 'client'`,
    [user.tenantId],
  );
  return rows;
}

router.get('/oauth/autoriser/contexte', authMiddleware, async (req: AuthRequest, res) => {
  sansCache(res);
  const clientId = texte.safeParse(req.query.client_id);
  if (!clientId.success) return res.status(400).json({ error: 'Application manquante.' });
  try {
    const client = await lireClient(clientId.data);
    if (!client) return res.status(400).json({ error: 'Application inconnue.' });
    return res.json({
      client: client.nom || 'Claude',
      utilisateur: req.user!.email,
      // Spec § 14 : l'option « Tous les clients » n'est proposee qu'au superadmin.
      tousClients: req.user!.role === 'superadmin',
      clients: await clientsAutorises(req.user!),
    });
  } catch (e) {
    console.error('[oauth] contexte :', e);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

/**
 * Choix « Tous les clients » (spec § 14) : la valeur texte exacte `tous`, jamais
 * `null` ni l'absence de valeur, pour qu'un oubli de la page ne puisse pas
 * valoir un acces a tous les clients. Reservee au superadmin.
 */
export const TOUS_CLIENTS = 'tous';

const Decision = Demande.extend({
  tenant_id: z
    .union([z.number().int().positive(), z.string().regex(/^\d{1,9}$/).transform(Number), z.literal(TOUS_CLIENTS)])
    .optional(),
  accepte: z.boolean(),
});

router.post('/oauth/autoriser/decision', lireJson('invalid_request'), authMiddleware, async (req: AuthRequest, res) => {
  sansCache(res);
  const d = Decision.safeParse(req.body);
  if (!d.success) return res.status(400).json({ error: 'Demande mal formée.' });
  const p = d.data;
  try {
    // ⚠️ Rien n'est cru de la page : la demande est revalidee entierement, la
    // personne vient du jeton de session, le client est pris dans SA liste.
    if (!(await retourVerifie(p.client_id, p.redirect_uri))) {
      return res.status(400).json({ error: 'Application inconnue ou adresse de retour non autorisée.' });
    }
    if (!p.accepte) {
      return res.json({ redirection: retourVers(p.redirect_uri, p.state, { error: 'access_denied' }) });
    }
    const defaut = defautDemande(p);
    if (defaut) return res.status(400).json({ error: defaut.description });

    let tenantId: number | null;
    if (p.tenant_id === TOUS_CLIENTS) {
      // ⚠️ Le role vient de la session (relu en base par authMiddleware), jamais de la page.
      if (req.user!.role !== 'superadmin') {
        return res.status(403).json({ error: 'L’option « Tous les clients » est réservée au superadmin.' });
      }
      tenantId = null;
    } else {
      const autorises = await clientsAutorises(req.user!);
      if (p.tenant_id === undefined || !autorises.some((c) => c.id === p.tenant_id)) {
        return res.status(403).json({ error: 'Ce client n’a pas ouvert le connecteur Claude à votre compte.' });
      }
      tenantId = p.tenant_id;
    }

    const code = await emettreCode({
      clientId: p.client_id,
      userId: req.user!.id,
      tenantId,
      redirectUri: p.redirect_uri,
      codeChallenge: p.code_challenge,
      resource: p.resource,
    });
    return res.json({ redirection: retourVers(p.redirect_uri, p.state, { code }) });
  } catch (e) {
    if (e instanceof ErreurOAuth) return res.status(400).json({ error: e.message });
    console.error('[oauth] decision :', e);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

// ── Jetons (RFC 6749 § 4.1.3, § 6) ───────────────────────────────────────────

// ⚠️ Une IP d'Anthropic porte les renouvellements de tous les clients : garde-fou
// contre le martelage, pas contre l'usage normal.
const limiteJeton = rateLimit({ windowMs: 60_000, max: 600, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => erreurOAuth(res, 429, 'slow_down', 'Trop de demandes.') });

const ParCode = z.object({
  grant_type: z.literal('authorization_code'),
  code: texte,
  client_id: texte,
  redirect_uri: texte,
  code_verifier: texte,
  resource: texte,
});
const ParRenouvellement = z.object({
  grant_type: z.literal('refresh_token'),
  refresh_token: texte,
  client_id: texte,
  resource: texte.optional(),
});

/** Client public : `client_id` dans le corps, ou dans un en-tete Basic si le client y tient. */
function clientIdDe(req: Request): string | undefined {
  if (typeof req.body?.client_id === 'string') return req.body.client_id;
  const a = req.headers.authorization;
  if (!a?.startsWith('Basic ')) return undefined;
  const brut = Buffer.from(a.slice(6), 'base64').toString('utf8');
  const i = brut.indexOf(':');
  try {
    return decodeURIComponent(i < 0 ? brut : brut.slice(0, i)) || undefined;
  } catch {
    return undefined; // en-tete mal forme : client_id absent, donc invalid_request
  }
}

function codeHttp(e: ErreurOAuth): string {
  return ['invalid_grant', 'invalid_request', 'invalid_client', 'invalid_target'].includes(e.code) ? e.code : 'invalid_request';
}

router.options('/oauth/token', corsOuvert, (_req, res) => res.sendStatus(204));
router.post('/oauth/token', corsOuvert, limiteJeton, lireFormulaire('invalid_request'), lireJson('invalid_request'), async (req, res) => {
  try {
    const corps = { ...(req.body ?? {}), client_id: clientIdDe(req) };
    if (corps.grant_type === 'authorization_code') {
      const p = ParCode.safeParse(corps);
      if (!p.success) return erreurOAuth(res, 400, 'invalid_request', 'Paramètres manquants ou invalides.');
      const jetons = await echangerCode({
        code: p.data.code,
        clientId: p.data.client_id,
        redirectUri: p.data.redirect_uri,
        codeVerifier: p.data.code_verifier,
        resource: p.data.resource,
      });
      sansCache(res);
      return res.json(jetons);
    }
    if (corps.grant_type === 'refresh_token') {
      const p = ParRenouvellement.safeParse(corps);
      if (!p.success) return erreurOAuth(res, 400, 'invalid_request', 'Paramètres manquants ou invalides.');
      if (p.data.resource !== undefined && sansBarreFinale(p.data.resource) !== RESSOURCE) {
        return erreurOAuth(res, 400, 'invalid_target', 'Ressource inconnue.');
      }
      const jetons = await renouveler({ refreshToken: p.data.refresh_token, clientId: p.data.client_id });
      sansCache(res);
      return res.json(jetons);
    }
    if (typeof corps.grant_type !== 'string' || !corps.grant_type) {
      return erreurOAuth(res, 400, 'invalid_request', 'grant_type manquant.');
    }
    return erreurOAuth(res, 400, 'unsupported_grant_type');
  } catch (e) {
    if (e instanceof ErreurOAuth) return erreurOAuth(res, 400, codeHttp(e), e.message);
    console.error('[oauth] token :', e);
    return erreurOAuth(res, 500, 'server_error');
  }
});

// ── Revocation (RFC 7009) ────────────────────────────────────────────────────

// Compteur a part : un martelage de la revocation ne doit pas bloquer les echanges de jetons.
const limiteRevocation = rateLimit({ windowMs: 60_000, max: 600, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => erreurOAuth(res, 429, 'slow_down', 'Trop de demandes.') });

router.options('/oauth/revoke', corsOuvert, (_req, res) => res.sendStatus(204));
router.post('/oauth/revoke', corsOuvert, limiteRevocation, lireFormulaire('invalid_request'), lireJson('invalid_request'), async (req, res) => {
  // RFC 7009 § 2.2 : 200 meme pour un jeton inconnu ou deja revoque.
  const jeton = req.body?.token;
  if (typeof jeton === 'string' && jeton) {
    try {
      await revoquer(jeton);
    } catch (e) {
      console.error('[oauth] revoke :', e);
    }
  }
  sansCache(res);
  return res.status(200).end();
});

export default router;
