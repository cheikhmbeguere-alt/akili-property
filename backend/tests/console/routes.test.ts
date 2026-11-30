// Console Increase : les routes signees /api/console/v1 d'akili-property,
// montees comme dans src/index.ts, appelees en HTTP reel.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import helmet from 'helmet'
import consoleRoutes from '../../src/console/routes'
import { signerRequete, oublierNonces } from '../../src/console/signature'
import { SanteV1, ClientsV1, ComptesV1, ActiviteV1 } from '../../src/console/contrat-v1'
import { rawPool } from '../../src/config/database'

const CLE = 'k'.repeat(64)
let serveur: Server
let base = ''

function entetes(chemin: string, cle = CLE, date = new Date().toISOString()) {
  const nonce = randomBytes(12).toString('hex')
  return { 'x-console-date': date, 'x-console-nonce': nonce, 'x-console-signature': signerRequete(cle, 'GET', chemin, date, nonce) }
}
const appeler = (chemin: string, h: Record<string, string> = entetes(chemin)) => fetch(base + chemin, { headers: h })

beforeAll(async () => {
  const app = express()
  app.use(helmet())
  app.use('/api/console/v1', consoleRoutes)
  await new Promise<void>((ok) => {
    serveur = app.listen(0, '127.0.0.1', () => ok())
  })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
})
afterAll(async () => {
  delete process.env.CONSOLE_CLE
  delete process.env.CONSOLE_CLE_PRECEDENTE
  await new Promise((ok) => serveur.close(ok))
})
beforeEach(() => {
  process.env.CONSOLE_CLE = CLE
  delete process.env.CONSOLE_CLE_PRECEDENTE
  oublierNonces()
})

const ROUTES = [
  '/api/console/v1/sante',
  '/api/console/v1/clients',
  '/api/console/v1/comptes?client=1',
  '/api/console/v1/activite?compte=1',
]

describe('routes /api/console/v1 (akili-property) : signature', () => {
  it('401 sans corps sans signature, avec une autre cle, ou une date hors des 60 s', async () => {
    for (const ch of ROUTES) {
      const r = await appeler(ch, {})
      expect(r.status).toBe(401)
      expect(await r.text()).toBe('')
      expect((await appeler(ch, entetes(ch, 'z'.repeat(64)))).status).toBe(401)
      expect((await appeler(ch, entetes(ch, CLE, new Date(Date.now() - 90_000).toISOString()))).status).toBe(401)
    }
  })

  it('401 si la requete signee n est pas celle recue (chemin ou requete changes)', async () => {
    const h = entetes('/api/console/v1/comptes?client=1')
    expect((await appeler('/api/console/v1/comptes?client=2', h)).status).toBe(401)
  })

  it('un nonce rejoue est refuse', async () => {
    const h = entetes('/api/console/v1/sante')
    expect((await appeler('/api/console/v1/sante', h)).status).toBe(200)
    const r = await appeler('/api/console/v1/sante', h)
    expect(r.status).toBe(401)
    expect(await r.text()).toBe('')
  })

  it('404 sans corps quand la fonction est eteinte (aucune cle, ou cle de moins de 32 caracteres)', async () => {
    delete process.env.CONSOLE_CLE
    for (const ch of ROUTES) {
      const r = await appeler(ch)
      expect(r.status).toBe(404)
      expect(await r.text()).toBe('')
    }
    process.env.CONSOLE_CLE = 'court'
    expect((await appeler('/api/console/v1/sante')).status).toBe(404)
  })

  it('accepte la cle precedente pendant une rotation', async () => {
    process.env.CONSOLE_CLE = 'n'.repeat(40)
    process.env.CONSOLE_CLE_PRECEDENTE = CLE
    expect((await appeler('/api/console/v1/sante')).status).toBe(200)
  })
})

describe('routes /api/console/v1 (akili-property) : reponses', () => {
  it('rendent des reponses conformes au contrat strict, sans cache', async () => {
    const s = await appeler('/api/console/v1/sante')
    expect(s.status).toBe(200)
    expect(s.headers.get('cache-control')).toBe('no-store')
    const sante = await s.json()
    expect(SanteV1.safeParse(sante).error?.issues ?? []).toEqual([])
    expect(sante.application).toBe('akili-property')
    expect(sante.base.ok).toBe(true)

    const c = await appeler('/api/console/v1/clients')
    expect(c.status).toBe(200)
    const clients = await c.json()
    expect(ClientsV1.safeParse(clients).error?.issues ?? []).toEqual([])
    expect(clients.clients.length).toBeGreaterThan(0)

    const client = clients.clients[0].id
    const k = await appeler(`/api/console/v1/comptes?client=${client}`)
    expect(k.status).toBe(200)
    const comptes = await k.json()
    expect(ComptesV1.safeParse(comptes).error?.issues ?? []).toEqual([])

    const { rows } = await rawPool.query<{ id: number }>('SELECT id FROM users ORDER BY id LIMIT 1')
    const a = await appeler(`/api/console/v1/activite?compte=${rows[0].id}`)
    expect(a.status).toBe(200)
    expect(ActiviteV1.safeParse(await a.json()).error?.issues ?? []).toEqual([])
  })

  it('404 sans corps pour un client ou un compte inconnu ou mal forme', async () => {
    for (const q of ['', '?client=999999999', '?client=../../etc', '?client=1%20OR%201=1', '?client=0']) {
      const r = await appeler(`/api/console/v1/comptes${q}`)
      expect(r.status).toBe(404)
      expect(await r.text()).toBe('')
    }
    for (const q of ['', '?compte=999999999', '?compte=abc', '?compte=99999999999']) {
      expect((await appeler(`/api/console/v1/activite${q}`)).status).toBe(404)
    }
  })
})
