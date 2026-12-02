// Outils de lecture du connecteur Claude : chaque outil sur le jeu de deux
// clients A et B (RLS reelle). Aucun outil ne doit renvoyer une donnee de B
// a un appelant de A.
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 7.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rawPool } from '../../src/config/database'
import { executer, type Appelant } from '../../src/connecteur/mcp/contexte'
import { outil, outilsPour, viderRegistre } from '../../src/connecteur/mcp/outils'
import { traiterMessage } from '../../src/connecteur/mcp/protocole'
import { enregistrerOutilsLecture } from '../../src/connecteur/mcp/outils-lecture'
import {
  enSuperadmin, nettoyer, creerTenant, creerSciImmeuble, creerLot, creerLocataire,
  creerCompte, inscrire, appelantReel,
} from './fixtures'

const M = 'test-outils-lecture'
const ANNEE = new Date().getFullYear()
const FUITE_B = /SCI B|Immeuble B|Lot B|Locataire-B|Bail-B|-Q-B|-E-B|-B"/

const t = { A: 0, B: 0 }
const id = { sciA: 0, sciB: 0, lotA1: 0, lotA2: 0, lotB1: 0, lotB2: 0, bailA: 0, bailB: 0 }
let aA: Appelant
let tous: Appelant

async function appeler(a: Appelant, nom: string, args: unknown = {}) {
  const o = outil(nom)
  if (!o) throw new Error(`outil absent : ${nom}`)
  return executer(a, () => o.executer(a, o.schema.parse(args)))
}

/** Un client : SCI, immeuble, lot complet avec bail incomplet, lot a surface 0 sans type. */
async function peupler(nom: 'A' | 'B', tenantId: number, indiceId: number) {
  const { sci, immeuble } = await creerSciImmeuble(M, nom, tenantId)
  const lot1 = await creerLot(immeuble, 'L1', `Lot ${nom}1`, 50, 'bureau')
  const lot2 = await creerLot(immeuble, 'L2', `Lot ${nom}2`, 0, null)
  const loc = await creerLocataire(M, `Locataire-${nom}`, tenantId, null)
  const bail = await enSuperadmin(async (c) => {
    const b = await c.query<{ id: number }>(
      `INSERT INTO baux (code, lot_id, locataire_id, start_date, loyer_ht, charges_ht, status,
                         indexation_applicable, indice_id, indice_base_value, indexation_date_month, indexation_date_day)
       VALUES ($1, $2, $3, '2020-01-01', 1000, 100, 'actif', true, $4, 100, 1, 15) RETURNING id`,
      [`${M}-Bail-${nom}`, lot1, loc, indiceId],
    )
    await c.query(
      `INSERT INTO quittances (code, bail_id, period_start, period_end, loyer_ht, charges_ht, total_ttc, emission_date, due_date, status)
       VALUES ($1, $2, '2020-02-01', '2020-02-28', 1000, 100, 1100, '2020-02-01', '2020-02-05', 'emis')`,
      [`${M}-Q-${nom}`, b.rows[0].id],
    )
    await c.query(
      `INSERT INTO encaissements (bail_id, locataire_id, amount, payment_date, reference)
       VALUES ($1, $2, 500, $3, $4), ($1, $2, 600, $5, $4)`,
      [b.rows[0].id, loc, `${ANNEE}-03-10`, `${M}-E-${nom}`, `${ANNEE - 1}-03-10`],
    )
    return b.rows[0].id
  })
  return { sci, lot1, lot2, bail }
}

