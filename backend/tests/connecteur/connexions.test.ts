// Connecteur Claude : interrupteur et applications connectees (HTTP reel).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import { rawPool } from '../../src/config/database'
import connexionsRoutes from '../../src/connecteur/connexions.routes'
import { resoudreAppelant } from '../../src/connecteur/mcp/contexte'
import { verifierAcces, renouveler } from '../../src/connecteur/oauth/service'
import { createHash, randomBytes } from 'node:crypto'
import { emettreCode, echangerCode } from '../../src/connecteur/oauth/service'
import { RESSOURCE } from '../../src/connecteur/oauth/config'
import { nettoyer, creerTenant, creerCompte, inscrire, RETOUR, enSuperadmin } from './fixtures'

const MARQUE = 'test-connexions'
let serveur: Server
let base = ''
let tA = 0, tB = 0, clientId = ''
let edA = 0, edB = 0, sup = 0, adA = 0

const jwtAppli = (id: number) => jwt.sign({ userId: id }, process.env.JWT_SECRET!, { expiresIn: '1h' })
const appel = (id: number, methode: string, chemin: string, corps?: unknown) =>
  fetch(`${base}/api/connecteur${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwtAppli(id)}` },
    body: corps ? JSON.stringify(corps) : undefined,
  })

async function connecter(userId: number, tenantId: number | null) {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const code = await emettreCode({ clientId, userId, tenantId, redirectUri: RETOUR, codeChallenge: challenge, resource: RESSOURCE })
  return echangerCode({ code, clientId, redirectUri: RETOUR, codeVerifier: verifier, resource: RESSOURCE })
}
const refuse = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as any).code ?? 'erreur')
const mode = async (id: number) => (await enSuperadmin((c) => c.query('SELECT connecteur_claude m FROM tenants WHERE id=$1', [id]))).rows[0].m

beforeAll(async () => {
  await nettoyer(MARQUE)
  const app = express()
  app.use(express.json())
  app.use('/api/connecteur', connexionsRoutes)
  await new Promise<void>((ok) => { serveur = app.listen(0, '127.0.0.1', () => ok()) })
  base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
  tA = await creerTenant(MARQUE, 'a')
  tB = await creerTenant(MARQUE, 'b')
  edA = await creerCompte(MARQUE, 'edA', 'editor', tA)
  edB = await creerCompte(MARQUE, 'edB', 'editor', tB)
  adA = await creerCompte(MARQUE, 'adA', 'admin', tA)
  sup = await creerCompte(MARQUE, 'sup', 'superadmin', null)
  clientId = await inscrire(MARQUE)
})
afterAll(async () => {
  await nettoyer(MARQUE)
  await new Promise((ok) => serveur.close(ok))
})

