// Outils d'ecriture du connecteur Claude : paniers 1 et 2 seulement, apercu
// puis confirmation a usage unique, champs interdits refuses par leur nom,
// trace « via Claude ». RLS reelle sur la base property_connecteur.
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 2, § 7, § 13.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rawPool } from '../../src/config/database'
import { executer, type Appelant } from '../../src/connecteur/mcp/contexte'
import { outil } from '../../src/connecteur/mcp/outils'
import { traiterMessage } from '../../src/connecteur/mcp/protocole'
import { enregistrerOutilsLecture } from '../../src/connecteur/mcp/outils-lecture'
import { enregistrerOutilsEcriture } from '../../src/connecteur/mcp/outils-ecriture'
import {
  enSuperadmin, nettoyer, creerTenant, creerSciImmeuble, creerLot, creerLocataire,
  creerCompte, inscrire, appelantReel,
} from './fixtures'

const M = 'test-outils-ecriture'
const MESSAGE = 'Rien n’est enregistré. Rappeler avec confirmation pour valider.'

const t = { A: 0, B: 0 }
const id = {
  sciA: 0, immA: 0, lotOccupe: 0, lotVide: 0, lotB: 0, locA: 0, bailA: 0, adminA: 0,
  lotDates: 0, lotLibre: 0, bailEchu: 0, bailY: 0, immA2: 0, bailZ: 0, immSansSci: 0,
  sciB: 0, immB: 0, superadmin: 0,
}
let clientIdOAuth = ''
let tous: Appelant
let aA: Appelant
let aA2: Appelant
let viewer: Appelant
let editeur: Appelant

async function appeler(a: Appelant, nom: string, args: unknown = {}) {
  const o = outil(nom)
  if (!o) throw new Error(`outil absent : ${nom}`)
  return executer(a, () => o.executer(a, o.schema.parse(args)))
}

/** Premier appel (apercu) puis second avec la confirmation rendue. */
async function confirmer(a: Appelant, nom: string, args: Record<string, unknown>) {
  const p = await appeler(a, nom, args)
  expect(p.erreur, JSON.stringify(p)).toBeUndefined()
  const jeton = (p.contenu as any).confirmation
  return { apercu: p, ecrit: await appeler(a, nom, { ...args, confirmation: jeton }), jeton }
}

const appelRpc = (a: Appelant, name: string, args: unknown) =>
  traiterMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, a) as Promise<any>

const nb = async (sql: string, p: unknown[]) =>
  Number((await enSuperadmin((c) => c.query(sql, p))).rows[0].n)

const bailNeuf = (suffixe: string, extra: Record<string, unknown> = {}) => ({
  code: `${M}-Bail-${suffixe}`, lot_id: id.lotVide, locataire_id: id.locA,
  start_date: '2026-01-01', loyer_ht: 1000, charges_ht: 100, ...extra,
})