beforeAll(async () => {
  await nettoyer(M)
  t.A = await creerTenant(M, 'A')
  t.B = await creerTenant(M, 'B')
  const indice = await enSuperadmin(async (c) => {
    const r = await c.query<{ id: number }>(`INSERT INTO indices (code, name) VALUES ('TOLTEST', $1) RETURNING id`, [`Indice ${M}`])
    await c.query(`INSERT INTO indice_values (indice_id, year, quarter, value) VALUES ($1, $2, 4, 110)`, [r.rows[0].id, ANNEE - 1])
    return r.rows[0].id
  })
  const a = await peupler('A', t.A, indice)
  const b = await peupler('B', t.B, indice)
  Object.assign(id, { sciA: a.sci, lotA1: a.lot1, lotA2: a.lot2, bailA: a.bail, sciB: b.sci, lotB1: b.lot1, lotB2: b.lot2, bailB: b.bail })
  const adminA = await creerCompte(M, 'admin-a', 'admin', t.A)
  const clientId = await inscrire(M)
  aA = await appelantReel(clientId, adminA, t.A)
  tous = await appelantReel(clientId, await creerCompte(M, 'superadmin', 'superadmin', null), null)
  enregistrerOutilsLecture()
})

afterAll(async () => {
  await nettoyer(M)
  await rawPool.end()
})

describe.sequential('enregistrement', () => {
  it('six outils, tous en lecture, descriptions en francais, idempotent', () => {
    enregistrerOutilsLecture()
    const noms = ['rechercher', 'etat_locatif', 'elements_manquants', 'impayes', 'indexations_a_venir', 'encaissements']
    for (const n of noms) {
      const o = outil(n)!
      expect(o, n).toBeDefined()
      expect(o.lecture).toBe(true)
      expect(o.description.length).toBeGreaterThan(20)
      expect(o.description).not.toContain('—')
    }
    expect(outilsPour({ ...aA, role: 'viewer' }).filter((o) => noms.includes(o.nom))).toHaveLength(6)
  })

  it('traiterMessage tools/list expose les six outils', async () => {
    const r = await traiterMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, aA)
    const noms = (r!.result as any).tools.map((o: any) => o.name)
    for (const n of ['rechercher', 'etat_locatif', 'elements_manquants', 'impayes', 'indexations_a_venir', 'encaissements']) {
      expect(noms).toContain(n)
    }
  })
})

describe.sequential('rechercher', () => {
  it('trouve par nom, ne renvoie rien de B', async () => {
    const r = await appeler(aA, 'rechercher', { terme: M })
    expect(r.erreur).toBeUndefined()
    const c = r.contenu as any
    expect(c.tronque).toBe(false)
    const types = c.resultats.map((x: any) => x.type)
    expect(types).toEqual(expect.arrayContaining(['sci', 'immeuble', 'locataire', 'bail']))
    expect(JSON.stringify(c)).not.toMatch(FUITE_B)
    expect(c.resultats.every((x: any) => typeof x.id === 'number' && x.libelle && 'sci' in x)).toBe(true)
  })

  it('filtre par type', async () => {
    const c = (await appeler(aA, 'rechercher', { terme: 'Lot A', type: 'lot' })).contenu as any
    expect(c.resultats.length).toBeGreaterThan(0)
    expect(c.resultats.every((x: any) => x.type === 'lot')).toBe(true)
  })

  it('terme trop court refuse', () => {
    expect(() => outil('rechercher')!.schema.parse({ terme: 'a' })).toThrow()
  })

  it('tronque au-dela de 20', async () => {
    const lots = Array.from({ length: 25 }, (_, i) => i)
    await enSuperadmin(async (c) => {
      const imm = await c.query<{ immeuble_id: number }>(`SELECT immeuble_id FROM lots WHERE id = $1`, [id.lotA1])
      for (const i of lots) {
        await c.query(`INSERT INTO lots (immeuble_id, code, name, surface, type) VALUES ($1, $2, $3, 10, 'x')`, [imm.rows[0].immeuble_id, `Z${i}`, `Zebulon ${i}`])
      }
    })
    const c = (await appeler(aA, 'rechercher', { terme: 'Zebulon', type: 'lot' })).contenu as any
    expect(c.resultats).toHaveLength(20)
    expect(c.tronque).toBe(true)
    await enSuperadmin((c2) => c2.query(`DELETE FROM lots WHERE name LIKE 'Zebulon %'`))
  })
})

