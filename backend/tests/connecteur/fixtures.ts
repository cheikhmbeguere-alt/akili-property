// Jeu de donnees commun aux tests des outils du connecteur Claude : deux clients
// A et B (RLS reelle, base property_connecteur), leurs SCI, immeubles, lots,
// locataires, baux, encaissements, et de vrais jetons OAuth. Chaque test
// utilise sa propre MARQUE : tout ce qui la porte est supprime a la fin.
import { createHash, randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import { rawPool } from '../../src/config/database'
import { RESSOURCE } from '../../src/connecteur/oauth/config'
import { inscrireClient, emettreCode, echangerCode } from '../../src/connecteur/oauth/service'
import { resoudreAppelant, type Appelant } from '../../src/connecteur/mcp/contexte'

export const RETOUR = 'https://claude.ai/api/mcp/auth_callback'

/** Ecrit sous RLS forcee avec le contexte superadmin. */
export async function enSuperadmin<T>(f: (c: PoolClient) => Promise<T>): Promise<T> {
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

export async function nettoyer(marque: string) {
  await rawPool.query(`DELETE FROM oauth_jetons WHERE client_id IN (SELECT client_id FROM oauth_clients WHERE nom LIKE '${marque}%')`)
  await rawPool.query(`DELETE FROM oauth_codes WHERE client_id IN (SELECT client_id FROM oauth_clients WHERE nom LIKE '${marque}%')`)
  await rawPool.query(`DELETE FROM oauth_clients WHERE nom LIKE '${marque}%'`)
  await rawPool.query(`DELETE FROM mcp_confirmations WHERE user_id IN (SELECT id FROM users WHERE email LIKE '${marque}-%')`)
  await rawPool.query(`DELETE FROM audit_logs WHERE user_id IN (SELECT id FROM users WHERE email LIKE '${marque}-%')`)
  await rawPool.query(`DELETE FROM users WHERE email LIKE '${marque}-%'`)
  await enSuperadmin(async (c) => {
    await c.query(`DELETE FROM encaissements WHERE reference LIKE '${marque}-%'`)
    await c.query(`DELETE FROM quittances WHERE code LIKE '${marque}-%'`)
    await c.query(`DELETE FROM baux WHERE code LIKE '${marque}-%'`)
    await c.query(`DELETE FROM locataires WHERE code LIKE '${marque}-%'`)
    await c.query(`DELETE FROM immeubles WHERE code LIKE '${marque}-%'`) // lots et sci_immeuble en cascade
    await c.query(`DELETE FROM sci WHERE code LIKE '${marque}-%'`)
    await c.query(`DELETE FROM indice_values WHERE indice_id IN (SELECT id FROM indices WHERE name = 'Indice ${marque}')`)
    await c.query(`DELETE FROM indices WHERE name = 'Indice ${marque}'`)
    await c.query(`DELETE FROM tenants WHERE slug LIKE '${marque}-%'`)
  })
}

export async function creerTenant(marque: string, nom: string): Promise<number> {
  return enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO tenants (name, slug, connecteur_claude) VALUES ($1, $2, 'client') RETURNING id`,
      [`Client ${nom} ${marque}`, `${marque}-${nom}`],
    )
    return r.rows[0].id
  })
}

/** Une SCI et un immeuble relies ; retourne leurs identifiants. */
export async function creerSciImmeuble(marque: string, nom: string, tenantId: number) {
  return enSuperadmin(async (c) => {
    const s = await c.query<{ id: number }>(
      `INSERT INTO sci (code, name, tenant_id) VALUES ($1, $2, $3) RETURNING id`,
      [`${marque}-${nom}`, `SCI ${nom} ${marque}`, tenantId],
    )
    const i = await c.query<{ id: number }>(
      `INSERT INTO immeubles (code, name, address, tenant_id) VALUES ($1, $2, '1 rue du Test', $3) RETURNING id`,
      [`${marque}-${nom}`, `Immeuble ${nom} ${marque}`, tenantId],
    )
    await c.query(`INSERT INTO sci_immeuble (sci_id, immeuble_id) VALUES ($1, $2)`, [s.rows[0].id, i.rows[0].id])
    return { sci: s.rows[0].id, immeuble: i.rows[0].id }
  })
}

export async function creerLot(immeubleId: number, code: string, name: string, surface: number, type: string | null): Promise<number> {
  return enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO lots (immeuble_id, code, name, surface, type) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [immeubleId, code, name, surface, type],
    )
    return r.rows[0].id
  })
}

export async function creerLocataire(marque: string, nom: string, tenantId: number, email: string | null): Promise<number> {
  return enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO locataires (code, type, first_name, last_name, email, tenant_id)
       VALUES ($1, 'particulier', 'Jean', $2, $3, $4) RETURNING id`,
      [`${marque}-${nom}`, nom, email, tenantId],
    )
    return r.rows[0].id
  })
}

export async function creerCompte(marque: string, nom: string, role: string, tenantId: number | null): Promise<number> {
  const r = await rawPool.query<{ id: number }>(
    `INSERT INTO users (email, password_hash, first_name, last_name, role, tenant_id)
     VALUES ($1, 'x', 'Test', 'Outils', $2, $3) RETURNING id`,
    [`${marque}-${nom}@exemple.fr`, role, tenantId],
  )
  return r.rows[0].id
}

export async function inscrire(marque: string): Promise<string> {
  return (await inscrireClient(`${marque} Claude`, [RETOUR])).client_id
}

/** L'appelant reel d'un jeton d'acces emis par le service OAuth. */
/** `tenantId` null = connexion « Tous les clients » (superadmin, spec § 14). */
export async function appelantReel(clientId: string, userId: number, tenantId: number | null): Promise<Appelant> {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const code = await emettreCode({ clientId, userId, tenantId, redirectUri: RETOUR, codeChallenge: challenge, resource: RESSOURCE })
  const j = await echangerCode({ code, clientId, redirectUri: RETOUR, codeVerifier: verifier, resource: RESSOURCE })
  const a = await resoudreAppelant(j.access_token)
  if (!a) throw new Error('appelant non resolu')
  return a
}
