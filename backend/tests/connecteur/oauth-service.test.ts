// Service OAuth du connecteur Claude : codes, jetons, rotation, revocation.
// Base reelle (property_connecteur). Les tables oauth_* n'ont ni RLS ni cle
// etrangere : user_id et tenant_id fictifs suffisent. Nettoyage par client_id.
import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { rawPool } from '../../src/config/database'
import { RESSOURCE } from '../../src/connecteur/oauth/config'
import { empreinte } from '../../src/connecteur/oauth/crypto'
import {
  inscrireClient,
  emettreCode,
  echangerCode,
  renouveler,
  revoquer,
  verifierAcces,
  ErreurOAuth,
} from '../../src/connecteur/oauth/service'

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
const USER = 990001
const TENANT = 990002

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

async function nettoyer() {
  await rawPool.query("DELETE FROM oauth_jetons WHERE client_id LIKE 'test-%'")
  await rawPool.query("DELETE FROM oauth_codes WHERE client_id LIKE 'test-%'")
  await rawPool.query("DELETE FROM oauth_clients WHERE client_id LIKE 'test-%'")
}

let clientId: string

beforeEach(async () => {
  await nettoyer()
  clientId = `test-${randomBytes(6).toString('hex')}`
  await rawPool.query('INSERT INTO oauth_clients (client_id, nom, redirect_uris) VALUES ($1, $2, $3)', [
    clientId,
    'Claude (test)',
    [CLAUDE],
  ])
})

afterAll(async () => {
  await nettoyer()
  await rawPool.end()
})

async function codePour(challenge: string) {
  return emettreCode({ clientId, userId: USER, tenantId: TENANT, redirectUri: CLAUDE, codeChallenge: challenge, resource: RESSOURCE })
}

async function connexion() {
  const { verifier, challenge } = pkce()
  const code = await codePour(challenge)
  return echangerCode({ code, clientId, redirectUri: CLAUDE, codeVerifier: verifier, resource: RESSOURCE })
}

async function codeErreur(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    if (e instanceof ErreurOAuth) return e.code
    throw e
  }
  throw new Error('aucune erreur levee')
}

