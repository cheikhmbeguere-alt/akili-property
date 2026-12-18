// Cloisonnement entre clients sur les tables sans RLS (charges réelles, dépôts
// de garantie, relances, liens SCI-immeuble, indices) et refus d'une requête
// sans contexte RLS. HTTP réel, base property_connecteur.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import chargesRoutes from '../../src/routes/charges_reelles.routes'
import depotRoutes from '../../src/routes/depot_garantie.routes'
import impayesRoutes from '../../src/routes/impayes.routes'
import immeublesRoutes from '../../src/routes/immeubles.routes'
import indexationRoutes from '../../src/routes/indexation.routes'
import { rawPool } from '../../src/config/database'
import { nettoyer, creerTenant, creerSciImmeuble, creerCompte, creerLot, creerLocataire, enSuperadmin } from '../connecteur/fixtures'

const M = `clo${randomBytes(3).toString('hex')}`
let serveur: Server
let base = ''
const id: Record<string, number> = {}

const jeton = (userId: number) => jwt.sign({ userId }, process.env.JWT_SECRET!, { expiresIn: '1h' })

async function appeler(auteur: number, methode: string, chemin: string, corps?: unknown) {
  const r = await fetch(base + chemin, {
    method: methode,
    headers: { authorization: `Bearer ${jeton(auteur)}`, 'content-type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  })
  const texte = await r.text()
  return { status: r.status, corps: texte ? JSON.parse(texte) : null }
}

const chargeExiste = async (chargeId: number) =>
  (await rawPool.query('SELECT 1 FROM charges_reelles WHERE id = $1', [chargeId])).rows.length > 0

async function bail(code: string, lot: number, loc: number) {
  return enSuperadmin(async (c) => (await c.query<{ id: number }>(
    `INSERT INTO baux (code, lot_id, locataire_id, start_date, loyer_ht, status)
     VALUES ($1, $2, $3, '2024-01-01', 1000, 'actif') RETURNING id`, [`${M}-${code}`, lot, loc])).rows[0].id)
}

beforeAll(async () => {
  id.clientA = await creerTenant(M, 'A')
  id.clientB = await creerTenant(M, 'B')
  const a = await creerSciImmeuble(M, 'A', id.clientA)
  const b = await creerSciImmeuble(M, 'B', id.clientB)
  id.sciA = a.sci; id.immA = a.immeuble; id.sciB = b.sci; id.immB = b.immeuble
  id.lotA = await creerLot(id.immA, `${M}-LA`, 'Lot A', 50, 'bureau')
  id.lotB = await creerLot(id.immB, `${M}-LB`, 'Lot B', 50, 'bureau')
  id.bailA = await bail('BA', id.lotA, await creerLocataire(M, 'LocA', id.clientA, null))
  id.bailB = await bail('BB', id.lotB, await creerLocataire(M, 'LocB', id.clientB, null))

  id.adminA = await creerCompte(M, 'admina', 'admin', id.clientA)
  id.editeurA = await creerCompte(M, 'edita', 'editor', id.clientA)
  id.lecteurA = await creerCompte(M, 'lecta', 'viewer', id.clientA)
  await rawPool.query('INSERT INTO user_sci_permissions (user_id, sci_id) VALUES ($1, $3), ($2, $3)',
    [id.editeurA, id.lecteurA, id.sciA])

  id.chargeB = (await rawPool.query<{ id: number }>(
    `INSERT INTO charges_reelles (sci_id, periode_annee, libelle, montant_ht, montant_ttc, reference)
     VALUES ($1, 2026, 'Charge B', 100, 120, $2) RETURNING id`, [id.sciB, `${M}-CB`])).rows[0].id
  await rawPool.query(`INSERT INTO depot_garantie_mouvements (bail_id, type, montant) VALUES ($1, 'reception', 3000)`, [id.bailB])
  await rawPool.query(`INSERT INTO bail_relances (bail_id, type, montant_du) VALUES ($1, 'relance1', 500)`, [id.bailB])

  const app = express()
  app.use(express.json())
  app.use('/api/charges-reelles', chargesRoutes)
  app.use('/api/depot-garantie', depotRoutes)
  app.use('/api/impayes', impayesRoutes)
  app.use('/api/immeubles', immeublesRoutes)
  app.use('/api/indexations', indexationRoutes)
  serveur = app.listen(0)
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
})

afterAll(async () => {
  serveur?.close()
  await rawPool.query(`DELETE FROM charges_reelles WHERE reference LIKE '${M}-%' OR sci_id IN ($1, $2)`, [id.sciA, id.sciB])
  await rawPool.query('DELETE FROM depot_garantie_mouvements WHERE bail_id IN ($1, $2)', [id.bailA, id.bailB])
  await rawPool.query('DELETE FROM bail_relances WHERE bail_id IN ($1, $2)', [id.bailA, id.bailB])
  await rawPool.query('DELETE FROM user_sci_permissions WHERE sci_id IN ($1, $2)', [id.sciA, id.sciB])
  await nettoyer(M)
})

describe('charges réelles', () => {
  it("la liste d'un admin client ne montre pas les charges d'un autre client", async () => {
    const r = await appeler(id.adminA, 'GET', '/api/charges-reelles')
    expect(r.status).toBe(200)
    expect(r.corps.map((c: any) => c.id)).not.toContain(id.chargeB)
  })

  it("un admin client ne peut ni modifier ni supprimer la charge d'un autre client", async () => {
    expect((await appeler(id.adminA, 'PUT', `/api/charges-reelles/${id.chargeB}`, { libelle: 'piraté' })).status).toBe(404)
    expect((await appeler(id.adminA, 'DELETE', `/api/charges-reelles/${id.chargeB}`)).status).toBe(404)
    expect(await chargeExiste(id.chargeB)).toBe(true)
    const r = await rawPool.query('SELECT libelle FROM charges_reelles WHERE id = $1', [id.chargeB])
    expect(r.rows[0].libelle).toBe('Charge B')
  })

  it("un éditeur ne crée pas de charge sur une SCI ou un bail d'un autre client", async () => {
    const corps = { periode_annee: 2026, libelle: 'x', montant_ttc: 10 }
    expect((await appeler(id.editeurA, 'POST', '/api/charges-reelles', { ...corps, sci_id: id.sciB })).status).toBe(403)
    expect((await appeler(id.editeurA, 'POST', '/api/charges-reelles', { ...corps, sci_id: id.sciA, bail_id: id.bailB })).status).toBe(403)
    expect((await appeler(id.editeurA, 'POST', '/api/charges-reelles', { ...corps, sci_id: id.sciA, immeuble_id: id.immB })).status).toBe(403)
    expect((await appeler(id.editeurA, 'POST', '/api/charges-reelles', { ...corps })).status).toBe(403)
  })

  it('un éditeur crée, modifie et ne déplace pas sa propre charge', async () => {
    const c = await appeler(id.editeurA, 'POST', '/api/charges-reelles',
      { periode_annee: 2026, libelle: 'ok', montant_ttc: 10, sci_id: id.sciA, bail_id: id.bailA })
    expect(c.status).toBe(201)
    expect((await appeler(id.editeurA, 'PUT', `/api/charges-reelles/${c.corps.id}`, { libelle: 'ok2' })).status).toBe(200)
    expect((await appeler(id.editeurA, 'PUT', `/api/charges-reelles/${c.corps.id}`, { sci_id: id.sciB })).status).toBe(403)
  })

  it("l'import en lot écarte les lignes d'un autre client", async () => {
    const r = await appeler(id.editeurA, 'POST', '/api/charges-reelles/import-batch', { items: [
      { sci_id: id.sciB, periode_annee: 2026, libelle: 'intrus', montant_ttc: 1 },
      { sci_id: id.sciA, periode_annee: 2026, libelle: 'legit', montant_ttc: 1 },
    ] })
    expect(r.status).toBe(200)
    expect(r.corps.imported).toBe(1)
    expect((await rawPool.query(`SELECT 1 FROM charges_reelles WHERE libelle = 'intrus' AND sci_id = $1`, [id.sciB])).rows).toHaveLength(0)
  })
})

describe('dépôts, relances, sortie', () => {
  it("les mouvements de dépôt d'un bail d'un autre client sont introuvables", async () => {
    expect((await appeler(id.adminA, 'GET', `/api/depot-garantie/mouvements/${id.bailB}`)).status).toBe(404)
    expect((await appeler(id.adminA, 'GET', `/api/depot-garantie/mouvements/${id.bailA}`)).status).toBe(200)
  })

  it("les relances d'un bail d'un autre client : ni lecture ni création", async () => {
    expect((await appeler(id.adminA, 'GET', `/api/impayes/${id.bailB}/relances`)).status).toBe(404)
    expect((await appeler(id.adminA, 'POST', `/api/impayes/${id.bailB}/relance`, { type: 'relance1' })).status).toBe(404)
    const n = await rawPool.query('SELECT count(*)::int AS n FROM bail_relances WHERE bail_id = $1', [id.bailB])
    expect(n.rows[0].n).toBe(1)
    expect((await appeler(id.adminA, 'GET', `/api/impayes/${id.bailA}/relances`)).status).toBe(200)
  })

  it("un lecteur n'enregistre pas de sortie de locataire", async () => {
    expect((await appeler(id.lecteurA, 'POST', `/api/depot-garantie/baux/${id.bailA}/sortie`, { date_sortie: '2026-12-01' })).status).toBe(403)
  })
})

describe('immeubles et indices', () => {
  it("un éditeur ne rattache pas son immeuble à la SCI d'un autre client", async () => {
    const r = await appeler(id.editeurA, 'PUT', `/api/immeubles/${id.immA}`, { sci_links: [{ sci_id: id.sciB }] })
    expect(r.status).toBe(403)
    const liens = await rawPool.query('SELECT sci_id FROM sci_immeuble WHERE immeuble_id = $1', [id.immA])
    expect(liens.rows.map((l: any) => l.sci_id)).toEqual([id.sciA])
  })

  it("un éditeur ne supprime pas les liens vers une SCI qu'il n'a pas", async () => {
    const autre = await enSuperadmin(async (c) => (await c.query<{ id: number }>(
      `INSERT INTO sci (code, name, tenant_id) VALUES ($1, 'SCI A2', $2) RETURNING id`, [`${M}-A2`, id.clientA])).rows[0].id)
    await rawPool.query('INSERT INTO sci_immeuble (sci_id, immeuble_id) VALUES ($1, $2)', [autre, id.immA])
    const r = await appeler(id.editeurA, 'PUT', `/api/immeubles/${id.immA}`, { sci_links: [] })
    expect(r.status).toBe(200)
    const liens = await rawPool.query('SELECT sci_id FROM sci_immeuble WHERE immeuble_id = $1 ORDER BY sci_id', [id.immA])
    expect(liens.rows.map((l: any) => l.sci_id)).toEqual([autre])
  })

  it('seul le superadmin saisit une valeur d indice (commune à tous les clients)', async () => {
    const r = await appeler(id.adminA, 'POST', '/api/indexations/indices/1/values', { year: 2099, quarter: 1, value: 999 })
    expect(r.status).toBe(403)
  })
})

describe('contexte RLS', () => {
  it('sans contexte RLS, la requête est refusée au lieu de tout montrer', async () => {
    // pool.query passe par connect(callback) : on ne fait échouer que l'appel
    // sans callback, celui du contexte RLS (db-context.middleware).
    const original = rawPool.connect.bind(rawPool) as any
    let echecs = 0
    const espion = vi.spyOn(rawPool, 'connect').mockImplementation(((cb?: any) => {
      if (cb) return original(cb)
      echecs++
      return Promise.reject(new Error('pool saturé'))
    }) as never)
    try {
      const r = await appeler(id.adminA, 'GET', '/api/charges-reelles')
      expect(r.status).toBe(503)
      expect(echecs).toBe(1)
    } finally {
      espion.mockRestore()
    }
  })
})
