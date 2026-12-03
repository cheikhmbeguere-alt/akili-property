// Connecteur Claude : routes OAuth (metadonnees, inscription, autorisation,
// consentement, jetons), montees comme dans src/index.ts (avant le CORS),
// appelees en HTTP reel. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import jwt from 'jsonwebtoken'
import connecteurOAuthRoutes from '../../src/connecteur/oauth/routes'
import { EMETTEUR, RESSOURCE } from '../../src/connecteur/oauth/config'
import { rawPool } from '../../src/config/database'

const RETOUR = 'https://claude.ai/api/mcp/auth_callback'
const MARQUE = 'test-oauth-routes'
let serveur: Server
let base = ''

// Tenants et comptes de test, crees pour ce fichier et supprimes a la fin.
const t = { cabinet: 0, client: 0, eteint: 0 }
const u = { editeurCabinet: 0, editeurClient: 0, adminClient: 0, superadmin: 0 }

/** Ecrit dans `tenants` (RLS forcee) avec le contexte superadmin. */
async function enSuperadmin<T>(f: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const c = await rawPool.connect()
  try {
    await c.query('BEGIN')
    await c.query(`SELECT set_config('app.user_id', '0', true), set_config('app.user_role', 'superadmin', true)`)
    const r = await f(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

async function nettoyer() {
  await rawPool.query(`DELETE FROM oauth_jetons WHERE client_id IN (SELECT client_id FROM oauth_clients WHERE nom LIKE '${MARQUE}%')`)
  await rawPool.query(`DELETE FROM oauth_codes WHERE client_id IN (SELECT client_id FROM oauth_clients WHERE nom LIKE '${MARQUE}%')`)
  await rawPool.query(`DELETE FROM oauth_clients WHERE nom LIKE '${MARQUE}%'`)
  await rawPool.query(`DELETE FROM users WHERE email LIKE '${MARQUE}-%'`)
  await enSuperadmin((c) => c.query(`DELETE FROM tenants WHERE slug LIKE '${MARQUE}-%'`))
}

async function creerTenant(mode: string): Promise<number> {
  return enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO tenants (name, slug, connecteur_claude) VALUES ($1, $2, $3) RETURNING id`,
      [`Client ${mode} ${MARQUE}`, `${MARQUE}-${mode}`, mode],
    )
    return r.rows[0].id
  })
}

async function creerCompte(nom: string, role: string, tenantId: number | null): Promise<number> {
  const r = await rawPool.query<{ id: number }>(
    `INSERT INTO users (email, password_hash, first_name, last_name, role, tenant_id)
     VALUES ($1, 'x', 'Test', 'OAuth', $2, $3) RETURNING id`,
    [`${MARQUE}-${nom}@exemple.fr`, role, tenantId],
  )
  return r.rows[0].id
}

const jetonAppli = (userId: number) => jwt.sign({ userId }, process.env.JWT_SECRET!, { expiresIn: '1h' })

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

async function inscrire(): Promise<string> {
  const r = await fetch(`${base}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: `${MARQUE} Claude`, redirect_uris: [RETOUR], token_endpoint_auth_method: 'none' }),
  })
  expect(r.status).toBe(201)
  return (await r.json()).client_id
}

function parametres(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  return {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: RETOUR,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: RESSOURCE,
    state: 'etat-123',
    ...extra,
  }
}

const decider = (userId: number, corps: Record<string, unknown>) =>
  fetch(`${base}/oauth/autoriser/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jetonAppli(userId)}` },
    body: JSON.stringify(corps),
  })

const jeton = (corps: Record<string, string>, entetes: Record<string, string> = {}) =>
  fetch(`${base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...entetes },
    body: new URLSearchParams(corps).toString(),
  })

beforeAll(async () => {
  const app = express()
  app.use(helmet())
  app.use(connecteurOAuthRoutes)
  // Le CORS de src/index.ts, monte APRES : une origine inconnue y fait une 500.
  app.use(cors({
    origin: (origin, cb) => (!origin || origin === 'https://akiliproperty.fr' ? cb(null, true) : cb(new Error(`CORS: origin ${origin} not allowed`))),
    credentials: true,
  }))
  app.use(express.json())
  await new Promise<void>((ok) => {
    serveur = app.listen(0, '127.0.0.1', () => ok())
  })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`

  await nettoyer()
  t.cabinet = await creerTenant('cabinet')
  t.client = await creerTenant('client')
  t.eteint = await creerTenant('eteint')
  u.editeurCabinet = await creerCompte('editeur-cabinet', 'editor', t.cabinet)
  u.editeurClient = await creerCompte('editeur-client', 'editor', t.client)
  u.adminClient = await creerCompte('admin-client', 'admin', t.client)
  u.superadmin = await creerCompte('superadmin', 'superadmin', null)
})