beforeAll(async () => {
  await nettoyer(M)
  t.A = await creerTenant(M, 'A')
  t.B = await creerTenant(M, 'B')
  const a = await creerSciImmeuble(M, 'A', t.A)
  const b = await creerSciImmeuble(M, 'B', t.B)
  id.sciA = a.sci
  id.immA = a.immeuble
  id.lotOccupe = await creerLot(a.immeuble, 'L1', 'Lot occupe', 50, 'bureau')
  id.lotVide = await creerLot(a.immeuble, 'L2', 'Lot vide', 0, null)
  id.lotB = await creerLot(b.immeuble, 'L1', 'Lot B', 40, 'bureau')
  id.sciB = b.sci
  id.immB = b.immeuble
  id.locA = await creerLocataire(M, 'Dupont', t.A, null)
  id.bailA = await enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO baux (code, lot_id, locataire_id, start_date, loyer_ht, charges_ht, status,
                         budget_charges_annuel, solde_reprise, solde_reprise_date, loyer_reprise)
       VALUES ($1, $2, $3, '2020-01-01', 1000, 100, 'actif', 1200, 300, '2025-12-31', 950) RETURNING id`,
      [`${M}-Bail-A`, id.lotOccupe, id.locA],
    )
    return r.rows[0].id
  })
  // Lot a deux baux actifs : X echu (2020-2022), Y en cours depuis 2024.
  id.lotDates = await creerLot(a.immeuble, 'L3', 'Lot dates', 60, 'bureau')
  id.lotLibre = await creerLot(a.immeuble, 'L4', 'Lot libre', 20, 'parking')
  const insererBail = (code: string, lot: number, debut: string, fin: string | null) => enSuperadmin(async (c) =>
    (await c.query<{ id: number }>(
      `INSERT INTO baux (code, lot_id, locataire_id, start_date, end_date, loyer_ht, status)
       VALUES ($1, $2, $3, $4, $5, 800, 'actif') RETURNING id`, [`${M}-${code}`, lot, id.locA, debut, fin])).rows[0].id)
  id.bailEchu = await insererBail('Bail-X', id.lotDates, '2020-01-01', '2022-12-31')
  id.bailY = await insererBail('Bail-Y', id.lotDates, '2024-01-01', null)
  // Une seconde SCI du client A, hors des droits de l'editeur.
  const a2 = await creerSciImmeuble(M, 'A2', t.A)
  id.immA2 = a2.immeuble
  const lotA2 = await creerLot(a2.immeuble, 'L1', 'Lot A2', 30, 'bureau')
  id.bailZ = await insererBail('Bail-Z', lotA2, '2024-01-01', null)
  // Un immeuble du client sans SCI.
  id.immSansSci = await enSuperadmin(async (c) => (await c.query<{ id: number }>(
    `INSERT INTO immeubles (code, name, address, tenant_id) VALUES ($1, 'Sans SCI', '3 rue du Test', $2) RETURNING id`,
    [`${M}-SansSci`, t.A])).rows[0].id)

  id.adminA = await creerCompte(M, 'admin-a', 'admin', t.A)
  const admin2 = await creerCompte(M, 'admin-a2', 'admin', t.A)
  const lecteur = await creerCompte(M, 'viewer-a', 'viewer', t.A)
  const clientId = await inscrire(M)
  aA = await appelantReel(clientId, id.adminA, t.A)
  aA2 = await appelantReel(clientId, admin2, t.A)
  viewer = await appelantReel(clientId, lecteur, t.A)
  const ed = await creerCompte(M, 'editeur-a', 'editor', t.A)
  await rawPool.query(`INSERT INTO user_sci_permissions (user_id, sci_id) VALUES ($1, $2)`, [ed, id.sciA])
  editeur = await appelantReel(clientId, ed, t.A)
  clientIdOAuth = clientId
  id.superadmin = await creerCompte(M, 'superadmin', 'superadmin', null)
  tous = await appelantReel(clientId, id.superadmin, null)
  enregistrerOutilsLecture()
  enregistrerOutilsEcriture()
})

afterAll(async () => {
  await nettoyer(M)
  await rawPool.end()
})

describe.sequential('paniers', () => {
  it('tools/list ne contient aucun outil hors des paniers 1 et 2', async () => {
    enregistrerOutilsEcriture() // idempotent
    const r = await traiterMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, aA)
    const noms = (r!.result as any).tools.map((o: any) => o.name).sort()
    expect(noms).toEqual([
      'completer_bail', 'completer_locataire', 'completer_lot', 'creer_bail', 'creer_immeuble',
      'creer_locataire', 'creer_lot', 'elements_manquants', 'encaissements', 'etat_locatif',
      'impayes', 'indexations_a_venir', 'modifier_bail', 'rechercher',
    ])
    for (const o of (r!.result as any).tools) expect(o.description).not.toContain('—')
    const bail = (r!.result as any).tools.find((o: any) => o.name === 'creer_bail')
    expect(bail.inputSchema.additionalProperties).toBe(false)
    expect(bail.annotations.readOnlyHint).toBe(false)
    expect(bail.annotations.destructiveHint).toBe(false)
    expect((r!.result as any).tools.find((o: any) => o.name === 'modifier_bail').annotations.destructiveHint).toBe(true)
    for (const interdit of ['status', 'solde_reprise', 'solde_reprise_date', 'loyer_reprise', 'depot_garantie_received_date', 'user_id', 'tenant_id', 'role']) {
      expect(Object.keys(bail.inputSchema.properties)).not.toContain(interdit)
    }
  })

  it('viewer : tools/call creer_lot refuse', async () => {
    const r = await appelRpc(viewer, 'creer_lot', { immeuble_id: id.immA, code: `${M}-LV`, surface: 10 })
    expect(r.result.isError).toBe(true)
    // Defense en profondeur : meme appele directement, l'outil refuse un viewer.
    const d = await appeler(viewer, 'creer_lot', { immeuble_id: id.immA, code: `${M}-LV`, surface: 10 })
    expect(d.erreur).toMatch(/lecture seule/)
    expect(await nb(`SELECT count(*) n FROM lots WHERE code = $1`, [`${M}-LV`])).toBe(0)
    expect(await nb(`SELECT count(*) n FROM mcp_confirmations WHERE user_id = $1`, [viewer.userId])).toBe(0)
  })

  it('creer_bail refuse solde_reprise', async () => {
    const r = await appelRpc(aA, 'creer_bail', bailNeuf('Rep', { solde_reprise: 500 }))
    expect(r.result.isError).toBe(true)
    expect(r.result.content[0].text).toContain('solde_reprise')
    for (const champ of ['status', 'solde_reprise_date', 'loyer_reprise', 'depot_garantie_received_date', 'user_id', 'tenant_id']) {
      const x = await appelRpc(aA, 'creer_bail', bailNeuf('Rep', { [champ]: champ === 'status' ? 'actif' : 1 }))
      expect(x.result.isError, champ).toBe(true)
      expect(x.result.content[0].text, champ).toContain(champ)
    }
  })

  it('modifier_bail refuse status', async () => {
    const r = await appelRpc(aA, 'modifier_bail', { bail_id: id.bailA, status: 'termine' })
    expect(r.result.isError).toBe(true)
    expect(r.result.content[0].text).toContain('status')
  })

  it('completer_bail refuse un champ du panier 2', async () => {
    const r = await appelRpc(aA, 'completer_bail', { bail_id: id.bailA, loyer_ht: 2000 })
    expect(r.result.isError).toBe(true)
    expect(r.result.content[0].text).toContain('loyer_ht')
  })
})

describe.sequential('apercu et confirmation', () => {
  it('sans confirmation : rien en base', async () => {
    const r = await appeler(aA, 'creer_bail', bailNeuf('Neuf'))
    expect(r.erreur).toBeUndefined()
    const c = r.contenu as any
    expect(c.message).toBe(MESSAGE)
    expect(typeof c.confirmation).toBe('string')
    expect(c.confirmation.length).toBeGreaterThanOrEqual(43)
    expect(c.apercu).toBeTruthy()
    expect(await nb(`SELECT count(*) n FROM baux WHERE code = $1`, [`${M}-Bail-Neuf`])).toBe(0)
    // Seule l'empreinte du jeton est stockee.
    expect(await nb(`SELECT count(*) n FROM mcp_confirmations WHERE empreinte = $1`, [c.confirmation])).toBe(0)
  })

  it('confirmation : ecrit et trace mcp:creer_bail via claude', async () => {
    const { ecrit } = await confirmer(aA, 'creer_bail', bailNeuf('Neuf'))
    expect(ecrit.erreur).toBeUndefined()
    const b = await enSuperadmin((c) => c.query(`SELECT id, status, solde_reprise FROM baux WHERE code = $1`, [`${M}-Bail-Neuf`]))
    expect(b.rows).toHaveLength(1)
    expect(b.rows[0].status).toBe('actif')
    const log = await rawPool.query(
      `SELECT user_id, entity_type, entity_id, details FROM audit_logs WHERE action = 'mcp:creer_bail' AND entity_id = $1`,
      [b.rows[0].id],
    )
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0]).toMatchObject({ user_id: id.adminA, entity_type: 'bail', details: { via: 'claude', superadmin: false } })
    // La ligne du controleur est aussi la.
    expect(await nb(`SELECT count(*) n FROM audit_logs WHERE action = 'create' AND entity_type = 'bail' AND entity_id = $1`, [b.rows[0].id])).toBe(1)
  })

  it('confirmation refusee si arguments changes', async () => {
    const p = await appeler(aA, 'creer_locataire', { code: `${M}-Loc-Chg`, type: 'particulier', first_name: 'Anne', last_name: 'Martin' })
    const r = await appeler(aA, 'creer_locataire', {
      code: `${M}-Loc-Chg`, type: 'particulier', first_name: 'Anne', last_name: 'Martine', confirmation: (p.contenu as any).confirmation,
    })
    expect(r.erreur).toMatch(/confirmation/i)
    expect(await nb(`SELECT count(*) n FROM locataires WHERE code = $1`, [`${M}-Loc-Chg`])).toBe(0)
  })

  it('confirmation reutilisee : refus', async () => {
    const args = { code: `${M}-Loc-Reu`, type: 'particulier', first_name: 'Paul', last_name: 'Reutil' }
    const { ecrit, jeton } = await confirmer(aA, 'creer_locataire', args)
    expect(ecrit.erreur).toBeUndefined()
    const encore = await appeler(aA, 'creer_locataire', { ...args, confirmation: jeton })
    expect(encore.erreur).toMatch(/confirmation/i)
    expect(await nb(`SELECT count(*) n FROM locataires WHERE code = $1`, [`${M}-Loc-Reu`])).toBe(1)
  })

  it('confirmation d un autre utilisateur : refus', async () => {
    const args = { code: `${M}-Loc-Aut`, type: 'particulier', first_name: 'Lea', last_name: 'Autre' }
    const p = await appeler(aA, 'creer_locataire', args)
    const r = await appeler(aA2, 'creer_locataire', { ...args, confirmation: (p.contenu as any).confirmation })
    expect(r.erreur).toMatch(/confirmation/i)
    expect(await nb(`SELECT count(*) n FROM locataires WHERE code = $1`, [`${M}-Loc-Aut`])).toBe(0)
  })

  it('confirmation d un autre outil ou expiree : refus', async () => {
    // Memes arguments, autre outil : le jeton de modifier_bail ne vaut pas pour completer_bail.
    const argsBail = { bail_id: id.bailA, taxe_fonciere_annuelle: 900 }
    const pb = await appeler(aA, 'modifier_bail', argsBail)
    const autre = await appeler(aA, 'completer_bail', { ...argsBail, confirmation: (pb.contenu as any).confirmation })
    expect(autre.erreur).toMatch(/confirmation/i)
    expect(await nb(`SELECT count(*) n FROM baux WHERE id = $1 AND taxe_fonciere_annuelle IS NULL`, [id.bailA])).toBe(1)

    const args = { lot_id: id.lotVide, type: 'commerce' }
    const p = await appeler(aA, 'completer_lot', args)
    const jeton = (p.contenu as any).confirmation
    await rawPool.query(`UPDATE mcp_confirmations SET expire_le = now() - interval '1 second' WHERE user_id = $1 AND outil = 'completer_lot'`, [aA.userId])
    const r = await appeler(aA, 'completer_lot', { ...args, confirmation: jeton })
    expect(r.erreur).toMatch(/confirmation/i)
    expect(await nb(`SELECT count(*) n FROM lots WHERE id = $1 AND type IS NOT NULL`, [id.lotVide])).toBe(0)
  })

  it('confirmation inventee : refus', async () => {
    const r = await appeler(aA, 'completer_lot', { lot_id: id.lotVide, type: 'commerce', confirmation: 'x'.repeat(43) })
    expect(r.erreur).toMatch(/confirmation/i)
  })
})

describe.sequential('creer', () => {
  it('creer_bail chevauchant un bail actif : refus', async () => {
    const avant = await nb(`SELECT count(*) n FROM mcp_confirmations WHERE user_id = $1`, [aA.userId])
    const r = await appeler(aA, 'creer_bail', bailNeuf('Chev', { lot_id: id.lotOccupe, start_date: '2026-06-01' }))
    expect(r.erreur).toMatch(/bail actif/)
    // Aucune confirmation n'est delivree pour une ecriture refusee.
    expect(await nb(`SELECT count(*) n FROM mcp_confirmations WHERE user_id = $1`, [aA.userId])).toBe(avant)
  })

  it('creer_bail sur un lot d un autre client : introuvable', async () => {
    const r = await appeler(aA, 'creer_bail', bailNeuf('B', { lot_id: id.lotB }))
    expect(r.erreur).toMatch(/[Ii]ntrouvable/)
  })

  it('creer_immeuble puis creer_lot, traces', async () => {
    const im = await confirmer(aA, 'creer_immeuble', { sci_id: id.sciA, code: `${M}-Imm2`, name: 'Immeuble deux', address: '2 rue du Test', city: 'Paris' })
    expect(im.ecrit.erreur).toBeUndefined()
    const immId = (im.ecrit.contenu as any).immeuble.id
    expect(await nb(`SELECT count(*) n FROM sci_immeuble WHERE immeuble_id = $1 AND sci_id = $2`, [immId, id.sciA])).toBe(1)
    const lot = await confirmer(aA, 'creer_lot', { immeuble_id: immId, code: 'N1', name: 'Neuf', surface: 30, type: 'bureau' })
    expect(lot.ecrit.erreur).toBeUndefined()
    const lotId = (lot.ecrit.contenu as any).lot.id
    expect(await nb(`SELECT count(*) n FROM audit_logs WHERE action = 'mcp:creer_immeuble' AND entity_id = $1 AND details->>'via' = 'claude'`, [immId])).toBe(1)
    expect(await nb(`SELECT count(*) n FROM audit_logs WHERE action = 'mcp:creer_lot' AND entity_id = $1 AND details->>'via' = 'claude'`, [lotId])).toBe(1)
  })

  it('creer_locataire : homonyme signale dans l apercu', async () => {
    const r = await appeler(aA, 'creer_locataire', { code: `${M}-Loc-Hom`, type: 'particulier', first_name: 'jean', last_name: 'DUPONT' })
    expect(r.erreur).toBeUndefined()
    expect((r.contenu as any).avertissement).toMatch(/homonyme/i)
  })
})

describe.sequential('completer', () => {
  it('completer_bail refuse un champ deja rempli', async () => {
    const r = await appeler(aA, 'completer_bail', { bail_id: id.bailA, budget_charges_annuel: 1500 })
    expect(r.erreur).toMatch(/déjà rempli, utilisez modifier_bail/)
    expect(r.erreur).toContain('budget_charges_annuel')
  })

  it('completer_bail remplit un champ vide sans toucher la reprise', async () => {
    const { ecrit } = await confirmer(aA, 'completer_bail', { bail_id: id.bailA, last_indexation_date: '2025-01-15', taxe_fonciere_annuelle: 900 })
    expect(ecrit.erreur).toBeUndefined()
    const b = (await enSuperadmin((c) => c.query(
      `SELECT to_char(last_indexation_date, 'YYYY-MM-DD') d, taxe_fonciere_annuelle::float t, loyer_reprise::float lr,
              to_char(solde_reprise_date, 'YYYY-MM-DD') srd, solde_reprise::float sr, budget_charges_annuel::float bc, status
         FROM baux WHERE id = $1`, [id.bailA]))).rows[0]
    expect(b).toEqual({ d: '2025-01-15', t: 900, lr: 950, srd: '2025-12-31', sr: 300, bc: 1200, status: 'actif' })
    expect(await nb(`SELECT count(*) n FROM audit_logs WHERE action = 'mcp:completer_bail' AND entity_id = $1`, [id.bailA])).toBe(1)
  })

  it('completer_lot : surface a 0 comptee vide, type rempli refuse', async () => {
    const { ecrit } = await confirmer(aA, 'completer_lot', { lot_id: id.lotVide, surface: 42 })
    expect(ecrit.erreur).toBeUndefined()
    expect(await nb(`SELECT count(*) n FROM lots WHERE id = $1 AND surface = 42`, [id.lotVide])).toBe(1)
    const r = await appeler(aA, 'completer_lot', { lot_id: id.lotOccupe, type: 'commerce' })
    expect(r.erreur).toMatch(/déjà rempli/)
  })

  it('completer_locataire remplit l e-mail vide', async () => {
    const { ecrit } = await confirmer(aA, 'completer_locataire', { locataire_id: id.locA, email: 'dupont@exemple.fr' })
    expect(ecrit.erreur).toBeUndefined()
    expect(await nb(`SELECT count(*) n FROM locataires WHERE id = $1 AND email = 'dupont@exemple.fr'`, [id.locA])).toBe(1)
    const r = await appeler(aA, 'completer_locataire', { locataire_id: id.locA, email: 'autre@exemple.fr' })
    expect(r.erreur).toMatch(/déjà rempli/)
  })
})

describe.sequential('modifier_bail', () => {
  it('modifier_bail refuse une end_date passee', async () => {
    const r = await appeler(aA, 'modifier_bail', { bail_id: id.bailA, end_date: '2020-12-31' })
    expect(r.erreur).toMatch(/postérieure à aujourd/)
    const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
    const r2 = await appeler(aA, 'modifier_bail', { bail_id: id.bailA, end_date: auj })
    expect(r2.erreur).toMatch(/postérieure à aujourd/)
  })

  it('apercu avant/apres puis ecriture, reprise et statut intacts', async () => {
    const { apercu, ecrit } = await confirmer(aA, 'modifier_bail', { bail_id: id.bailA, loyer_ht: 1100, end_date: '2035-12-31' })
    expect((apercu.contenu as any).apercu).toEqual({
      client: `Client A ${M}`,
      bail: `${M}-Bail-A`,
      changements: [
        { champ: 'loyer_ht', avant: 1000, apres: 1100 },
        { champ: 'end_date', avant: null, apres: '2035-12-31' },
      ],
    })
    expect(ecrit.erreur).toBeUndefined()
    const b = (await enSuperadmin((c) => c.query(
      `SELECT loyer_ht::float l, to_char(end_date, 'YYYY-MM-DD') e, loyer_reprise::float lr,
              to_char(solde_reprise_date, 'YYYY-MM-DD') srd, status FROM baux WHERE id = $1`, [id.bailA]))).rows[0]
    expect(b).toEqual({ l: 1100, e: '2035-12-31', lr: 950, srd: '2025-12-31', status: 'actif' })
    const log = await rawPool.query(`SELECT details FROM audit_logs WHERE action = 'mcp:modifier_bail' AND entity_id = $1`, [id.bailA])
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0].details).toEqual({ via: 'claude', superadmin: false })
  })

  it('sans changement : refus', async () => {
    const r = await appeler(aA, 'modifier_bail', { bail_id: id.bailA, loyer_ht: 1100 })
    expect(r.erreur).toMatch(/[Aa]ucun changement/)
  })

  it('bail d un autre client : introuvable', async () => {
    const bB = await enSuperadmin(async (c) => {
      const loc = await c.query<{ id: number }>(
        `INSERT INTO locataires (code, type, company_name, tenant_id) VALUES ($1, 'entreprise', 'B SA', $2) RETURNING id`, [`${M}-LocB`, t.B])
      return (await c.query<{ id: number }>(
        `INSERT INTO baux (code, lot_id, locataire_id, start_date, loyer_ht, status) VALUES ($1, $2, $3, '2020-01-01', 500, 'actif') RETURNING id`,
        [`${M}-Bail-B`, id.lotB, loc.rows[0].id])).rows[0].id
    })
    const r = await appeler(aA, 'modifier_bail', { bail_id: bB, loyer_ht: 1 })
    expect(r.erreur).toMatch(/[Ii]ntrouvable/)
  })
})

describe.sequential('fix round 1', () => {
  it('modifier_bail : la date de fin d un bail deja echu ne se change pas', async () => {
    const r = await appeler(aA, 'modifier_bail', { bail_id: id.bailEchu, end_date: '2035-12-31' })
    expect(r.erreur).toMatch(/arrivé à son terme le 2022-12-31/)
    expect(r.erreur).toMatch(/écran/)
    // Fin actuelle future et nouvelle fin future : accepte.
    const ok = await appeler(aA, 'modifier_bail', { bail_id: id.bailA, end_date: '2036-06-30' })
    expect(ok.erreur).toBeUndefined()
  })

  it('apercu perime : bail modifie a l ecran entre apercu et confirmation', async () => {
    const args = { bail_id: id.bailY, loyer_ht: 2000 }
    const p = await appeler(aA, 'modifier_bail', args)
    const jeton = (p.contenu as any).confirmation
    await enSuperadmin((c) => c.query(`UPDATE baux SET loyer_ht = 1500 WHERE id = $1`, [id.bailY]))
    const r = await appeler(aA, 'modifier_bail', { ...args, confirmation: jeton })
    expect(r.erreur).toBe('Le bail a changé depuis l\'aperçu, refaites l\'aperçu.')
    expect(await nb(`SELECT count(*) n FROM baux WHERE id = $1 AND loyer_ht = 1500`, [id.bailY])).toBe(1)
    const encore = await appeler(aA, 'modifier_bail', { ...args, confirmation: jeton })
    expect(encore.erreur).toMatch(/Confirmation refusée/)
  })

  it('modifier_bail : chevauchement d un autre bail actif, pas de lui-meme', async () => {
    const r = await appeler(aA, 'modifier_bail', { bail_id: id.bailY, start_date: '2022-06-01' })
    expect(r.erreur).toMatch(/bail actif sur ces dates \(test-outils-ecriture-Bail-X\)/)
    const ok = await appeler(aA, 'modifier_bail', { bail_id: id.bailY, start_date: '2024-02-01' })
    expect(ok.erreur).toBeUndefined()
  })

  it('franchise : fin avant debut refusee (creer_bail et modifier_bail)', async () => {
    const c = await appeler(aA, 'creer_bail', bailNeuf('Fr', { lot_id: id.lotLibre, franchise_start_date: '2026-03-01', franchise_end_date: '2026-02-01' }))
    expect(c.erreur).toMatch(/franchise/)
    const m = await appeler(aA, 'modifier_bail', { bail_id: id.bailY, franchise_start_date: '2024-03-01', franchise_end_date: '2024-02-01' })
    expect(m.erreur).toMatch(/franchise/)
  })

  it('creer_lot : immeuble sans SCI autorisee refuse avant tout jeton', async () => {
    const avant = await nb(`SELECT count(*) n FROM mcp_confirmations WHERE user_id = $1`, [aA.userId])
    const r = await appeler(aA, 'creer_lot', { immeuble_id: id.immSansSci, code: 'S1', surface: 10 })
    expect(r.erreur).toMatch(/aucune SCI de vos droits/)
    expect(await nb(`SELECT count(*) n FROM mcp_confirmations WHERE user_id = $1`, [aA.userId])).toBe(avant)
  })

  it('editeur limite a une SCI : refuse hors de ses droits, accepte dedans', async () => {
    const hors = await appeler(editeur, 'creer_lot', { immeuble_id: id.immA2, code: 'E1', surface: 10 })
    expect(hors.erreur).toBeTruthy()
    const horsBail = await appeler(editeur, 'completer_bail', { bail_id: id.bailZ, taxe_fonciere_annuelle: 700 })
    expect(horsBail.erreur).toMatch(/[Ii]ntrouvable/)
    expect(await nb(`SELECT count(*) n FROM lots WHERE immeuble_id = $1 AND code = 'E1'`, [id.immA2])).toBe(0)

    const lot = await confirmer(editeur, 'creer_lot', { immeuble_id: id.immA, code: 'E1', surface: 10 })
    expect(lot.ecrit.erreur).toBeUndefined()
    const bail = await confirmer(editeur, 'completer_bail', { bail_id: id.bailY, taxe_fonciere_annuelle: 700 })
    expect(bail.ecrit.erreur).toBeUndefined()
    expect(await nb(`SELECT count(*) n FROM baux WHERE id = $1 AND taxe_fonciere_annuelle = 700`, [id.bailY])).toBe(1)
    expect(await nb(`SELECT count(*) n FROM audit_logs WHERE action = 'mcp:completer_bail' AND entity_id = $1 AND user_id = $2`, [id.bailY, editeur.userId])).toBe(1)
  })

  it('erreur SQL du controleur : rien d ecrit, jeton consomme (pas ressuscite)', async () => {
    const args = bailNeuf('Fk', { lot_id: id.lotLibre, indexation_applicable: false, indice_id: 999999999 })
    const p = await appeler(aA, 'creer_bail', args)
    const jeton = (p.contenu as any).confirmation
    const r = await appeler(aA, 'creer_bail', { ...args, confirmation: jeton })
    expect(r.erreur).toMatch(/[Ii]ntrouvable/)
    expect(await nb(`SELECT count(*) n FROM baux WHERE code = $1`, [`${M}-Bail-Fk`])).toBe(0)
    const encore = await appeler(aA, 'creer_bail', { ...args, confirmation: jeton })
    expect(encore.erreur).toMatch(/Confirmation refusée/)
  })
})

describe.sequential('fix final', () => {
  const lotEtBail = async (code: string, status: string, fin: string) => {
    const lot = await creerLot(id.immA, code, `Lot ${code}`, 25, 'bureau')
    return enSuperadmin(async (c) => (await c.query<{ id: number }>(
      `INSERT INTO baux (code, lot_id, locataire_id, start_date, end_date, loyer_ht, status)
       VALUES ($1, $2, $3, '2024-01-01', $4, 900, $5) RETURNING id`,
      [`${M}-Bail-${code}`, lot, id.locA, fin, status])).rows[0].id)
  }

  it('bail termine (fin future) : modifier_bail et completer_bail refuses', async () => {
    const bail = await lotEtBail('T1', 'terminé', '2035-12-31')
    const m = await appeler(aA, 'modifier_bail', { bail_id: bail, loyer_ht: 1234 })
    expect(m.erreur).toBe('Un bail terminé se gère à l\'écran.')
    const m2 = await appeler(aA, 'modifier_bail', { bail_id: bail, end_date: '2036-12-31' })
    expect(m2.erreur).toBe('Un bail terminé se gère à l\'écran.')
    const c = await appeler(aA, 'completer_bail', { bail_id: bail, taxe_fonciere_annuelle: 500 })
    expect(c.erreur).toBe('Un bail terminé se gère à l\'écran.')
  })

  it('modifier_bail : fin actuelle future, nouvelle fin plus tardive : acceptee', async () => {
    const bail = await lotEtBail('T2', 'actif', '2030-12-31')
    const { apercu, ecrit } = await confirmer(aA, 'modifier_bail', { bail_id: bail, end_date: '2031-12-31' })
    expect((apercu.contenu as any).apercu.changements).toEqual([{ champ: 'end_date', avant: '2030-12-31', apres: '2031-12-31' }])
    expect(ecrit.erreur).toBeUndefined()
    expect(await nb(`SELECT count(*) n FROM baux WHERE id = $1 AND end_date = '2031-12-31'`, [bail])).toBe(1)
  })
})

describe.sequential('client affiche dans l apercu, connexion liee a un client (spec § 14)', () => {
  it('chaque outil d ecriture nomme le client en tete de l apercu', async () => {
    const CLIENT_A = `Client A ${M}`
    const cas: [string, Record<string, unknown>][] = [
      ['creer_immeuble', { sci_id: id.sciA, code: `${M}-ImmC`, name: 'Imm C', address: '9 rue du Test' }],
      ['creer_lot', { immeuble_id: id.immA, code: 'C1', surface: 12 }],
      ['creer_locataire', { code: `${M}-Loc-C`, type: 'entreprise', company_name: 'Societe C' }],
      ['creer_bail', bailNeuf('C', { lot_id: id.lotLibre, start_date: '2040-01-01' })],
      ['completer_lot', { lot_id: id.lotVide, type: 'bureau' }],
      ['completer_locataire', { locataire_id: id.locA, phone: '0102030405' }],
      ['completer_bail', { bail_id: id.bailY, budget_charges_annuel: 10 }],
      ['modifier_bail', { bail_id: id.bailY, loyer_ht: 801 }],
    ]
    for (const [nom, args] of cas) {
      const r = await appeler(aA, nom, args)
      expect(r.erreur, `${nom} ${r.erreur}`).toBeUndefined()
      const apercu = (r.contenu as any).apercu
      expect(apercu.client, nom).toBe(CLIENT_A)
      expect(Object.keys(apercu)[0], nom).toBe('client')
    }
  })
})

describe.sequential('option Tous les clients (spec § 14)', () => {
  const CLIENT_B = `Client B ${M}`

  it('creer_immeuble sur une SCI de B : client B dans l apercu, immeuble cree chez B, trace tous_clients', async () => {
    const args = { sci_id: id.sciB, code: `${M}-ImmTous`, name: 'Immeuble tous', address: '5 rue du Test' }
    const { apercu, ecrit } = await confirmer(tous, 'creer_immeuble', args)
    expect((apercu.contenu as any).apercu.client).toBe(CLIENT_B)
    expect(ecrit.erreur).toBeUndefined()
    const immId = (ecrit.contenu as any).immeuble.id
    const im = await enSuperadmin((c) => c.query(`SELECT tenant_id FROM immeubles WHERE id = $1`, [immId]))
    expect(im.rows[0].tenant_id).toBe(t.B)
    const log = await rawPool.query(`SELECT user_id, details FROM audit_logs WHERE action = 'mcp:creer_immeuble' AND entity_id = $1`, [immId])
    expect(log.rows).toEqual([{ user_id: id.superadmin, details: { via: 'claude', superadmin: true, tous_clients: true } }])
  })

  it('creer_locataire sans client puis creer_bail sur un lot de B : le bail et le locataire atterrissent chez B', async () => {
    const loc = await confirmer(tous, 'creer_locataire', { code: `${M}-Loc-Tous`, type: 'particulier', first_name: 'Paul', last_name: 'Tous' })
    const ap = (loc.apercu.contenu as any).apercu
    expect(ap.client).toBeNull()
    expect(ap.rattachement).toMatch(/premier bail/)
    expect(loc.ecrit.erreur).toBeUndefined()
    const locId = (loc.ecrit.contenu as any).locataire.id

    const lotB2 = await creerLot(id.immB, 'T2', 'Lot B tous', 25, 'bureau')
    const args = { code: `${M}-Bail-Tous`, lot_id: lotB2, locataire_id: locId, start_date: '2026-01-01', loyer_ht: 700 }
    const bail = await confirmer(tous, 'creer_bail', args)
    expect((bail.apercu.contenu as any).apercu.client).toBe(CLIENT_B)
    expect(bail.ecrit.erreur).toBeUndefined()
    const l = await enSuperadmin((c) => c.query(`SELECT tenant_id FROM locataires WHERE id = $1`, [locId]))
    expect(l.rows[0].tenant_id).toBe(t.B)
    const log = await rawPool.query(`SELECT details FROM audit_logs WHERE action = 'mcp:creer_bail' AND user_id = $1`, [id.superadmin])
    expect(log.rows).toEqual([{ details: { via: 'claude', superadmin: true, tous_clients: true } }])
  })

  it('creer_bail : locataire de A sur un lot de B refuse des l apercu', async () => {
    const lot = await creerLot(id.immB, 'T5', 'Lot B croise bail', 25, 'bureau')
    const r = await appeler(tous, 'creer_bail', { code: `${M}-Bail-Croise`, lot_id: lot, locataire_id: id.locA, start_date: '2041-01-01', loyer_ht: 700 })
    expect(r.erreur).toMatch(/autre client/)
  })

  it('completer_lot sur B : client B, ecrit chez B', async () => {
    const lot = await creerLot(id.immB, 'T3', 'Lot B vide', 0, null)
    const { apercu, ecrit } = await confirmer(tous, 'completer_lot', { lot_id: lot, surface: 33 })
    expect((apercu.contenu as any).apercu.client).toBe(CLIENT_B)
    expect(ecrit.erreur).toBeUndefined()
    expect(await nb(`SELECT count(*) n FROM lots WHERE id = $1 AND surface = 33`, [lot])).toBe(1)
  })

  it('un apercu obtenu en « tous » ne se confirme pas avec une connexion liee a B (et inversement)', async () => {
    const lieB = await appelantReel(clientIdOAuth, id.superadmin, t.B)
    const lot = await creerLot(id.immB, 'T4', 'Lot B croise', 0, null)
    const args = { lot_id: lot, surface: 44 }
    const p = await appeler(tous, 'completer_lot', args)
    const r = await appeler(lieB, 'completer_lot', { ...args, confirmation: (p.contenu as any).confirmation })
    expect(r.erreur).toMatch(/Confirmation refusée/)
    const p2 = await appeler(lieB, 'completer_lot', args)
    const r2 = await appeler(tous, 'completer_lot', { ...args, confirmation: (p2.contenu as any).confirmation })
    expect(r2.erreur).toMatch(/Confirmation refusée/)
    expect(await nb(`SELECT count(*) n FROM lots WHERE id = $1 AND surface = 44`, [lot])).toBe(0)
  })

  it('superadmin lie a B : trace sans tous_clients, et ne voit pas A', async () => {
    const lieB = await appelantReel(clientIdOAuth, id.superadmin, t.B)
    expect(lieB).toMatchObject({ role: 'admin', tenantId: t.B })
    const r = await appeler(lieB, 'completer_lot', { lot_id: id.lotVide, type: 'bureau' })
    expect(r.erreur).toMatch(/introuvable/)
  })
})
