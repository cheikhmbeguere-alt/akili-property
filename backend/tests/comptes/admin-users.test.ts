// Gestion des comptes (/api/admin/users) : rattachement d'un compte cree par le
// superadmin a un client existant, et acces aux SCI limite au client du compte
// cible, quel que soit le role de l'auteur. HTTP reel, base property_connecteur.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import adminRoutes from '../../src/routes/admin.routes'
import { rawPool } from '../../src/config/database'
import { nettoyer, creerTenant, creerSciImmeuble, creerCompte, enSuperadmin } from '../connecteur/fixtures'

const MARQUE = `cpt${randomBytes(3).toString('hex')}`
let serveur: Server
let base = ''

let clientA = 0
let clientB = 0
let clientInactif = 0
let sciA = 0
let sciB = 0
let superadmin = 0
let adminA = 0
let editeurA = 0
let editeurB = 0
let sansClient = 0

function jeton(userId: number) {
  return jwt.sign({ userId }, process.env.JWT_SECRET!, { expiresIn: '1h' })
}

async function appeler(auteur: number, methode: string, chemin: string, corps?: unknown) {
  const r = await fetch(base + chemin, {
    method: methode,
    headers: { authorization: `Bearer ${jeton(auteur)}`, 'content-type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  })
  const texte = await r.text()
  return { status: r.status, corps: texte ? JSON.parse(texte) : null }
}

// La transaction de la requete est validee a la fin de la reponse : on attend
// qu'elle soit visible avant de lire la base.
async function attendre<T>(lire: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await lire()
  for (let i = 0; i < 40 && !ok(v); i++) {
    await new Promise((r) => setTimeout(r, 25))
    v = await lire()
  }
  return v
}

const permissions = async (userId: number) =>
  (await rawPool.query<{ sci_id: number }>('SELECT sci_id FROM user_sci_permissions WHERE user_id = $1 ORDER BY sci_id', [userId]))
    .rows.map((r) => r.sci_id)

const compteParEmail = async (email: string) =>
  (await rawPool.query<{ id: number; tenant_id: number | null; role: string }>(
    'SELECT id, tenant_id, role FROM users WHERE email = $1', [email])).rows[0]

const nouveau = (nom: string, extra: Record<string, unknown> = {}) => ({
  email: `${MARQUE}-${nom}@exemple.fr`,
  password: 'motdepasse-solide',
  first_name: 'Jeanne',
  last_name: nom,
  role: 'editor',
  ...extra,
})

beforeAll(async () => {
  clientA = await creerTenant(MARQUE, 'A')
  clientB = await creerTenant(MARQUE, 'B')
  clientInactif = await creerTenant(MARQUE, 'I')
  await enSuperadmin((c) => c.query('UPDATE tenants SET is_active = false WHERE id = $1', [clientInactif]))
  sciA = (await creerSciImmeuble(MARQUE, 'A', clientA)).sci
  sciB = (await creerSciImmeuble(MARQUE, 'B', clientB)).sci
  superadmin = await creerCompte(MARQUE, 'super', 'superadmin', null)
  adminA = await creerCompte(MARQUE, 'admina', 'admin', clientA)
  editeurA = await creerCompte(MARQUE, 'edita', 'editor', clientA)
  editeurB = await creerCompte(MARQUE, 'editb', 'editor', clientB)
  sansClient = await creerCompte(MARQUE, 'orphelin', 'editor', null)

  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRoutes)
  await new Promise<void>((ok) => {
    serveur = app.listen(0, '127.0.0.1', () => ok())
  })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((ok) => serveur.close(ok))
  await nettoyer(MARQUE)
})

describe('createUser : rattachement au client', () => {
  it('superadmin sans client : 400, aucun compte cree', async () => {
    const r = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('sansclient'))
    expect(r.status).toBe(400)
    expect(r.corps.error).toMatch(/client/i)
    expect(await compteParEmail(`${MARQUE}-sansclient@exemple.fr`)).toBeUndefined()
  })

  it('superadmin avec un client inexistant ou inactif : 400', async () => {
    const inexistant = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('inexistant', { tenant_id: 999999999 }))
    expect(inexistant.status).toBe(400)
    expect(inexistant.corps.error).toMatch(/client/i)
    const inactif = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('inactif', { tenant_id: clientInactif }))
    expect(inactif.status).toBe(400)
    expect(await compteParEmail(`${MARQUE}-inexistant@exemple.fr`)).toBeUndefined()
    expect(await compteParEmail(`${MARQUE}-inactif@exemple.fr`)).toBeUndefined()
  })

  it('superadmin avec un client actif : 201, compte rattache a ce client', async () => {
    const r = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('rattache', { tenant_id: clientA }))
    expect(r.status).toBe(201)
    const u = await attendre(() => compteParEmail(`${MARQUE}-rattache@exemple.fr`), (v) => !!v)
    expect(u.tenant_id).toBe(clientA)
    expect(u.role).toBe('editor')
  })

  it('le role superadmin ne peut jamais etre cree ici', async () => {
    const r = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('super2', { tenant_id: clientA, role: 'superadmin' }))
    expect(r.status).toBe(400)
    expect(await compteParEmail(`${MARQUE}-super2@exemple.fr`)).toBeUndefined()
  })

  it('admin de client : le client envoye est ignore, le compte va dans son client', async () => {
    const r = await appeler(adminA, 'POST', '/api/admin/users', nouveau('parladmin', { tenant_id: clientB }))
    expect(r.status).toBe(201)
    const u = await attendre(() => compteParEmail(`${MARQUE}-parladmin@exemple.fr`), (v) => !!v)
    expect(u.tenant_id).toBe(clientA)
  })
})