describe('interrupteur et applications connectees', () => {
  it('editeur ne change pas l interrupteur', async () => {
    const r = await appel(edA, 'PUT', `/tenants/${tA}`, { mode: 'eteint' })
    expect(r.status).toBe(403)
    expect(await mode(tA)).toBe('client')
  })

  it('un admin du client ne change pas son interrupteur ni ne voit les connexions', async () => {
    expect((await appel(adA, 'PUT', `/tenants/${tA}`, { mode: 'eteint' })).status).toBe(403)
    expect((await appel(adA, 'GET', `/tenants/${tA}/connexions`)).status).toBe(403)
    expect((await appel(adA, 'DELETE', `/tenants/${tA}/connexions`)).status).toBe(403)
    expect(await mode(tA)).toBe('client')
  })

  it('refuse un mode inconnu', async () => {
    expect((await appel(sup, 'PUT', `/tenants/${tA}`, { mode: 'nimporte' })).status).toBe(400)
  })

  it('passer a eteint revoque les jetons', async () => {
    const j = await connecter(edB, tB)
    expect(await verifierAcces(j.access_token)).not.toBeNull()
    const r = await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'eteint' })
    expect(r.status).toBe(200)
    expect(await mode(tB)).toBe('eteint')
    expect(await verifierAcces(j.access_token)).toBeNull()
    expect(await refuse(renouveler({ refreshToken: j.refresh_token, clientId }))).toBe('invalid_grant')
    // Rallumer ne restaure pas l'ancienne connexion.
    await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'client' })
    expect(await mode(tB)).toBe('client')
    expect(await verifierAcces(j.access_token)).toBeNull()
    expect(await resoudreAppelant(j.access_token)).toBeNull()
  })

  it('couper sa connexion : jeton refuse ensuite', async () => {
    const j = await connecter(edA, tA)
    const liste = await (await appel(edA, 'GET', '/mes-connexions')).json()
    expect(liste).toHaveLength(1)
    expect(liste[0]).toMatchObject({ tenant: expect.stringContaining(MARQUE) })
    expect((await appel(edA, 'DELETE', `/mes-connexions/${liste[0].famille}`)).status).toBe(200)
    expect(await verifierAcces(j.access_token)).toBeNull()
    expect(await refuse(renouveler({ refreshToken: j.refresh_token, clientId }))).toBe('invalid_grant')
    expect(await (await appel(edA, 'GET', '/mes-connexions')).json()).toHaveLength(0)
  })

  it('editeur ne voit pas les connexions d un autre', async () => {
    await connecter(edA, tA)
    expect(await (await appel(edB, 'GET', '/mes-connexions')).json()).toHaveLength(0)
    const famille = (await (await appel(edA, 'GET', '/mes-connexions')).json())[0].famille
    expect((await appel(edB, 'DELETE', `/mes-connexions/${famille}`)).status).toBe(404)
    expect(await (await appel(edA, 'GET', '/mes-connexions')).json()).toHaveLength(1)
    expect((await appel(edA, 'GET', `/tenants/${tA}/connexions`)).status).toBe(403)
    expect((await appel(edA, 'DELETE', `/tenants/${tA}/connexions`)).status).toBe(403)
  })

  it('eteindre invalide un code d autorisation en attente', async () => {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const code = await emettreCode({ clientId, userId: edB, tenantId: tB, redirectUri: RETOUR, codeChallenge: challenge, resource: RESSOURCE })
    await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'eteint' })
    expect(await refuse(echangerCode({ code, clientId, redirectUri: RETOUR, codeVerifier: verifier, resource: RESSOURCE }))).toBe('invalid_grant')
    await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'client' })
  })

  it('passer de client a cabinet revoque les jetons des non superadmins, garde ceux du superadmin', async () => {
    const ed = await connecter(edB, tB)
    const sa = await connecter(sup, tB)
    const verifierCode = randomBytes(32).toString('base64url')
    const code = await emettreCode({
      clientId, userId: edB, tenantId: tB, redirectUri: RETOUR, resource: RESSOURCE,
      codeChallenge: createHash('sha256').update(verifierCode).digest('base64url'),
    })
    expect((await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'cabinet' })).status).toBe(200)
    expect(await mode(tB)).toBe('cabinet')
    expect(await verifierAcces(ed.access_token)).toBeNull()
    expect(await refuse(renouveler({ refreshToken: ed.refresh_token, clientId }))).toBe('invalid_grant')
    expect(await refuse(echangerCode({ code, clientId, redirectUri: RETOUR, codeVerifier: verifierCode, resource: RESSOURCE }))).toBe('invalid_grant')
    // Repasser en client ne restaure pas l'ancienne connexion de l'editeur.
    await appel(sup, 'PUT', `/tenants/${tB}`, { mode: 'client' })
    expect(await resoudreAppelant(ed.access_token)).toBeNull()
    // Le superadmin garde la sienne.
    expect(await resoudreAppelant(sa.access_token)).not.toBeNull()
    expect(await refuse(renouveler({ refreshToken: sa.refresh_token, clientId }))).toBe('ok')
  })

  it('le superadmin voit et coupe les connexions d un client', async () => {
    await connecter(edA, tA)
    const l = await (await appel(sup, 'GET', `/tenants/${tA}/connexions`)).json()
    expect(l.length).toBeGreaterThan(0)
    expect((await appel(sup, 'DELETE', `/tenants/${tA}/connexions`)).status).toBe(200)
    expect(await (await appel(sup, 'GET', `/tenants/${tA}/connexions`)).json()).toHaveLength(0)
  })
})

describe('option Tous les clients (spec § 14)', () => {
  it('mes-connexions : la connexion « tous » est listee avec tous_clients, et se coupe', async () => {
    const j = await connecter(sup, null)
    const liste = await (await appel(sup, 'GET', '/mes-connexions')).json()
    const tous = liste.filter((c: any) => c.tous_clients)
    expect(tous).toHaveLength(1)
    expect(tous[0].tenant).toBeNull()
    expect(liste.filter((c: any) => !c.tous_clients).every((c: any) => c.tous_clients === false)).toBe(true)
    expect((await appel(sup, 'DELETE', `/mes-connexions/${tous[0].famille}`)).status).toBe(200)
    expect(await verifierAcces(j.access_token)).toBeNull()
  })

  it('eteindre ou couper un client ne touche pas une connexion « tous »', async () => {
    const j = await connecter(sup, null)
    await appel(sup, 'PUT', `/tenants/${tA}`, { mode: 'eteint' })
    expect((await appel(sup, 'DELETE', `/tenants/${tA}/connexions`)).status).toBe(200)
    await appel(sup, 'PUT', `/tenants/${tA}`, { mode: 'client' })
    expect(await verifierAcces(j.access_token)).toMatchObject({ userId: sup, tenantId: null })
    // Elle n'apparait pas parmi les connexions d'un client.
    const duClient = await (await appel(sup, 'GET', `/tenants/${tA}/connexions`)).json()
    expect(duClient.some((c: any) => c.user_id === sup && c.tenant_id === null)).toBe(false)
  })
})
