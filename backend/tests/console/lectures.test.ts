// Console Increase, contrat v1 : lectures d'akili-property contre la base locale
// (property_management, role prop_admin, RLS active).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { rawPool } from '../../src/config/database'
import { SanteV1, ClientsV1, ComptesV1, ActiviteV1 } from '../../src/console/contrat-v1'
import { lireSante, lireClients, lireComptes, lireActivite, CLIENT_AKILI } from '../../src/console/lectures'
import { noterConnexion, purgerJournal } from '../../src/activite/journal'

const JOUR = 86_400_000
const marque = randomUUID().slice(0, 8)
const SECRET_SCI = `SCI SECRET DUPONT ${marque}`
let tenantId = 0
let userId = 0
let sciId = 0

/** Les fixtures traversent la RLS comme le superadmin AKILI (contexte local). */
async function enSuperadmin<T>(f: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await rawPool.connect()
  try {
    await c.query('BEGIN')
    await c.query(`SELECT set_config('app.user_id', '0', true), set_config('app.user_role', 'superadmin', true), set_config('app.tenant_id', '0', true)`)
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

beforeAll(async () => {
  await enSuperadmin(async (c) => {
    tenantId = (await c.query(`INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id`, [`Client Temoin ${marque}`, `temoin-console-${marque}`])).rows[0].id
    sciId = (await c.query(`INSERT INTO sci (code, name, address, tenant_id, pennylane_company_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [`TMN-${marque}`, SECRET_SCI, `12 rue SECRET DUPONT ${marque}`, tenantId, `temoin-${marque}`])).rows[0].id
    userId = (await c.query(`INSERT INTO users (email, password_hash, first_name, last_name, role, tenant_id)
      VALUES ($1, '$2b$10$temoin', 'Temoin', $2, 'editor', $3) RETURNING id`, [`console.property.${marque}@temoin.invalid`, `Console ${marque}`, tenantId])).rows[0].id
    await c.query('INSERT INTO user_sci_permissions (user_id, sci_id) VALUES ($1, $2)', [userId, sciId])
    await c.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'update', 'sci', $2, $3)`,
      [userId, sciId, JSON.stringify({ name: SECRET_SCI, montant: 123456 })])
    await c.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES ($1, 'create', 'bail', 1)`, [userId])
    await c.query(`INSERT INTO audit_logs (user_id, action, entity_type) VALUES ($1, 'login', 'user')`, [userId])
  })
  await noterConnexion({ userId, moyen: 'mot_de_passe', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })
  await noterConnexion({ userId, moyen: 'microsoft', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' })
  // Hors fenetre : ni dans l'activite, et efface par la purge.
  await noterConnexion({ userId, moyen: 'autre', ua: null, maintenant: new Date(Date.now() - 40 * JOUR) })
})

afterAll(async () => {
  await enSuperadmin(async (c) => {
    await c.query('DELETE FROM journal_connexion WHERE user_id = $1', [userId])
    await c.query('DELETE FROM audit_logs WHERE user_id = $1', [userId])
    await c.query('DELETE FROM user_sci_permissions WHERE user_id = $1', [userId])
    await c.query('DELETE FROM users WHERE id = $1', [userId])
    await c.query('DELETE FROM sci WHERE id = $1', [sciId])
    await c.query('DELETE FROM tenants WHERE id = $1', [tenantId])
  })
  await rawPool.end()
})

describe("console v1 : lectures d'akili-property", () => {
  it('sante : contrat strict, application akili-property, null quand inconnu', async () => {
    const s = await lireSante()
    expect(SanteV1.safeParse(s).error?.issues ?? []).toEqual([])
    expect(s.application).toBe('akili-property')
    expect(s.base.ok).toBe(true)
    expect(s.crons).toEqual([])
    expect(s.sauvegarde).toBeNull()
  })

  it('sante : la version vient de APP_VERSION quand elle est posee', async () => {
    process.env.APP_VERSION = 'abc1234'
    try {
      expect((await lireSante()).version).toBe('abc1234')
    } finally {
      delete process.env.APP_VERSION
    }
  })

  it('clients : un client par tenant malgre la RLS, volumes et Pennylane du temoin', async () => {
    const c = await lireClients()
    expect(ClientsV1.safeParse(c).error?.issues ?? []).toEqual([])
    const t = c.clients.find((x) => x.id === String(tenantId))!
    expect(t).toBeDefined()
    expect(t.nom).toBe(`Client Temoin ${marque}`)
    expect(t.statut).toBe('actif')
    expect(t.volumes).toEqual({ comptesActifs: 1, comptesDejaConnectes: 1, dossiers: 1, heuresSaisies30j: null })
    expect(t.connecteurs.find((k) => k.type === 'pennylane')?.etat).toBe('actif')
    expect(t.derniereActivite).not.toBeNull()
    expect(Date.now() - Date.parse(t.derniereActivite!)).toBeLessThan(5 * 60_000)
    // Tous les tenants de la base, vus par le proprietaire des tables.
    const { rows } = await enSuperadmin((k) => k.query<{ n: string }>('SELECT count(*) AS n FROM tenants'))
    expect(c.clients.filter((x) => x.id !== CLIENT_AKILI.id).length).toBe(Number(rows[0].n))
  })

  it('comptes : les utilisateurs du tenant, Microsoft non lie, mot de passe', async () => {
    const k = await lireComptes(String(tenantId))
    expect(ComptesV1.safeParse(k).error?.issues ?? []).toEqual([])
    expect(k!.comptes).toHaveLength(1)
    const u = k!.comptes[0]
    expect(u).toMatchObject({ id: String(userId), nom: `Temoin Console ${marque}`, roles: ['editor'], statut: 'actif', motDePasse: true, microsoftLie: false, agendaRelie: null })
    expect(u.derniereConnexion).not.toBeNull()
    expect(await lireComptes('999999999')).toBeNull()
    expect(await lireComptes('abc')).toBeNull()
  })

  it('activite : connexions sur 30 jours, gestes comptes, aucun ecran', async () => {
    const a = await lireActivite(String(userId))
    expect(ActiviteV1.safeParse(a).error?.issues ?? []).toEqual([])
    expect(a!.connexions).toHaveLength(2)
    expect(a!.connexions.map((x) => x.moyen).sort()).toEqual(['microsoft', 'mot_de_passe'])
    expect(a!.connexions.find((x) => x.moyen === 'mot_de_passe')?.appareil).toBe('telephone')
    expect(a!.connexions.find((x) => x.moyen === 'microsoft')?.appareil).toBe('ordinateur')
    expect(a!.ecrans).toEqual([])
    expect(a!.actions.map((x) => [x.cle, x.nombre])).toEqual([['baux_locataires', 1], ['sci_biens', 1]])
    expect(Object.fromEntries(a!.etapes.map((e) => [e.cle, e.fait]))).toEqual({ connexion: true, microsoft: false, acces_sci: true, premier_geste: true })
    expect(await lireActivite('999999999')).toBeNull()
  })

  it('non-fuite : aucune reponse ne porte un nom, une adresse ou un montant de SCI', async () => {
    const tout = JSON.stringify([await lireSante(), await lireClients(), await lireComptes(String(tenantId)), await lireActivite(String(userId))])
    expect(tout).not.toContain('SECRET')
    expect(tout).not.toContain('DUPONT')
    expect(tout).not.toContain('123456')
    // Aucune SCI de la base, quelle qu'elle soit.
    const { rows } = await enSuperadmin((k) => k.query<{ name: string }>('SELECT name FROM sci'))
    const clientsEtComptes = JSON.stringify([await lireClients(), ...(await Promise.all((await lireClients()).clients.map((c) => lireComptes(c.id))))])
    for (const r of rows) if (r.name.trim().length > 3) expect(clientsEtComptes.includes(`"${r.name}"`), r.name).toBe(false)
  })

  it('purge : efface les connexions de plus de 30 jours', async () => {
    await purgerJournal()
    const { rows } = await rawPool.query<{ n: string }>('SELECT count(*) AS n FROM journal_connexion WHERE user_id = $1', [userId])
    expect(Number(rows[0].n)).toBe(2)
  })
})