describe.sequential('etat_locatif', () => {
  it('lit les lots de A, rien de B', async () => {
    const r = await appeler(aA, 'etat_locatif')
    expect(r.erreur).toBeUndefined()
    const s = JSON.stringify(r.contenu)
    expect(s).toContain(`Lot A1`)
    expect(s).not.toMatch(FUITE_B)
  })

  it('sci_id d un autre client : rien de B', async () => {
    const r = await appeler(aA, 'etat_locatif', { sci_id: id.sciB })
    expect(JSON.stringify(r.contenu)).not.toMatch(FUITE_B)
  })
})

describe.sequential('elements_manquants', () => {
  it('signale un lot de surface 0 et sans type', async () => {
    const c = (await appeler(aA, 'elements_manquants')).contenu as any
    const lot = c.lots.find((x: any) => x.id === id.lotA2)
    expect(lot).toBeDefined()
    expect(lot.manque).toEqual(expect.arrayContaining(['surface', 'type', 'bail actif']))
    expect(c.lots.find((x: any) => x.id === id.lotA1)?.manque ?? []).not.toContain('surface')
  })

  it('signale le bail sans indexation, budget de charges, taxe fonciere, et le locataire sans e-mail', async () => {
    const c = (await appeler(aA, 'elements_manquants')).contenu as any
    const bail = c.baux.find((x: any) => x.id === id.bailA)
    expect(bail.manque).toEqual(expect.arrayContaining(['date de derniere indexation', 'budget de charges annuel', 'taxe fonciere annuelle']))
    expect(c.locataires.some((x: any) => x.manque.includes('e-mail'))).toBe(true)
  })

  it('rien de B', async () => {
    const r = await appeler(aA, 'elements_manquants')
    expect(JSON.stringify(r.contenu)).not.toMatch(FUITE_B)
    const c = r.contenu as any
    expect(c.lots.find((x: any) => x.id === id.lotB2)).toBeUndefined()
  })

  it('filtre par SCI', async () => {
    const c = (await appeler(aA, 'elements_manquants', { sci_id: id.sciA })).contenu as any
    expect(c.lots.find((x: any) => x.id === id.lotA2)).toBeDefined()
  })
})

describe.sequential('impayes', () => {
  it('le bail de A est en impaye, rien de B', async () => {
    const r = await appeler(aA, 'impayes')
    expect(r.erreur).toBeUndefined()
    const c = r.contenu as any
    expect(c.baux.some((b: any) => b.bail_id === id.bailA && b.solde === 1100)).toBe(true)
    expect(c.baux.some((b: any) => b.bail_id === id.bailB)).toBe(false)
    expect(JSON.stringify(c)).not.toMatch(FUITE_B)
  })
})

