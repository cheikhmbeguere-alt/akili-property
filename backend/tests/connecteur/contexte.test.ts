// Connecteur Claude : contexte d'execution d'un appel (jeton -> appelant,
// transaction RLS, adaptateur de controleur). Base reelle (property_connecteur),
// RLS active (prop_admin non superuser). Deux clients de test A et B, chacun
// avec ses SCI, immeubles et lots, crees ici et supprimes a la fin.
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5, § 6, § 8.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import pool, { rawPool } from '../../src/config/database'
import { RESSOURCE } from '../../src/connecteur/oauth/config'
import { inscrireClient, emettreCode, echangerCode } from '../../src/connecteur/oauth/service'
import { resoudreAppelant, executer, appelerControleur, type Appelant } from '../../src/connecteur/mcp/contexte'
import { getLotById } from '../../src/controllers/lots.controller'
import express from 'express'
import type { AddressInfo } from 'node:net'
import mcpRoute from '../../src/connecteur/mcp/route'

const RETOUR = 'https://claude.ai/api/mcp/auth_callback'
const MARQUE = 'test-contexte'

const t = { A: 0, B: 0 }
const sci = { A1: 0, A2: 0, B1: 0 }
const lot = { A1: 0, A2: 0, B1: 0 }
const u = { editeurA: 0, adminA: 0, superadmin: 0 }
let clientId = ''

/** Ecrit sous RLS forcee avec le contexte superadmin. */
async function enSuperadmin<T>(f: (c: PoolClient) => Promise<T>): Promise<T> {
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
  await enSuperadmin(async (c) => {
    // Les lots et sci_immeuble partent en cascade avec l'immeuble.
    await c.query(`DELETE FROM immeubles WHERE code LIKE '${MARQUE}-%'`)
    await c.query(`DELETE FROM sci WHERE code LIKE '${MARQUE}-%'`)
    await c.query(`DELETE FROM tenants WHERE slug LIKE '${MARQUE}-%'`)
  })
}

