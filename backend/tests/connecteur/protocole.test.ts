// Protocole MCP sur /api/mcp : routeur monte seul, appelant simule (la resolution
// du jeton est testee avec contexte.ts).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { z } from 'zod'

vi.mock('../../src/connecteur/mcp/contexte', () => ({
  resoudreAppelant: vi.fn(async (jeton: string) => {
    if (jeton.startsWith('mauvais')) return null
    if (jeton.startsWith('revoque') && (globalThis as any).__revoque) return null
    const role = jeton.startsWith('viewer') ? 'viewer' : 'editor'
    return { userId: 1, email: 'a@b.fr', role, tenantId: 1, superadminReel: false }
  }),
  executer: vi.fn(async (_a: unknown, fn: () => Promise<unknown>) => fn()),
}))

import { executer } from '../../src/connecteur/mcp/contexte'
import mcpRoute from '../../src/connecteur/mcp/route'
import { enregistrer, viderRegistre } from '../../src/connecteur/mcp/outils'

let serveur: Server
let base = ''
let n = 0
const jeton = (p = 'editor') => `${p}-${Date.now()}-${n++}`

const rpc = (j: string | null, corps: unknown) =>
  fetch(base + '/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(j ? { authorization: `Bearer ${j}` } : {}) },
    body: typeof corps === 'string' ? corps : JSON.stringify(corps),
  })
const msg = (method: string, params?: unknown, id: number | undefined = 1) => ({ jsonrpc: '2.0', id, method, params })

beforeAll(async () => {
  const app = express()
  // Simule une requete sans IP (en-tete d'essai) : req.ip est un accesseur du prototype.
  app.use((req, _res, next) => {
    if (req.headers['x-sans-ip']) Object.defineProperty(req, 'ip', { value: undefined })
    next()
  })
  app.use('/api/mcp', mcpRoute)
  await new Promise<void>((ok) => { serveur = app.listen(0, '127.0.0.1', () => ok()) })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
})
afterAll(async () => { await new Promise((ok) => serveur.close(ok)) })
beforeEach(() => {
  viderRegistre()
  enregistrer({
    nom: 'lire_x', description: 'Lit x', lecture: true,
    schema: z.object({ id: z.number().int() }),
    executer: async (_a, args) => ({ contenu: { id: args.id } }),
  })
  enregistrer({
    nom: 'ecrire_x', description: 'Ecrit x', lecture: false,
    schema: z.object({ texte: z.string() }),
    executer: async (_a, args) => ({ contenu: { ok: args.texte } }),
  })
})