describe.sequential('indexations_a_venir', () => {
  const pad = (n: number) => String(n).padStart(2, '0')
  const prochain = (() => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1)
    return { a: d.getFullYear(), m: d.getMonth() + 1 }
  })()
  const du = `${prochain.a}-${pad(prochain.m)}-01`
  const au = `${prochain.a}-${pad(prochain.m)}-28`
  const reglerBails = (mois: number, derniere: string | null) =>
    enSuperadmin((c) => c.query(
      `UPDATE baux SET indexation_date_month = $1, indexation_date_day = 10, last_indexation_date = $2 WHERE code LIKE '${M}-Bail-%'`,
      [mois, derniere],
    ))

  it('liste le bail de A du et au, avec la mention, rien de B', async () => {
    const r = await appeler(aA, 'indexations_a_venir', { du: `${ANNEE}-01-01`, au: `${ANNEE}-01-31` })
    expect(r.erreur).toBeUndefined()
    const c = r.contenu as any
    const x = c.indexations.find((b: any) => b.bail_id === id.bailA)
    expect(x).toMatchObject({ date_prevue: `${ANNEE}-01-15`, loyer_actuel: 1000, indice: { base: 100 } })
    expect(c.indexations.some((b: any) => b.bail_id === id.bailB)).toBe(false)
    expect(c.note).toBe('À appliquer depuis l\'écran Indexations.')
    expect(JSON.stringify(c)).not.toMatch(FUITE_B)
  })

  it('un bail du le mois prochain apparait pour une periode future, rien de B', async () => {
    await reglerBails(prochain.m, null)
    try {
      const c = (await appeler(aA, 'indexations_a_venir', { du, au })).contenu as any
      const x = c.indexations.find((b: any) => b.bail_id === id.bailA)
      expect(x.date_prevue).toBe(`${prochain.a}-${pad(prochain.m)}-10`)
      expect(c.indexations.some((b: any) => b.bail_id === id.bailB)).toBe(false)
      expect(JSON.stringify(c)).not.toMatch(FUITE_B)
    } finally { await reglerBails(1, null) }
  })

  it('un bail deja indexe pour cet anniversaire n apparait pas', async () => {
    await reglerBails(prochain.m, `${prochain.a}-01-02`)
    try {
      const c = (await appeler(aA, 'indexations_a_venir', { du, au })).contenu as any
      expect(c.indexations.find((b: any) => b.bail_id === id.bailA)).toBeUndefined()
    } finally { await reglerBails(1, null) }
  })

  it('dates irreelles refusees (pas de report de jours ou de mois)', async () => {
    for (const [du, au] of [['2026-02-30', '2026-03-10'], ['2026-13-01', '2026-12-31'], ['0001-01-01', '2026-01-01'], ['2026-01-01', '2026-02-31']]) {
      expect((await appeler(aA, 'indexations_a_venir', { du, au })).erreur, `${du} ${au}`).toMatch(/invalide/)
    }
    expect((await appeler(aA, 'encaissements', { du: '2026-02-30' })).erreur).toMatch(/« du »/)
    expect((await appeler(aA, 'encaissements', { au: '2026-13-01' })).erreur).toMatch(/« au »/)
  })

  it('un bail dont indexation_applicable est NULL est ignore', async () => {
    await enSuperadmin((c) => c.query(`UPDATE baux SET indexation_applicable = NULL WHERE code LIKE '${M}-Bail-%'`))
    try {
      const c = (await appeler(aA, 'indexations_a_venir', { du: `${ANNEE}-01-01`, au: `${ANNEE}-01-31` })).contenu as any
      expect(c.indexations.find((b: any) => b.bail_id === id.bailA)).toBeUndefined()
      const m = (await appeler(aA, 'elements_manquants')).contenu as any
      expect(m.baux.find((x: any) => x.id === id.bailA)?.manque ?? []).not.toContain('date de derniere indexation')
    } finally {
      await enSuperadmin((c) => c.query(`UPDATE baux SET indexation_applicable = true WHERE code LIKE '${M}-Bail-%'`))
    }
  })

  it('hors de la periode : vide', async () => {
    const c = (await appeler(aA, 'indexations_a_venir', { du: `${ANNEE}-06-01`, au: `${ANNEE}-06-30` })).contenu as any
    expect(c.indexations.find((b: any) => b.bail_id === id.bailA)).toBeUndefined()
  })

  it('periode inversee, trop longue ou date invalide refusees', async () => {
    expect(() => outil('indexations_a_venir')!.schema.parse({ du: 'demain', au: '2026-01-01' })).toThrow()
    expect((await appeler(aA, 'indexations_a_venir', { du: '2026-02-01', au: '2026-01-01' })).erreur).toMatch(/période/i)
    expect((await appeler(aA, 'indexations_a_venir', { du: '2026-01-01', au: '2027-01-03' })).erreur).toMatch(/366/)
    expect((await appeler(aA, 'indexations_a_venir', { du: '2026-01-01', au: '2027-01-02' })).erreur).toBeUndefined()
  })
})