describe('getAllUsers : client de chaque compte', () => {
  it('le superadmin recoit tenant_id et tenant_name', async () => {
    const r = await appeler(superadmin, 'GET', '/api/admin/users')
    expect(r.status).toBe(200)
    const e = r.corps.find((u: any) => u.id === editeurA)
    expect(e.tenant_id).toBe(clientA)
    expect(e.tenant_name).toBe(`Client A ${MARQUE}`)
  })
})

describe('setUserSciPermissions : SCI du client du compte cible', () => {
  it('superadmin : une SCI d un autre client que celui du compte cible est refusee (403)', async () => {
    const r = await appeler(superadmin, 'PUT', `/api/admin/users/${editeurA}/sci-permissions`, { sci_ids: [sciA, sciB] })
    expect(r.status).toBe(403)
    expect(await permissions(editeurA)).toEqual([])
  })

  it('superadmin : SCI du client du compte cible acceptees', async () => {
    const r = await appeler(superadmin, 'PUT', `/api/admin/users/${editeurB}/sci-permissions`, { sci_ids: [sciB] })
    expect(r.status).toBe(200)
    expect(await attendre(() => permissions(editeurB), (v) => v.length === 1)).toEqual([sciB])
    const lu = await appeler(superadmin, 'GET', `/api/admin/users/${editeurB}/sci-permissions`)
    expect(lu.corps.sci_ids).toEqual([sciB])
  })

  it('compte cible sans client : 400', async () => {
    const r = await appeler(superadmin, 'PUT', `/api/admin/users/${sansClient}/sci-permissions`, { sci_ids: [sciA] })
    expect(r.status).toBe(400)
    expect(await permissions(sansClient)).toEqual([])
  })

  it('admin de client : SCI d un autre client refusee, compte d un autre client refuse', async () => {
    const autreSci = await appeler(adminA, 'PUT', `/api/admin/users/${editeurA}/sci-permissions`, { sci_ids: [sciB] })
    expect(autreSci.status).toBe(403)
    const autreCompte = await appeler(adminA, 'PUT', `/api/admin/users/${editeurB}/sci-permissions`, { sci_ids: [] })
    expect(autreCompte.status).toBe(403)
    const ok = await appeler(adminA, 'PUT', `/api/admin/users/${editeurA}/sci-permissions`, { sci_ids: [sciA] })
    expect(ok.status).toBe(200)
    expect(await attendre(() => permissions(editeurA), (v) => v.length === 1)).toEqual([sciA])
  })

  it('identifiants non entiers refuses (400)', async () => {
    const r = await appeler(superadmin, 'PUT', `/api/admin/users/${editeurA}/sci-permissions`, { sci_ids: ['x'] })
    expect(r.status).toBe(400)
  })
})

describe('identifiants hors de la plage entiere de Postgres : 400, pas de plantage', () => {
  it('sci_ids hors plage : 400', async () => {
    const r = await appeler(superadmin, 'PUT', `/api/admin/users/${editeurA}/sci-permissions`, { sci_ids: [2147483648] })
    expect(r.status).toBe(400)
  })

  it('identifiant de compte hors plage (lecture et ecriture des acces) : 400', async () => {
    for (const auteur of [superadmin, adminA]) {
      const ecrire = await appeler(auteur, 'PUT', '/api/admin/users/99999999999/sci-permissions', { sci_ids: [] })
      expect(ecrire.status).toBe(400)
      const lire = await appeler(auteur, 'GET', '/api/admin/users/99999999999/sci-permissions')
      expect(lire.status).toBe(400)
    }
  })

  it('tenant_id hors plage a la creation : 400', async () => {
    const r = await appeler(superadmin, 'POST', '/api/admin/users', nouveau('horsplage', { tenant_id: 2147483648 }))
    expect(r.status).toBe(400)
    expect(await compteParEmail(`${MARQUE}-horsplage@exemple.fr`)).toBeUndefined()
  })

  it('le serveur repond toujours apres ces appels', async () => {
    expect((await appeler(superadmin, 'GET', '/api/admin/users')).status).toBe(200)
  })
})

describe('compte superadmin cible et deplacement de client', () => {
  it('un admin de client ne peut ni lire ni modifier un compte superadmin', async () => {
    const lire = await appeler(adminA, 'GET', `/api/admin/users/${superadmin}/sci-permissions`)
    expect([403, 404]).toContain(lire.status)
    const modifier = await appeler(adminA, 'PUT', `/api/admin/users/${superadmin}`, { first_name: 'Pirate' })
    expect([403, 404]).toContain(modifier.status)
    const u = (await rawPool.query('SELECT first_name FROM users WHERE id = $1', [superadmin])).rows[0]
    expect(u.first_name).toBe('Test')
  })

  it('updateUser ignore un tenant_id envoye (superadmin comme admin)', async () => {
    const parSuper = await appeler(superadmin, 'PUT', `/api/admin/users/${editeurA}`, { first_name: 'Paule', tenant_id: clientB })
    expect(parSuper.status).toBe(200)
    const parAdmin = await appeler(adminA, 'PUT', `/api/admin/users/${editeurA}`, { first_name: 'Paula', tenant_id: clientB })
    expect(parAdmin.status).toBe(200)
    const u = await attendre(
      async () => (await rawPool.query('SELECT first_name, tenant_id FROM users WHERE id = $1', [editeurA])).rows[0],
      (v) => v.first_name === 'Paula',
    )
    expect(u.tenant_id).toBe(clientA)
  })
})
