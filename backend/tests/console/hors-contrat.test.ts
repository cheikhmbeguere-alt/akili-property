// Une lecture hors contrat (cle inconnue, donc possiblement du metier) ne sort
// jamais : 500 sans corps.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'

vi.mock('../../src/console/lectures', () => ({
  lireSante: async () => ({ contrat: 'v1', application: 'akili-property', nomSci: 'SCI SECRET' }),
  lireClients: async () => { throw new Error('SCI SECRET') },
  lireComptes: async () => null,
  lireActivite: async () => null,
}))

import consoleRoutes from '../../src/console/routes'
import { signerRequete } from '../../src/console/signature'

const CLE = 'h'.repeat(48)
let serveur: Server
let base = ''
const signee = (ch: string) => {
  const date = new Date().toISOString()
  const nonce = randomBytes(12).toString('hex')
  return fetch(base + ch, { headers: { 'x-console-date': date, 'x-console-nonce': nonce, 'x-console-signature': signerRequete(CLE, 'GET', ch, date, nonce) } })
}

beforeAll(async () => {
  process.env.CONSOLE_CLE = CLE
  const app = express()
  app.use('/api/console/v1', consoleRoutes)
  await new Promise<void>((ok) => { serveur = app.listen(0, '127.0.0.1', () => ok()) })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
})
afterAll(async () => {
  delete process.env.CONSOLE_CLE
  await new Promise((ok) => serveur.close(ok))
})

describe('reponse hors contrat', () => {
  it('500 sans corps quand le schema refuse, ou quand la lecture echoue', async () => {
    for (const ch of ['/api/console/v1/sante', '/api/console/v1/clients']) {
      const r = await signee(ch)
      expect(r.status).toBe(500)
      expect(await r.text()).toBe('')
    }
  })
})