describe.sequential('editeur limite a une SCI', () => {
  it('rechercher et elements_manquants ne montrent pas l autre SCI du meme client', async () => {
    const autre = await creerSciImmeuble(M, 'A2', t.A)
    await creerLot(autre.immeuble, 'L9', 'Lot A-autre', 0, null)
    const editeur = await creerCompte(M, 'editeur-a', 'editor', t.A)
    await rawPool.query(`INSERT INTO user_sci_permissions (user_id, sci_id) VALUES ($1, $2)`, [editeur, id.sciA])
    const e = await appelantReel(await inscrire(M + 'e'), editeur, t.A)
    const rech = (await appeler(e, 'rechercher', { terme: 'Lot A', type: 'lot' })).contenu as any
    expect(rech.resultats.map((x: any) => x.libelle).join('|')).toContain('Lot A1')
    expect(JSON.stringify(rech)).not.toContain('Lot A-autre')
    const man = (await appeler(e, 'elements_manquants')).contenu as any
    expect(JSON.stringify(man)).not.toContain('Lot A-autre')
    expect(man.lots.find((x: any) => x.id === id.lotA2)).toBeDefined()
    // l'admin du meme client voit les deux
    expect(JSON.stringify((await appeler(aA, 'elements_manquants')).contenu)).toContain('Lot A-autre')
  })
})

describe.sequential('elements_manquants : plafond', () => {
  it('100 entrees par liste au plus, avec un drapeau tronque', async () => {
    await enSuperadmin(async (c) => {
      const imm = await c.query<{ immeuble_id: number }>(`SELECT immeuble_id FROM lots WHERE id = $1`, [id.lotA1])
      await c.query(
        `INSERT INTO lots (immeuble_id, code, name, surface, type)
         SELECT $1, 'P' || g, 'Plafond ' || g, 0, NULL FROM generate_series(1, 101) g`,
        [imm.rows[0].immeuble_id],
      )
    })
    try {
      const c = (await appeler(aA, 'elements_manquants')).contenu as any
      expect(c.lots).toHaveLength(100)
      expect(c.tronque).toEqual({ lots: true, baux: false, locataires: false })
    } finally {
      await enSuperadmin((c) => c.query(`DELETE FROM lots WHERE name LIKE 'Plafond %'`))
    }
  })
})

describe.sequential('encaissements', () => {
  it('encaissements du bail de A, rien de B', async () => {
    const r = await appeler(aA, 'encaissements', { bail_id: id.bailA })
    expect(r.erreur).toBeUndefined()
    const c = r.contenu as any
    expect(c.encaissements).toHaveLength(2)
    expect(JSON.stringify(c)).not.toMatch(FUITE_B)
  })

  it('bail de B : vide', async () => {
    const c = (await appeler(aA, 'encaissements', { bail_id: id.bailB })).contenu as any
    expect(c.encaissements).toHaveLength(0)
  })

  it('filtre du / au', async () => {
    const c = (await appeler(aA, 'encaissements', { du: `${ANNEE}-01-01`, au: `${ANNEE}-12-31` })).contenu as any
    expect(c.encaissements.map((e: any) => Number(e.amount))).toEqual([500])
  })

  it('du et au dans le meme mois : meme resultat', async () => {
    const c = (await appeler(aA, 'encaissements', { du: `${ANNEE}-03-01`, au: `${ANNEE}-03-31` })).contenu as any
    expect(c.encaissements.map((e: any) => Number(e.amount))).toEqual([500])
    const v = (await appeler(aA, 'encaissements', { du: `${ANNEE}-04-01`, au: `${ANNEE}-04-30` })).contenu as any
    expect(v.encaissements).toHaveLength(0)
  })
})

describe.sequential('refus d un controleur', () => {
  it('un statut non 2xx devient une erreur d outil en francais', async () => {
    const { resultatControleur } = await import('../../src/connecteur/mcp/outils-lecture')
    const r = resultatControleur({ status: 403, corps: { error: 'Accès refusé' } })
    expect(r.erreur).toMatch(/refus|droit|accès/i)
    expect(resultatControleur({ status: 500, corps: { error: 'Internal server error' } }).erreur).toMatch(/erreur/i)
  })
})