afterAll(async () => {
  await nettoyer()
  await new Promise((ok) => serveur.close(ok))
})

describe('routes OAuth du connecteur Claude', () => {
  it('metadonnees annoncent S256 et iss', async () => {
    const r = await fetch(`${base}/.well-known/oauth-authorization-server`)
    expect(r.status).toBe(200)
    const m = await r.json()
    expect(m.issuer).toBe(EMETTEUR)
    expect(m.authorization_endpoint).toBe(`${EMETTEUR}/oauth/authorize`)
    expect(m.token_endpoint).toBe(`${EMETTEUR}/oauth/token`)
    expect(m.registration_endpoint).toBe(`${EMETTEUR}/oauth/register`)
    expect(m.revocation_endpoint).toBe(`${EMETTEUR}/oauth/revoke`)
    expect(m.code_challenge_methods_supported).toEqual(['S256'])
    expect(m.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])
    expect(m.response_types_supported).toEqual(['code'])
    expect(m.token_endpoint_auth_methods_supported).toEqual(['none'])
    expect(m.authorization_response_iss_parameter_supported).toBe(true)

    for (const chemin of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp']) {
      const p = await fetch(base + chemin)
      expect(p.status).toBe(200)
      const pr = await p.json()
      expect(pr.resource).toBe(RESSOURCE)
      expect(pr.authorization_servers).toEqual([EMETTEUR])
    }
  })

  it('inscription : adresse de retour hors liste ou corps illisible refuses en 400', async () => {
    const hors = await fetch(`${base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: `${MARQUE} pirate`, redirect_uris: ['https://pirate.exemple/cb'] }),
    })
    expect(hors.status).toBe(400)
    expect((await hors.json()).error).toBe('invalid_redirect_uri')

    const illisible = await fetch(`${base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{pas du json',
    })
    expect(illisible.status).toBe(400)
    expect((await illisible.json()).error).toBe('invalid_client_metadata')

    const sansListe = await fetch(`${base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: `${MARQUE} x`, redirect_uris: 'https://claude.ai/api/mcp/auth_callback' }),
    })
    expect(sansListe.status).toBe(400)
    expect((await sansListe.json()).error).toBe('invalid_client_metadata')
  })

  it('inscription : claude.ai et claude.com acceptes, ensemble ou seuls', async () => {
    const COM = 'https://claude.com/api/mcp/auth_callback'
    for (const uris of [[RETOUR, COM], [COM], [RETOUR]]) {
      const r = await fetch(`${base}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_name: `${MARQUE} Claude`, redirect_uris: uris, token_endpoint_auth_method: 'none' }),
      })
      expect(r.status).toBe(201)
      expect((await r.json()).redirect_uris).toEqual(uris)
    }
  })

  it('authorize avec redirect_uri hors liste : 400 sans redirection', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const qs = new URLSearchParams(parametres(clientId, challenge, { redirect_uri: 'https://pirate.exemple/cb' }))
    const r = await fetch(`${base}/oauth/authorize?${qs}`, { redirect: 'manual' })
    expect(r.status).toBe(400)
    expect(r.headers.get('location')).toBeNull()

    // Client inconnu : meme refus, sans redirection, meme vers une adresse de la liste.
    const inconnu = new URLSearchParams(parametres('client-inexistant', challenge))
    const r2 = await fetch(`${base}/oauth/authorize?${inconnu}`, { redirect: 'manual' })
    expect(r2.status).toBe(400)
    expect(r2.headers.get('location')).toBeNull()
  })

  it('authorize valide : renvoi vers la page /autoriser avec les memes parametres ; methode plain refusee', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const p = parametres(clientId, challenge)
    const r = await fetch(`${base}/oauth/authorize?${new URLSearchParams(p)}`, { redirect: 'manual' })
    expect(r.status).toBe(302)
    const loc = new URL(r.headers.get('location')!, 'https://akiliproperty.fr')
    expect(loc.pathname).toBe('/autoriser')
    expect(Object.fromEntries(loc.searchParams)).toEqual(p)

    // Methode PKCE autre que S256 : refus renvoye a l'adresse VERIFIEE, jamais la page de consentement.
    const plain = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ ...p, code_challenge_method: 'plain' })}`, { redirect: 'manual' })
    expect(plain.status).toBe(302)
    const lp = new URL(plain.headers.get('location')!)
    expect(lp.origin + lp.pathname).toBe(RETOUR)
    expect(lp.searchParams.get('error')).toBe('invalid_request')
    expect(lp.searchParams.get('state')).toBe('etat-123')
    expect(lp.searchParams.get('iss')).toBe(EMETTEUR)

    // Ressource etrangere : invalid_target.
    const autre = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ ...p, resource: 'https://ailleurs.exemple/mcp' })}`, { redirect: 'manual' })
    expect(new URL(autre.headers.get('location')!).searchParams.get('error')).toBe('invalid_target')
  })

  it('contexte : la liste des clients depend du role et de l interrupteur', async () => {
    const clientId = await inscrire()
    const lire = async (userId: number) => {
      const r = await fetch(`${base}/oauth/autoriser/contexte?client_id=${encodeURIComponent(clientId)}`, {
        headers: { Authorization: `Bearer ${jetonAppli(userId)}` },
      })
      expect(r.status).toBe(200)
      return r.json()
    }
    const sa = await lire(u.superadmin)
    expect(sa.client).toBe(`${MARQUE} Claude`)
    expect(sa.utilisateur).toBe(`${MARQUE}-superadmin@exemple.fr`)
    const ids = sa.clients.map((c: { id: number }) => c.id)
    expect(ids).toContain(t.cabinet)
    expect(ids).toContain(t.client)
    expect(ids).not.toContain(t.eteint)

    expect((await lire(u.editeurClient)).clients).toEqual([{ id: t.client, nom: `Client client ${MARQUE}` }])
    expect((await lire(u.editeurCabinet)).clients).toEqual([])

    const sans = await fetch(`${base}/oauth/autoriser/contexte?client_id=${clientId}`)
    expect(sans.status).toBe(401)
  })

  it('decision par un editeur dont le tenant est en mode cabinet : refus', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const r = await decider(u.editeurCabinet, { ...parametres(clientId, challenge), tenant_id: t.cabinet, accepte: true })
    expect(r.status).toBe(403)
    expect((await r.json()).redirection).toBeUndefined()
    const { rows } = await rawPool.query('SELECT 1 FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toHaveLength(0)
  })

  it('decision par un superadmin pour un tenant eteint : refus', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const r = await decider(u.superadmin, { ...parametres(clientId, challenge), tenant_id: t.eteint, accepte: true })
    expect(r.status).toBe(403)
    expect((await r.json()).redirection).toBeUndefined()

    // Un editeur ne peut pas viser un autre client que le sien, meme allume.
    const r2 = await decider(u.editeurClient, { ...parametres(clientId, challenge), tenant_id: t.cabinet, accepte: true })
    expect(r2.status).toBe(403)
  })

  it('decision acceptee : redirection avec code, state et iss', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const r = await decider(u.superadmin, { ...parametres(clientId, challenge), tenant_id: t.cabinet, accepte: true })
    expect(r.status).toBe(200)
    const url = new URL((await r.json()).redirection)
    expect(url.origin + url.pathname).toBe(RETOUR)
    expect(url.searchParams.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(url.searchParams.get('state')).toBe('etat-123')
    expect(url.searchParams.get('iss')).toBe(EMETTEUR)
    const { rows } = await rawPool.query('SELECT user_id, tenant_id FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toEqual([{ user_id: u.superadmin, tenant_id: t.cabinet }])
  })

  it('decision refusee : access_denied, aucun code ; parametres invalides : 400', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const r = await decider(u.editeurClient, { ...parametres(clientId, challenge), tenant_id: t.client, accepte: false })
    expect(r.status).toBe(200)
    const url = new URL((await r.json()).redirection)
    expect(url.searchParams.get('error')).toBe('access_denied')
    expect(url.searchParams.get('state')).toBe('etat-123')
    expect(url.searchParams.get('code')).toBeNull()

    const pirate = await decider(u.editeurClient, {
      ...parametres(clientId, challenge, { redirect_uri: 'https://pirate.exemple/cb' }),
      tenant_id: t.client,
      accepte: false,
    })
    expect(pirate.status).toBe(400)
    expect((await pirate.json()).redirection).toBeUndefined()

    const plain = await decider(u.editeurClient, {
      ...parametres(clientId, challenge, { code_challenge_method: 'plain' }),
      tenant_id: t.client,
      accepte: true,
    })
    expect(plain.status).toBe(400)

    const typeFaux = await decider(u.editeurClient, { ...parametres(clientId, challenge), tenant_id: t.client, accepte: 'oui' })
    expect(typeFaux.status).toBe(400)

    const { rows } = await rawPool.query('SELECT 1 FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toHaveLength(0)
  })

  it('parcours complet register > authorize > decision > token > refresh', async () => {
    const clientId = await inscrire()
    const { verifier, challenge } = pkce()
    const p = parametres(clientId, challenge)

    const a = await fetch(`${base}/oauth/authorize?${new URLSearchParams(p)}`, { redirect: 'manual' })
    expect(a.status).toBe(302)
    const page = new URL(a.headers.get('location')!, 'https://akiliproperty.fr')
    const recu = Object.fromEntries(page.searchParams)

    const d = await decider(u.editeurClient, { ...recu, tenant_id: t.client, accepte: true })
    expect(d.status).toBe(200)
    const code = new URL((await d.json()).redirection).searchParams.get('code')!

    // PKCE faux : invalid_grant (et le code est consomme).
    const faux = await jeton({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: RETOUR, code_verifier: pkce().verifier, resource: RESSOURCE })
    expect(faux.status).toBe(400)
    expect((await faux.json()).error).toBe('invalid_grant')

    const d2 = await decider(u.editeurClient, { ...recu, tenant_id: t.client, accepte: true })
    const code2 = new URL((await d2.json()).redirection).searchParams.get('code')!
    const ok = await jeton({ grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: RETOUR, code_verifier: verifier, resource: RESSOURCE })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const j = await ok.json()
    expect(j.token_type).toBe('Bearer')
    expect(j.expires_in).toBe(3600)
    expect(j.access_token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const rj = await jeton({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: clientId })
    expect(rj.status).toBe(200)
    const j2 = await rj.json()
    expect(j2.refresh_token).not.toBe(j.refresh_token)

    // Reutilisation du jeton deja tourne : refus, et toute la famille est coupee.
    const encore = await jeton({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: clientId })
    expect(encore.status).toBe(400)
    expect((await encore.json()).error).toBe('invalid_grant')
    const apres = await jeton({ grant_type: 'refresh_token', refresh_token: j2.refresh_token, client_id: clientId })
    expect(apres.status).toBe(400)

    // Revocation : 200 toujours, meme pour un jeton inconnu.
    const rv = await fetch(`${base}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: 'inconnu' }).toString(),
    })
    expect(rv.status).toBe(200)
  })

  it('token : parametres manquants ou de mauvais type, grant inconnu, ressource etrangere', async () => {
    const r = await jeton({ grant_type: 'authorization_code', client_id: 'x' })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe('invalid_request')

    const g = await jeton({ grant_type: 'password', username: 'a', password: 'b' })
    expect(g.status).toBe(400)
    expect((await g.json()).error).toBe('unsupported_grant_type')

    const json = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', code: 12, client_id: 'x', redirect_uri: RETOUR, code_verifier: ['a'], resource: RESSOURCE }),
    })
    expect(json.status).toBe(400)
    expect((await json.json()).error).toBe('invalid_request')

    const ressource = await jeton({ grant_type: 'refresh_token', refresh_token: 'x', client_id: 'x', resource: 'https://ailleurs.exemple/mcp' })
    expect(ressource.status).toBe(400)
    expect((await ressource.json()).error).toBe('invalid_target')
  })

  it('parcours complet avec la ressource suivie d une barre finale : accepte', async () => {
    const clientId = await inscrire()
    const { verifier, challenge } = pkce()
    const recu = parametres(clientId, challenge, { resource: `${RESSOURCE}/` })
    const a = await fetch(`${base}/oauth/authorize?${new URLSearchParams(recu)}`, { redirect: 'manual' })
    expect(new URL(a.headers.get('location')!, 'https://akiliproperty.fr').pathname).toBe('/autoriser')
    const d = await decider(u.editeurClient, { ...recu, tenant_id: t.client, accepte: true })
    expect(d.status).toBe(200)
    const code = new URL((await d.json()).redirection).searchParams.get('code')!
    const ok = await jeton({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: RETOUR, code_verifier: verifier, resource: `${RESSOURCE}/` })
    expect(ok.status).toBe(200)
    expect((await ok.json()).token_type).toBe('Bearer')
  })

  it('token : en-tete Basic mal forme : 400 invalid_request, pas de 500', async () => {
    const r = await jeton(
      { grant_type: 'refresh_token', refresh_token: 'x' },
      { Authorization: `Basic ${Buffer.from('%E0%A4%A:secret').toString('base64')}` },
    )
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe('invalid_request')
  })

  it('authorize : la redirection d erreur n est pas mise en cache', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const r = await fetch(`${base}/oauth/authorize?${new URLSearchParams(parametres(clientId, challenge, { code_challenge_method: 'plain' }))}`, { redirect: 'manual' })
    expect(r.status).toBe(302)
    expect(r.headers.get('cache-control')).toBe('no-store')
  })

  it('requete avec Origin inconnue sur /oauth/token : pas de 500 CORS', async () => {
    const r = await jeton({ grant_type: 'refresh_token', refresh_token: 'inconnu', client_id: 'x' }, { Origin: 'https://inconnue.exemple' })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe('invalid_grant')

    const pre = await fetch(`${base}/oauth/token`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://inconnue.exemple', 'Access-Control-Request-Method': 'POST' },
    })
    expect(pre.status).toBe(204)

    const meta = await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: { Origin: 'https://inconnue.exemple' } })
    expect(meta.status).toBe(200)
  })
})

describe('option Tous les clients (spec § 14)', () => {
  const lireContexte = async (userId: number, clientId: string) => {
    const r = await fetch(`${base}/oauth/autoriser/contexte?client_id=${encodeURIComponent(clientId)}`, {
      headers: { Authorization: `Bearer ${jetonAppli(userId)}` },
    })
    expect(r.status).toBe(200)
    return r.json()
  }

  it('contexte : tousClients vrai pour le superadmin seulement', async () => {
    const clientId = await inscrire()
    expect((await lireContexte(u.superadmin, clientId)).tousClients).toBe(true)
    expect((await lireContexte(u.editeurClient, clientId)).tousClients).toBe(false)
    expect((await lireContexte(u.adminClient, clientId)).tousClients).toBe(false)
  })

  it('decision « tous » par le superadmin : code emis avec tenant_id NULL, echange en jetons NULL', async () => {
    const clientId = await inscrire()
    const { verifier, challenge } = pkce()
    const r = await decider(u.superadmin, { ...parametres(clientId, challenge), tenant_id: 'tous', accepte: true })
    expect(r.status).toBe(200)
    const code = new URL((await r.json()).redirection).searchParams.get('code')!
    const { rows } = await rawPool.query('SELECT user_id, tenant_id FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toEqual([{ user_id: u.superadmin, tenant_id: null }])

    const ok = await jeton({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: RETOUR, code_verifier: verifier, resource: RESSOURCE })
    expect(ok.status).toBe(200)
    const j = await ok.json()
    const jetons = await rawPool.query('SELECT DISTINCT tenant_id FROM oauth_jetons WHERE client_id = $1', [clientId])
    expect(jetons.rows).toEqual([{ tenant_id: null }])
    // Le renouvellement garde le tenant NULL.
    const rj = await jeton({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: clientId })
    expect(rj.status).toBe(200)
    const apres = await rawPool.query('SELECT DISTINCT tenant_id FROM oauth_jetons WHERE client_id = $1', [clientId])
    expect(apres.rows).toEqual([{ tenant_id: null }])
  })

  it('decision « tous » par un editeur ou un admin : 403, aucun code', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    for (const userId of [u.editeurClient, u.adminClient, u.editeurCabinet]) {
      const r = await decider(userId, { ...parametres(clientId, challenge), tenant_id: 'tous', accepte: true })
      expect(r.status).toBe(403)
      expect((await r.json()).redirection).toBeUndefined()
    }
    const { rows } = await rawPool.query('SELECT 1 FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toHaveLength(0)
  })

  it('decision avec tenant_id null, absent ou une autre valeur : jamais « tous »', async () => {
    const clientId = await inscrire()
    const { challenge } = pkce()
    const nul = await decider(u.superadmin, { ...parametres(clientId, challenge), tenant_id: null, accepte: true })
    expect(nul.status).toBe(400)
    const absent = await decider(u.superadmin, { ...parametres(clientId, challenge), accepte: true })
    expect(absent.status).toBe(403)
    const autre = await decider(u.superadmin, { ...parametres(clientId, challenge), tenant_id: 'TOUS', accepte: true })
    expect(autre.status).toBe(400)
    const { rows } = await rawPool.query('SELECT 1 FROM oauth_codes WHERE client_id = $1', [clientId])
    expect(rows).toHaveLength(0)
  })
})
