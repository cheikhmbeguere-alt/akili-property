// Factures de loyer : période selon la périodicité, prorata, TVA, corps Pennylane.
import { describe, it, expect } from 'vitest'
import { periodeFacturee, lignesFacture, totaux, tauxPennylane, corpsBrouillon, echeance, type BailFacturable } from '../../src/services/factures-loyer.service'

const geodis: BailFacturable = {
  id: 14, code: 'ALI-GEODIS-2020', loyer_ht: '116883.00', charges_ht: '27560.32',
  tva_applicable: true, tva_rate: '20.00', tva_on_charges: true,
  quittancement_frequency: 'trimestriel', start_date: '2020-01-01', end_date: null,
}

describe('periodeFacturee', () => {
  it('trimestriel : facturé en janvier, avril, juillet, octobre seulement', () => {
    expect(periodeFacturee(geodis, 2026, 12)).toBeNull()
    expect(periodeFacturee(geodis, 2026, 11)).toBeNull()
    const p = periodeFacturee(geodis, 2027, 1)!
    expect(p).toMatchObject({ debut: '2027-01-01', fin: '2027-03-31', libelle: '1er trimestre 2027', jours: 90, joursPeriode: 90 })
    expect(periodeFacturee(geodis, 2026, 10)!.libelle).toBe('4e trimestre 2026')
  })

  it('mensuel : chaque mois, février bissextile compris', () => {
    const b = { ...geodis, quittancement_frequency: 'mensuel' }
    expect(periodeFacturee(b, 2028, 2)).toMatchObject({ debut: '2028-02-01', fin: '2028-02-29', libelle: 'février 2028' })
  })

  it('annuel : en janvier seulement', () => {
    const b = { ...geodis, quittancement_frequency: 'annuel' }
    expect(periodeFacturee(b, 2027, 3)).toBeNull()
    expect(periodeFacturee(b, 2027, 1)).toMatchObject({ debut: '2027-01-01', fin: '2027-12-31', libelle: 'année 2027' })
  })

  it('bail qui commence ou finit pendant la période : prorata ; hors période : rien', () => {
    const entre = { ...geodis, start_date: '2027-02-15' }
    expect(periodeFacturee(entre, 2027, 1)).toMatchObject({ jours: 45, joursPeriode: 90 })
    const sort = { ...geodis, end_date: '2027-01-31' }
    expect(periodeFacturee(sort, 2027, 1)).toMatchObject({ jours: 31 })
    expect(periodeFacturee({ ...geodis, start_date: '2027-04-01' }, 2027, 1)).toBeNull()
    expect(periodeFacturee({ ...geodis, end_date: '2026-12-31' }, 2027, 1)).toBeNull()
  })
})

describe('lignes et totaux', () => {
  it('GEODIS 1er trimestre : loyer et provisions à 20 %', () => {
    const l = lignesFacture(geodis, periodeFacturee(geodis, 2027, 1)!)
    expect(l).toEqual([
      { libelle: 'Loyer 1er trimestre 2027', ht: 116883, taux: 20 },
      { libelle: 'Provisions sur charges 1er trimestre 2027', ht: 27560.32, taux: 20 },
    ])
    expect(totaux(l)).toMatchObject({ ht: 144443.32, tva: 28888.66, ttc: 173331.98 })
  })

  it('loyer indexé, prorata, provisions sans TVA', () => {
    const b = { ...geodis, start_date: '2027-02-15', tva_on_charges: false }
    const l = lignesFacture(b, periodeFacturee(b, 2027, 1)!, '120000')
    expect(l[0]).toEqual({ libelle: 'Loyer 1er trimestre 2027 (prorata 45 / 90 jours)', ht: 60000, taux: 20 })
    expect(l[1].taux).toBe(0)
  })

  it('pas de ligne de provisions à zéro', () => {
    expect(lignesFacture({ ...geodis, charges_ht: null }, periodeFacturee(geodis, 2027, 1)!)).toHaveLength(1)
  })
})

describe('Pennylane', () => {
  it('taux de TVA', () => {
    expect(tauxPennylane(20)).toBe('FR_200')
    expect(tauxPennylane(5.5)).toBe('FR_55')
    expect(tauxPennylane(0)).toBe('exempt')
    expect(tauxPennylane(19)).toBeNull()
  })

  it('corps du brouillon', () => {
    const p = periodeFacturee(geodis, 2027, 1)!
    const c = corpsBrouillon({ bail: geodis, periode: p, lignes: lignesFacture(geodis, p), customerId: 234653232,
      date: '2026-12-20', echeance: echeance(p, '2026-12-20'), bien: 'Le Bac à l\'Aumône, lot 1' })
    expect(c).toMatchObject({
      draft: true, customer_id: 234653232, date: '2026-12-20', deadline: '2027-01-05',
      pdf_invoice_subject: 'Loyer 1er trimestre 2027', external_reference: 'AKP-14-2027-01-01',
    })
    expect(c.pdf_description).toContain('Période du 01/01/2027 au 31/03/2027')
    expect(c.invoice_lines[0]).toEqual({ label: 'Loyer 1er trimestre 2027', quantity: 1, unit: 'forfait', raw_currency_unit_price: '116883.00', vat_rate: 'FR_200' })
  })

  it('échéance jamais avant la date de facture', () => {
    expect(echeance(periodeFacturee(geodis, 2027, 1)!, '2027-01-12')).toBe('2027-01-12')
  })
})