describe.sequential('fix final', () => {
  it('un lot sans nom a un libelle non nul (rechercher et elements_manquants)', async () => {
    const lot = await enSuperadmin(async (c) => {
      const imm = await c.query<{ immeuble_id: number }>(`SELECT immeuble_id FROM lots WHERE id = $1`, [id.lotA1])
      return (await c.query<{ id: number }>(
        `INSERT INTO lots (immeuble_id, code, name, surface, type) VALUES ($1, 'SANSNOM', NULL, 0, NULL) RETURNING id`,
        [imm.rows[0].immeuble_id])).rows[0].id
    })
    try {
      const r = (await appeler(aA, 'rechercher', { terme: 'SANSNOM', type: 'lot' })).contenu as any
      expect(r.resultats).toHaveLength(1)
      expect(r.resultats[0].libelle).toBe(`Immeuble A ${M} / SANSNOM`)
      const m = (await appeler(aA, 'elements_manquants')).contenu as any
      const e = m.lots.find((x: any) => x.id === lot)
      expect(e.libelle).toBe(`Immeuble A ${M} / SANSNOM`)
    } finally {
      await enSuperadmin((c) => c.query(`DELETE FROM lots WHERE id = $1`, [lot]))
    }
  })

  it('encaissements : 200 au plus, avec un drapeau tronque', async () => {
    await enSuperadmin((c) => c.query(
      `INSERT INTO encaissements (bail_id, locataire_id, amount, payment_date, reference)
       SELECT b.id, b.locataire_id, 1, DATE '2019-01-01' + g, $2 || g FROM baux b, generate_series(1, 201) g WHERE b.id = $1`,
      [id.bailA, `${M}-Cap-`]))
    try {
      const c = (await appeler(aA, 'encaissements', { bail_id: id.bailA })).contenu as any
      expect(c.encaissements).toHaveLength(200)
      expect(c.tronque).toBe(true)
      const p = (await appeler(aA, 'encaissements', { bail_id: id.bailA, du: `${ANNEE}-01-01` })).contenu as any
      expect(p.tronque).toBe(false)
    } finally {
      await enSuperadmin((c) => c.query(`DELETE FROM encaissements WHERE reference LIKE $1`, [`${M}-Cap-%`]))
    }
  })
})

describe.sequential('option Tous les clients (spec § 14) : tout ce que le superadmin voit a l ecran', () => {
  it('rechercher trouve A et B', async () => {
    const c = (await appeler(tous, 'rechercher', { terme: `${M}`, type: 'sci' })).contenu as any
    const ids = c.resultats.map((x: any) => x.id)
    expect(ids).toEqual(expect.arrayContaining([id.sciA, id.sciB]))
  })

  it('etat_locatif couvre A et B, et se filtre par SCI de B', async () => {
    const s = JSON.stringify((await appeler(tous, 'etat_locatif')).contenu)
    expect(s).toContain('Lot A1')
    expect(s).toContain('Lot B1')
    const sb = JSON.stringify((await appeler(tous, 'etat_locatif', { sci_id: id.sciB })).contenu)
    expect(sb).toContain('Lot B1')
    expect(sb).not.toContain('Lot A1')
  })

  it('elements_manquants, impayes et encaissements couvrent A et B', async () => {
    const m = (await appeler(tous, 'elements_manquants')).contenu as any
    expect(m.lots.map((x: any) => x.id)).toEqual(expect.arrayContaining([id.lotA2, id.lotB2]))
    const i = (await appeler(tous, 'impayes')).contenu as any
    expect(i.baux.map((b: any) => b.bail_id)).toEqual(expect.arrayContaining([id.bailA, id.bailB]))
    const e = (await appeler(tous, 'encaissements', { bail_id: id.bailB })).contenu as any
    expect(e.encaissements.length).toBeGreaterThan(0)
  })

  it('tools/list d une connexion « tous » : lecture et ecriture, rien d autre', async () => {
    expect(outilsPour(tous).map((o) => o.nom)).toEqual(outilsPour(aA).map((o) => o.nom))
  })
})