describe('MCP /api/mcp', () => {
  it('sans jeton : 401 avec WWW-Authenticate', async () => {
    const r = await rpc(null, msg('ping'))
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://akiliproperty.fr/.well-known/oauth-protected-resource/api/mcp"',
    )
    expect((await rpc('mauvais-1', msg('ping'))).status).toBe(401)
  })

  it('initialize renvoie la version', async () => {
    const r = await rpc(jeton(), msg('initialize', { protocolVersion: '2025-06-18' }))
    const j = await r.json()
    expect(j.result.protocolVersion).toBe('2025-06-18')
    expect(j.result.capabilities).toEqual({ tools: {} })
    expect(j.result.serverInfo.name).toBe('akiliproperty')
  })

  it('notification : 202 sans corps ; ping ; methode inconnue ; JSON invalide', async () => {
    const t = jeton()
    const n1 = await rpc(t, { jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(n1.status).toBe(202)
    expect(await n1.text()).toBe('')
    expect((await (await rpc(t, msg('ping'))).json()).result).toEqual({})
    expect((await (await rpc(t, msg('nimporte'))).json()).error.code).toBe(-32601)
    const p = await rpc(t, '{pas du json')
    expect((await p.json()).error.code).toBe(-32700)
    expect((await (await rpc(t, [msg('ping')])).json()).error.code).toBe(-32600)
  })

  it('GET : 405', async () => {
    const r = await fetch(base + '/api/mcp', { headers: { authorization: 'Bearer x' } })
    expect(r.status).toBe(405)
    expect((await fetch(base + '/api/mcp', { method: 'DELETE' })).status).toBe(405)
  })

  it('viewer ne voit que les outils lecture', async () => {
    const noms = async (t: string) =>
      (await (await rpc(t, msg('tools/list'))).json()).result.tools.map((o: any) => o.name).sort()
    expect(await noms(jeton('viewer'))).toEqual(['lire_x'])
    expect(await noms(jeton())).toEqual(['ecrire_x', 'lire_x'])
    const lis = (await (await rpc(jeton(), msg('tools/list'))).json()).result.tools
    const lire = lis.find((o: any) => o.name === 'lire_x')
    expect(lire.annotations).toEqual({ readOnlyHint: true, destructiveHint: false })
    expect(lire.inputSchema).toMatchObject({ type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] })
  })

  it('tools/call : succes, outil interdit au viewer, arguments invalides en francais', async () => {
    const ok = (await (await rpc(jeton(), msg('tools/call', { name: 'lire_x', arguments: { id: 3 } }))).json()).result
    expect(ok.isError).toBe(false)
    expect(ok.structuredContent).toEqual({ id: 3 })
    expect(JSON.parse(ok.content[0].text)).toEqual({ id: 3 })

    vi.mocked(executer).mockClear()
    const interdit = (await (await rpc(jeton('viewer'), msg('tools/call', { name: 'ecrire_x', arguments: { texte: 'a' } }))).json()).result
    expect(interdit.isError).toBe(true)
    expect(interdit.content[0].text).toBe('Outil inconnu : ecrire_x.')
    expect(executer).not.toHaveBeenCalledWith(expect.anything(), expect.anything())

    const bad = (await (await rpc(jeton(), msg('tools/call', { name: 'lire_x', arguments: { id: 'abc' } }))).json()).result
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toMatch(/^Arguments invalides\. id : /)
  })

  it('61e appel dans la minute : 429', async () => {
    const t = jeton()
    for (let i = 0; i < 60; i++) expect((await rpc(t, msg('ping'))).status).toBe(200)
    expect((await rpc(t, msg('ping'))).status).toBe(429)
    expect((await rpc(jeton(), msg('ping'))).status).toBe(200)
  })

  it('21e ecriture dans la minute : 429, les lectures passent encore', async () => {
    const t = jeton()
    const ecrire = () => rpc(t, msg('tools/call', { name: 'ecrire_x', arguments: { texte: 'a' } }))
    for (let i = 0; i < 20; i++) expect((await ecrire()).status).toBe(200)
    expect((await ecrire()).status).toBe(429)
    expect((await rpc(t, msg('tools/call', { name: 'lire_x', arguments: { id: 1 } }))).status).toBe(200)
  })

  it('sans IP : 400 (JSON-RPC), pas de seau partage', async () => {
    const r = await fetch(base + '/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sans-ip': '1', authorization: `Bearer ${jeton()}` },
      body: JSON.stringify(msg('ping')),
    })
    expect(r.status).toBe(400)
    expect((await r.json()).error.code).toBe(-32600)
  })

  it('301 faux jetons depuis une IP : 429 ; un jeton valide recent passe encore, un inconnu non', async () => {
    const connu = jeton()
    const revoque = jeton('revoque')
    expect((await rpc(connu, msg('ping'))).status).toBe(200)
    expect((await rpc(revoque, msg('ping'))).status).toBe(200)
    for (let i = 0; i < 5; i++) expect((await rpc(`mauvais-${i}`, msg('ping'))).status).toBe(401)
    for (let i = 0; i < 300; i++) await rpc(`mauvais-x${i}`, msg('ping'))
    expect((await rpc('mauvais-final', msg('ping'))).status).toBe(429)
    // plafond atteint : le jeton valide dans la minute passe, un jeton jamais vu non
    expect((await rpc(connu, msg('ping'))).status).toBe(200)
    expect((await rpc(jeton(), msg('ping'))).status).toBe(429)
    // jeton en cache mais revoque : la resolution tourne toujours, donc 401
    ;(globalThis as any).__revoque = true
    try {
      expect((await rpc(revoque, msg('ping'))).status).toBe(401)
    } finally {
      delete (globalThis as any).__revoque
    }
  })
})