/** Un client (tenant), une SCI, un immeuble et un lot par appel de `creerSci`. */
async function creerTenant(nom: string): Promise<number> {
  return enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO tenants (name, slug, connecteur_claude) VALUES ($1, $2, 'client') RETURNING id`,
      [`Client ${nom} ${MARQUE}`, `${MARQUE}-${nom}`],
    )
    return r.rows[0].id
  })
}

async function creerSci(nom: string, tenantId: number): Promise<{ sci: number; lot: number }> {
  return enSuperadmin(async (c) => {
    const s = await c.query<{ id: number }>(
      `INSERT INTO sci (code, name, tenant_id) VALUES ($1, $2, $3) RETURNING id`,
      [`${MARQUE}-${nom}`, `SCI ${nom}`, tenantId],
    )
    const i = await c.query<{ id: number }>(
      `INSERT INTO immeubles (code, name, address, tenant_id) VALUES ($1, $2, '1 rue du Test', $3) RETURNING id`,
      [`${MARQUE}-${nom}`, `Immeuble ${nom}`, tenantId],
    )
    await c.query(`INSERT INTO sci_immeuble (sci_id, immeuble_id) VALUES ($1, $2)`, [s.rows[0].id, i.rows[0].id])
    const l = await c.query<{ id: number }>(
      `INSERT INTO lots (immeuble_id, code, name, surface) VALUES ($1, 'L1', $2, 50) RETURNING id`,
      [i.rows[0].id, `Lot ${nom}`],
    )
    return { sci: s.rows[0].id, lot: l.rows[0].id }
  })
}

async function creerCompte(nom: string, role: string, tenantId: number | null): Promise<number> {
  const r = await rawPool.query<{ id: number }>(
    `INSERT INTO users (email, password_hash, first_name, last_name, role, tenant_id)
     VALUES ($1, 'x', 'Test', 'Contexte', $2, $3) RETURNING id`,
    [`${MARQUE}-${nom}@exemple.fr`, role, tenantId],
  )
  return r.rows[0].id
}

async function modeClient(tenantId: number, mode: string) {
  await enSuperadmin((c) => c.query(`UPDATE tenants SET connecteur_claude = $1 WHERE id = $2`, [mode, tenantId]))
}

/** Jeton d'acces reel, emis par le service OAuth, lie a ce client (tenant). */
async function jeton(userId: number, tenantId: number | null): Promise<string> {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const code = await emettreCode({ clientId, userId, tenantId, redirectUri: RETOUR, codeChallenge: challenge, resource: RESSOURCE })
  const j = await echangerCode({ code, clientId, redirectUri: RETOUR, codeVerifier: verifier, resource: RESSOURCE })
  return j.access_token
}

async function appelant(userId: number, tenantId: number | null): Promise<Appelant> {
  const a = await resoudreAppelant(await jeton(userId, tenantId))
  expect(a).not.toBeNull()
  return a!
}

const lireLot = (a: Appelant, id: number) =>
  executer(a, () => appelerControleur(a, getLotById as any, { params: { id: String(id) } }))

const connexionsPrises = () => rawPool.totalCount - rawPool.idleCount

beforeAll(async () => {
  await nettoyer()
  t.A = await creerTenant('A')
  t.B = await creerTenant('B')
  const a1 = await creerSci('A1', t.A)
  const a2 = await creerSci('A2', t.A)
  const b1 = await creerSci('B1', t.B)
  sci.A1 = a1.sci; sci.A2 = a2.sci; sci.B1 = b1.sci
  lot.A1 = a1.lot; lot.A2 = a2.lot; lot.B1 = b1.lot
  u.editeurA = await creerCompte('editeur-a', 'editor', t.A)
  u.adminA = await creerCompte('admin-a', 'admin', t.A)
  u.superadmin = await creerCompte('superadmin', 'superadmin', null)
  await rawPool.query(`INSERT INTO user_sci_permissions (user_id, sci_id) VALUES ($1, $2)`, [u.editeurA, sci.A1])
  clientId = (await inscrireClient(`${MARQUE} Claude`, [RETOUR])).client_id
})

afterAll(async () => {
  await nettoyer()
  await rawPool.end()
})

describe.sequential('resoudreAppelant', () => {
  it('jeton inconnu : null', async () => {
    expect(await resoudreAppelant('nimporte-quoi')).toBeNull()
    expect(await resoudreAppelant('')).toBeNull()
  })

  it('editeur : son role et son client', async () => {
    const a = await appelant(u.editeurA, t.A)
    expect(a).toEqual({
      userId: u.editeurA,
      email: `${MARQUE}-editeur-a@exemple.fr`,
      role: 'editor',
      tenantId: t.A,
      superadminReel: false,
    })
  })

  it('superadmin : ramene au role admin du client choisi', async () => {
    const a = await appelant(u.superadmin, t.A)
    expect(a).toMatchObject({ userId: u.superadmin, role: 'admin', tenantId: t.A, superadminReel: true })
  })

  it('compte d un autre client que celui du jeton : null', async () => {
    expect(await resoudreAppelant(await jeton(u.editeurA, t.B))).toBeNull()
  })

  it('tenant en mode cabinet : editeur refuse, superadmin accepte', async () => {
    const jE = await jeton(u.editeurA, t.A)
    const jS = await jeton(u.superadmin, t.A)
    await modeClient(t.A, 'cabinet')
    try {
      expect(await resoudreAppelant(jE)).toBeNull()
      expect(await resoudreAppelant(jS)).toMatchObject({ role: 'admin', tenantId: t.A, superadminReel: true })
    } finally {
      await modeClient(t.A, 'client')
    }
  })

  it('interrupteur eteint apres emission : null', async () => {
    const jE = await jeton(u.editeurA, t.A)
    const jS = await jeton(u.superadmin, t.A)
    expect(await resoudreAppelant(jE)).not.toBeNull()
    await modeClient(t.A, 'eteint')
    try {
      expect(await resoudreAppelant(jE)).toBeNull()
      expect(await resoudreAppelant(jS)).toBeNull()
    } finally {
      await modeClient(t.A, 'client')
    }
  })

  it('compte desactive apres emission : null', async () => {
    const j = await jeton(u.adminA, t.A)
    expect(await resoudreAppelant(j)).not.toBeNull()
    await rawPool.query('UPDATE users SET is_active = false WHERE id = $1', [u.adminA])
    try {
      expect(await resoudreAppelant(j)).toBeNull()
    } finally {
      await rawPool.query('UPDATE users SET is_active = true WHERE id = $1', [u.adminA])
    }
  })

  it('compte au statut inconnu (is_active NULL) : null, comme authMiddleware', async () => {
    const j = await jeton(u.adminA, t.A)
    await rawPool.query('UPDATE users SET is_active = NULL WHERE id = $1', [u.adminA])
    try {
      expect(await resoudreAppelant(j)).toBeNull()
    } finally {
      await rawPool.query('UPDATE users SET is_active = true WHERE id = $1', [u.adminA])
    }
  })

  it('client desactive apres emission : null, superadmin compris', async () => {
    const jE = await jeton(u.editeurA, t.A)
    const jS = await jeton(u.superadmin, t.A)
    await enSuperadmin((c) => c.query('UPDATE tenants SET is_active = false WHERE id = $1', [t.A]))
    try {
      expect(await resoudreAppelant(jE)).toBeNull()
      expect(await resoudreAppelant(jS)).toBeNull()
    } finally {
      await enSuperadmin((c) => c.query('UPDATE tenants SET is_active = true WHERE id = $1', [t.A]))
    }
    expect(await resoudreAppelant(jE)).not.toBeNull()
  })
})

describe.sequential('executer + appelerControleur : on voit ce que la personne voit a l ecran', () => {
  it('editeur de A ne lit pas un lot de B', async () => {
    const a = await appelant(u.editeurA, t.A)
    expect((await lireLot(a, lot.B1)).status).toBe(404)
    const vu = await lireLot(a, lot.A1)
    expect(vu.status).toBe(200)
    expect(vu.corps.id).toBe(lot.A1)
  })

  it('superadmin lie a A ne voit pas un lot de B', async () => {
    const a = await appelant(u.superadmin, t.A)
    expect((await lireLot(a, lot.B1)).status).toBe(404)
    expect((await lireLot(a, lot.A1)).status).toBe(200)
    expect((await lireLot(a, lot.A2)).status).toBe(200)
  })

  it('editeur limite a une SCI ne voit pas l autre SCI du meme tenant', async () => {
    const a = await appelant(u.editeurA, t.A)
    expect((await lireLot(a, lot.A2)).status).toBe(404)
    expect((await lireLot(a, lot.A1)).status).toBe(200)
  })

  it('le controleur recoit l appelant dans req.user et les parametres', async () => {
    const a = await appelant(u.superadmin, t.A)
    const r = await executer(a, () =>
      appelerControleur(a, async (req, res) => {
        res.setHeader('X-Test', '1')
        res.status(201).json({ user: req.user, params: req.params, query: req.query, body: req.body })
      }, { params: { id: '7' }, query: { q: 'x' }, body: { b: 1 } }),
    )
    expect(r).toEqual({
      status: 201,
      corps: {
        user: { id: u.superadmin, email: `${MARQUE}-superadmin@exemple.fr`, role: 'admin', tenantId: t.A },
        params: { id: '7' },
        query: { q: 'x' },
        body: { b: 1 },
      },
    })
  })

  it('les variables RLS sont celles de l appelant ramene', async () => {
    const a = await appelant(u.superadmin, t.A)
    const r = await executer(a, async () => {
      const { rows } = await pool.query(
        `SELECT current_setting('app.user_id', true) AS u, current_setting('app.user_role', true) AS r,
                current_setting('app.tenant_id', true) AS t`,
      )
      return rows[0]
    })
    expect(r).toEqual({ u: String(u.superadmin), r: 'admin', t: String(t.A) })
  })

  it('send repond aussi', async () => {
    const a = await appelant(u.adminA, t.A)
    const r = await executer(a, () => appelerControleur(a, async (_req, res) => { res.status(204).send() }, {}))
    expect(r).toEqual({ status: 204, corps: undefined })
  })

  it('end et sendStatus repondent aussi', async () => {
    const a = await appelant(u.adminA, t.A)
    const r1 = await executer(a, () => appelerControleur(a, async (_req, res) => { res.status(204).end() }, {}))
    expect(r1).toEqual({ status: 204, corps: undefined })
    const r2 = await executer(a, () => appelerControleur(a, async (_req, res) => { res.sendStatus(202) }, {}))
    expect(r2).toEqual({ status: 202, corps: undefined })
  })

  it('controleur qui ne repond pas : erreur 500, pas d attente infinie', async () => {
    const a = await appelant(u.adminA, t.A)
    const r = await executer(a, () => appelerControleur(a, async () => undefined, {}))
    expect(r.status).toBe(500)
  })

  it('controleur qui leve : rollback et connexion rendue', async () => {
    const a = await appelant(u.adminA, t.A)
    const avant = connexionsPrises()
    await expect(
      executer(a, () =>
        appelerControleur(a, async () => {
          await pool.query(`UPDATE lots SET name = 'modifie' WHERE id = $1`, [lot.A1])
          throw new Error('panne')
        }, {}),
      ),
    ).rejects.toThrow('panne')
    expect(connexionsPrises()).toBe(avant)
    const { rows } = await enSuperadmin((c) => c.query('SELECT name FROM lots WHERE id = $1', [lot.A1]))
    expect(rows[0].name).toBe('Lot A1')
  })

  it('succes : commit et connexion rendue', async () => {
    const a = await appelant(u.adminA, t.A)
    const avant = connexionsPrises()
    await executer(a, () => pool.query(`UPDATE lots SET description = 'vu' WHERE id = $1`, [lot.A1]))
    expect(connexionsPrises()).toBe(avant)
    const { rows } = await enSuperadmin((c) => c.query('SELECT description FROM lots WHERE id = $1', [lot.A1]))
    expect(rows[0].description).toBe('vu')
  })
})

describe.sequential('option Tous les clients (spec § 14)', () => {
  it('superadmin « tous » : role superadmin, tenant null, voit A et B', async () => {
    const a = await appelant(u.superadmin, null)
    expect(a).toEqual({
      userId: u.superadmin,
      email: `${MARQUE}-superadmin@exemple.fr`,
      role: 'superadmin',
      tenantId: null,
      superadminReel: true,
    })
    expect((await lireLot(a, lot.A1)).status).toBe(200)
    expect((await lireLot(a, lot.B1)).status).toBe(200)
  })

  it('variables RLS : role superadmin et tenant 0, comme l ecran du superadmin', async () => {
    const a = await appelant(u.superadmin, null)
    const r = await executer(a, async () => {
      const { rows } = await pool.query(
        `SELECT current_setting('app.user_id', true) AS u, current_setting('app.user_role', true) AS r,
                current_setting('app.tenant_id', true) AS t`,
      )
      return rows[0]
    })
    expect(r).toEqual({ u: String(u.superadmin), r: 'superadmin', t: '0' })
  })

  it('l interrupteur d un client ne coupe pas une connexion « tous » (choix § 14)', async () => {
    const j = await jeton(u.superadmin, null)
    await modeClient(t.A, 'eteint')
    try {
      expect(await resoudreAppelant(j)).toMatchObject({ role: 'superadmin', tenantId: null })
    } finally {
      await modeClient(t.A, 'client')
    }
  })

  it('jeton « tous » d un compte qui n est pas superadmin : null', async () => {
    for (const userId of [u.adminA, u.editeurA]) {
      expect(await resoudreAppelant(await jeton(userId, null))).toBeNull()
    }
  })

  it('superadmin retrograde apres emission : null', async () => {
    const j = await jeton(u.superadmin, null)
    expect(await resoudreAppelant(j)).not.toBeNull()
    await rawPool.query(`UPDATE users SET role = 'admin', tenant_id = $2 WHERE id = $1`, [u.superadmin, t.A])
    try {
      expect(await resoudreAppelant(j)).toBeNull()
    } finally {
      await rawPool.query(`UPDATE users SET role = 'superadmin', tenant_id = NULL WHERE id = $1`, [u.superadmin])
    }
    expect(await resoudreAppelant(j)).not.toBeNull()
  })

  it('superadmin desactive (ou statut inconnu) apres emission : null', async () => {
    const j = await jeton(u.superadmin, null)
    for (const v of [false, null]) {
      await rawPool.query('UPDATE users SET is_active = $2 WHERE id = $1', [u.superadmin, v])
      try {
        expect(await resoudreAppelant(j)).toBeNull()
      } finally {
        await rawPool.query('UPDATE users SET is_active = true WHERE id = $1', [u.superadmin])
      }
    }
  })

  it('superadmin lie a un client reste ramene en admin et ne voit pas B', async () => {
    const a = await appelant(u.superadmin, t.A)
    expect(a).toMatchObject({ role: 'admin', tenantId: t.A, superadminReel: true })
    expect((await lireLot(a, lot.B1)).status).toBe(404)
  })
})

describe.sequential('option Tous les clients : /api/mcp en HTTP reel', () => {
  it('jeton « tous » : 200 tant que superadmin, 401 des que retrograde', async () => {
    const app = express()
    app.use('/api/mcp', mcpRoute)
    const serveur = app.listen(0, '127.0.0.1')
    await new Promise((ok) => serveur.once('listening', ok))
    const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/api/mcp`
    const ping = (j: string) => fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${j}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    try {
      const j = await jeton(u.superadmin, null)
      expect((await ping(j)).status).toBe(200)
      await rawPool.query(`UPDATE users SET role = 'admin', tenant_id = $2 WHERE id = $1`, [u.superadmin, t.A])
      try {
        expect((await ping(j)).status).toBe(401)
      } finally {
        await rawPool.query(`UPDATE users SET role = 'superadmin', tenant_id = NULL WHERE id = $1`, [u.superadmin])
      }
      // Un jeton « tous » d'un admin (forge au niveau du service) : 401.
      expect((await ping(await jeton(u.adminA, null))).status).toBe(401)
    } finally {
      await new Promise((ok) => serveur.close(ok))
    }
  })
})
