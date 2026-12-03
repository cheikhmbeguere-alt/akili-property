// Migration 027 : interrupteur tenants.connecteur_claude et tables OAuth du connecteur Claude.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { rawPool } from '../../src/config/database'

const SLUG = `test-connecteur-${Date.now()}`

afterAll(async () => {
  await rawPool.end()
})

describe('migration 027 connecteur Claude', () => {
  it("l'interrupteur vaut 'eteint' pour un tenant insere sans valeur, et refuse une valeur inconnue", async () => {
    // tenants est sous RLS forcee : on agit en superadmin, dans une transaction annulee.
    const c = await rawPool.connect()
    try {
      await c.query('BEGIN')
      await c.query("SELECT set_config('app.user_role', 'superadmin', true)")
      const { rows } = await c.query(
        'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id, connecteur_claude',
        ['Test connecteur', SLUG],
      )
      expect(rows[0].connecteur_claude).toBe('eteint')
      await c.query('SAVEPOINT avant')
      await expect(
        c.query("UPDATE tenants SET connecteur_claude = 'autre' WHERE id = $1", [rows[0].id]),
      ).rejects.toThrow(/check|contrainte/i)
      await c.query('ROLLBACK TO SAVEPOINT avant')
      await c.query("UPDATE tenants SET connecteur_claude = 'cabinet' WHERE id = $1", [rows[0].id])
      const apres = await c.query('SELECT connecteur_claude FROM tenants WHERE id = $1', [rows[0].id])
      expect(apres.rows[0].connecteur_claude).toBe('cabinet')
    } finally {
      await c.query('ROLLBACK')
      c.release()
    }
  })

  it("les 4 tables existent et le role applicatif peut lire, inserer, mettre a jour et supprimer", async () => {
    for (const t of ['oauth_clients', 'oauth_codes', 'oauth_jetons', 'mcp_confirmations']) {
      const { rows } = await rawPool.query(
        `SELECT has_table_privilege(current_user, $1, 'SELECT') AS s,
                has_table_privilege(current_user, $1, 'INSERT') AS i,
                has_table_privilege(current_user, $1, 'UPDATE') AS u,
                has_table_privilege(current_user, $1, 'DELETE') AS d`,
        [t],
      )
      expect(rows[0], t).toEqual({ s: true, i: true, u: true, d: true })
    }
  })

  it('oauth_jetons est indexe sur tenant_id (coupure d un client)', async () => {
    const { rows } = await rawPool.query(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'oauth_jetons' AND indexname = 'idx_oauth_jetons_tenant'`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].indexdef).toMatch(/\(tenant_id\)/)
  })
})

describe('migration 028 option Tous les clients', () => {
  const colonnes = async () =>
    (await rawPool.query(
      `SELECT table_name, is_nullable FROM information_schema.columns
        WHERE table_name IN ('oauth_codes', 'oauth_jetons') AND column_name = 'tenant_id' ORDER BY table_name`,
    )).rows

  it('tenant_id accepte NULL sur oauth_codes et oauth_jetons, et la migration se rejoue sans effet', async () => {
    const fichier = join(__dirname, '../../src/migrations/028_connecteur_tous_clients.sql')
    const base = process.env.DB_NAME || 'property_connecteur'
    for (let i = 0; i < 2; i++) execFileSync('psql', ['-d', base, '-v', 'ON_ERROR_STOP=1', '-q', '-1', '-f', fichier])
    expect(await colonnes()).toEqual([
      { table_name: 'oauth_codes', is_nullable: 'YES' },
      { table_name: 'oauth_jetons', is_nullable: 'YES' },
    ])
  })
})