describe('service OAuth du connecteur', () => {
  it('inscription refusee hors liste blanche', async () => {
    expect(await codeErreur(inscrireClient('Faux', ['https://pirate.example/callback']))).toBe('invalid_redirect_uri')
    // Une seule adresse hors liste suffit a refuser.
    expect(await codeErreur(inscrireClient('Faux', [CLAUDE, 'https://claude.ai/api/mcp/auth_callback/']))).toBe('invalid_redirect_uri')
    expect(await codeErreur(inscrireClient('Vide', []))).toBe('invalid_redirect_uri')

    const { client_id } = await inscrireClient('Claude', [CLAUDE])
    try {
      expect(client_id).toMatch(/^[A-Za-z0-9_-]{20,}$/)
      const { rows } = await rawPool.query('SELECT nom, redirect_uris FROM oauth_clients WHERE client_id = $1', [client_id])
      expect(rows[0]).toEqual({ nom: 'Claude', redirect_uris: [CLAUDE] })
    } finally {
      await rawPool.query('DELETE FROM oauth_clients WHERE client_id = $1', [client_id])
    }
  })

  it('code echange une fois puis invalid_grant', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    const p = { code, clientId, redirectUri: CLAUDE, codeVerifier: verifier, resource: RESSOURCE }
    const j = await echangerCode(p)
    expect(j.token_type).toBe('Bearer')
    expect(j.expires_in).toBe(3600)
    expect(j.access_token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(j.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await verifierAcces(j.access_token)).toEqual({ userId: USER, tenantId: TENANT, clientId })
    expect(await codeErreur(echangerCode(p))).toBe('invalid_grant')
  })

  it('code expire apres 60 s', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    const { rows } = await rawPool.query(
      "SELECT round(extract(epoch FROM expire_le - now())) AS s FROM oauth_codes WHERE empreinte = $1",
      [empreinte(code)],
    )
    expect(Number(rows[0].s)).toBe(60)
    await rawPool.query("UPDATE oauth_codes SET expire_le = now() - interval '1 second' WHERE empreinte = $1", [empreinte(code)])
    expect(
      await codeErreur(echangerCode({ code, clientId, redirectUri: CLAUDE, codeVerifier: verifier, resource: RESSOURCE })),
    ).toBe('invalid_grant')
  })

  it('pkce faux : invalid_grant', async () => {
    const { challenge } = pkce()
    const code = await codePour(challenge)
    const autre = pkce().verifier
    expect(
      await codeErreur(echangerCode({ code, clientId, redirectUri: CLAUDE, codeVerifier: autre, resource: RESSOURCE })),
    ).toBe('invalid_grant')
  })

  it('resource different : invalid_grant', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    expect(
      await codeErreur(
        echangerCode({ code, clientId, redirectUri: CLAUDE, codeVerifier: verifier, resource: 'https://autre.example/api/mcp' }),
      ),
    ).toBe('invalid_grant')
  })

  it('redirect_uri different : invalid_grant', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    expect(
      await codeErreur(
        echangerCode({ code, clientId, redirectUri: 'https://claude.ai/autre', codeVerifier: verifier, resource: RESSOURCE }),
      ),
    ).toBe('invalid_grant')
  })

  it('code d un autre client : invalid_grant', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    expect(
      await codeErreur(
        echangerCode({ code, clientId: 'test-autre', redirectUri: CLAUDE, codeVerifier: verifier, resource: RESSOURCE }),
      ),
    ).toBe('invalid_grant')
  })

  it('emission refusee pour une adresse de retour non inscrite au client', async () => {
    const { challenge } = pkce()
    expect(
      await codeErreur(
        emettreCode({ clientId, userId: USER, tenantId: TENANT, redirectUri: 'https://pirate.example/cb', codeChallenge: challenge, resource: RESSOURCE }),
      ),
    ).toBe('invalid_redirect_uri')
    expect(
      await codeErreur(
        emettreCode({ clientId: 'test-inconnu', userId: USER, tenantId: TENANT, redirectUri: CLAUDE, codeChallenge: challenge, resource: RESSOURCE }),
      ),
    ).toBe('invalid_client')
  })

  it('renouvellement tourne : ancien refresh refuse ensuite', async () => {
    const j1 = await connexion()
    const j2 = await renouveler({ refreshToken: j1.refresh_token, clientId })
    expect(j2.refresh_token).not.toBe(j1.refresh_token)
    expect(j2.access_token).not.toBe(j1.access_token)
    expect(await verifierAcces(j2.access_token)).toEqual({ userId: USER, tenantId: TENANT, clientId })
    expect(await codeErreur(renouveler({ refreshToken: j1.refresh_token, clientId }))).toBe('invalid_grant')
    // Un refresh d'un autre client est refuse.
    const j3 = await connexion()
    expect(await codeErreur(renouveler({ refreshToken: j3.refresh_token, clientId: 'test-autre' }))).toBe('invalid_grant')
    // Un jeton d'acces ne sert pas de refresh.
    expect(await codeErreur(renouveler({ refreshToken: j3.access_token, clientId }))).toBe('invalid_grant')
  })

  it('reutilisation d un refresh deja tourne revoque la famille', async () => {
    const j1 = await connexion()
    const j2 = await renouveler({ refreshToken: j1.refresh_token, clientId })
    expect(await verifierAcces(j2.access_token)).not.toBeNull()
    expect(await codeErreur(renouveler({ refreshToken: j1.refresh_token, clientId }))).toBe('invalid_grant')
    expect(await verifierAcces(j2.access_token)).toBeNull()
    expect(await codeErreur(renouveler({ refreshToken: j2.refresh_token, clientId }))).toBe('invalid_grant')
  })

  it('revoquer coupe access et refresh de la famille', async () => {
    const j1 = await connexion()
    const j2 = await renouveler({ refreshToken: j1.refresh_token, clientId })
    const autre = await connexion()
    await revoquer(j2.refresh_token)
    expect(await verifierAcces(j1.access_token)).toBeNull()
    expect(await verifierAcces(j2.access_token)).toBeNull()
    expect(await codeErreur(renouveler({ refreshToken: j2.refresh_token, clientId }))).toBe('invalid_grant')
    // Une autre connexion de la meme personne n'est pas touchee.
    expect(await verifierAcces(autre.access_token)).not.toBeNull()
    // Revoquer par le jeton d'acces coupe aussi ; un jeton inconnu ne leve pas.
    await revoquer(autre.access_token)
    expect(await codeErreur(renouveler({ refreshToken: autre.refresh_token, clientId }))).toBe('invalid_grant')
    await expect(revoquer('inconnu')).resolves.toBeUndefined()
  })

  it('acces expire : null', async () => {
    const j = await connexion()
    await rawPool.query("UPDATE oauth_jetons SET expire_le = now() - interval '1 second' WHERE empreinte = $1", [
      empreinte(j.access_token),
    ])
    expect(await verifierAcces(j.access_token)).toBeNull()
    expect(await verifierAcces('inconnu')).toBeNull()
    // Le refresh ne passe pas pour un acces.
    expect(await verifierAcces(j.refresh_token)).toBeNull()
  })

  it('seule l empreinte est stockee', async () => {
    const { verifier, challenge } = pkce()
    const code = await codePour(challenge)
    const brutCode = await rawPool.query('SELECT count(*)::int AS n FROM oauth_codes WHERE empreinte = $1', [code])
    expect(brutCode.rows[0].n).toBe(0)
    const j = await echangerCode({ code, clientId, redirectUri: CLAUDE, codeVerifier: verifier, resource: RESSOURCE })
    for (const brut of [j.access_token, j.refresh_token]) {
      const { rows } = await rawPool.query('SELECT count(*)::int AS n FROM oauth_jetons WHERE empreinte = $1', [brut])
      expect(rows[0].n).toBe(0)
      const h = await rawPool.query('SELECT count(*)::int AS n FROM oauth_jetons WHERE empreinte = $1', [empreinte(brut)])
      expect(h.rows[0].n).toBe(1)
    }
  })
})
