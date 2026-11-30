import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { etatLocatifAPI } from '../services/api'
import { useSci } from '../context/SciContext'
import { KpiTile, StatusBadge, EmptyState, Spinner, fmtMontant, fmtDate, fmtNombre, fmtPourcent, type Statut } from './ui'
import { Euro, Percent, DoorOpen, CalendarClock, Search, KeyRound, Download, Plus } from 'lucide-react'

type Ligne = {
  sci_id: number; sci_code: string; sci_name: string
  immeuble_id: number; immeuble_code: string; immeuble_name: string; immeuble_city: string | null
  lot_id: number; lot_code: string; lot_name: string | null; lot_type: string | null; surface: string | null; floor: number | null
  bail_id: number | null; bail_code: string | null; type_bail: string | null; bail_status: string | null
  start_date: string | null; end_date: string | null
  loyer_ht: string | null; charges_ht: string | null; depot_garantie: string | null
  // Montants ramenés au mois (le loyer est saisi par échéance) et périodicité
  loyer_mensuel: string | null; charges_mensuelles: string | null; quittancement_frequency: string | null
  last_indexation_date: string | null; prochaine_indexation: string | null; prochaine_triennale: string | null
  budget_charges_annuel: string | null; taxe_fonciere_annuelle: string | null
  locataire_id: number | null; locataire_nom: string | null
  solde_du: string | null
}

type StatutLot = 'loue' | 'vacant' | 'fin_proche' | 'impaye'
const STATUTS: Record<StatutLot, { label: string; badge: Statut }> = {
  loue: { label: 'Loué', badge: 'succes' },
  fin_proche: { label: 'Fin proche', badge: 'attention' },
  impaye: { label: 'Impayé', badge: 'erreur' },
  vacant: { label: 'Vacant', badge: 'na' },
}

const TYPES_LOT: Record<string, string> = {
  bureau: 'Bureau', entrepot: 'Entrepôt', parking: 'Parking', commerce: 'Commerce', appartement: 'Appartement', maison: 'Maison', cave: 'Cave', atelier: 'Atelier', autre: 'Autre',
}

const num = (v: string | number | null | undefined) => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

const ajouterMois = (iso: string, mois: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setMonth(d.getMonth() + mois)
  return d
}

interface Props {
  date: string
  onOpenBail: (bailId: number) => void
  onOpenLot: (lotId: number) => void
  onGoLots: () => void
}

export default function EtatLocatifTableau({ date, onOpenBail, onOpenLot, onGoLots }: Props) {
  const { selectedSciId } = useSci()
  const [recherche, setRecherche] = useState('')
  const [filtreStatut, setFiltreStatut] = useState<'' | StatutLot>('')

  const { data, isLoading, isError } = useQuery({
    queryKey: ['etat-locatif', date, selectedSciId],
    queryFn: async () => (await etatLocatifAPI.get({ date, sci_id: selectedSciId ?? undefined })).data as { date: string; lignes: Ligne[] },
  })
  const lignes = data?.lignes ?? []

  const horizon = useMemo(() => ajouterMois(date, 6), [date])
  const ref = useMemo(() => new Date(`${date}T00:00:00`), [date])
  const dansSixMois = (iso: string | null) => {
    if (!iso) return false
    const d = new Date(`${iso}T00:00:00`)
    return d >= ref && d <= horizon
  }

  const statutDe = (l: Ligne): StatutLot => {
    if (!l.bail_id) return 'vacant'
    if (num(l.solde_du) > 0.005) return 'impaye'
    if (dansSixMois(l.end_date)) return 'fin_proche'
    return 'loue'
  }

  // Indicateurs sur les lots distincts (un immeuble peut appartenir à plusieurs SCI)
  const kpis = useMemo(() => {
    const vus = new Map<number, Ligne>()
    lignes.forEach(l => { if (!vus.has(l.lot_id)) vus.set(l.lot_id, l) })
    const lots = [...vus.values()]
    const loues = lots.filter(l => l.bail_id)
    const surfTot = lots.reduce((s, l) => s + num(l.surface), 0)
    const surfLouee = loues.reduce((s, l) => s + num(l.surface), 0)
    const finBail = loues.filter(l => dansSixMois(l.end_date)).length
    const triennales = loues.filter(l => dansSixMois(l.prochaine_triennale)).length
    const prochaineTri = loues.map(l => l.prochaine_triennale).filter(Boolean).sort()[0] ?? null
    return {
      nbLots: lots.length,
      nbLoues: loues.length,
      nbVacants: lots.length - loues.length,
      surfTot, surfLouee,
      loyerAnnuel: loues.reduce((s, l) => s + num(l.loyer_mensuel) * 12, 0),
      loyerMensuel: loues.reduce((s, l) => s + num(l.loyer_mensuel), 0),
      chargesMensuelles: loues.reduce((s, l) => s + num(l.charges_mensuelles), 0),
      finBail, triennales, prochaineTri,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lignes, date])

  // Colonnes facultatives : masquées si aucune donnée. Indexation, budget de
  // charges et taxe foncière font l'état locatif complet : affichés dès qu'un
  // lot est loué, un tiret signalant ce qui reste à renseigner sur le bail.
  const avecBail = lignes.some(l => l.bail_id)
  const cols = useMemo(() => ({
    charges: lignes.some(l => num(l.charges_mensuelles) > 0),
    depot: lignes.some(l => num(l.depot_garantie) > 0),
    indexation: avecBail,
    refact: avecBail,
    type: lignes.some(l => l.lot_type),
  }), [lignes])

  const filtrees = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    return lignes.filter(l => {
      if (filtreStatut && statutDe(l) !== filtreStatut) return false
      if (!q) return true
      return [l.locataire_nom, l.lot_code, l.lot_name, l.immeuble_name, l.bail_code]
        .some(v => v && v.toLowerCase().includes(q))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lignes, recherche, filtreStatut, date])

  // Regroupement SCI → immeuble
  const groupes = useMemo(() => {
    const parSci: { sci: Ligne; immeubles: { imm: Ligne; lots: Ligne[] }[] }[] = []
    filtrees.forEach(l => {
      let g = parSci.find(x => x.sci.sci_id === l.sci_id)
      if (!g) { g = { sci: l, immeubles: [] }; parSci.push(g) }
      let im = g.immeubles.find(x => x.imm.immeuble_id === l.immeuble_id)
      if (!im) { im = { imm: l, lots: [] }; g.immeubles.push(im) }
      im.lots.push(l)
    })
    return parSci
  }, [filtrees])

  const totalFiltre = useMemo(() => {
    const vus = new Set<number>()
    let loyer = 0, charges = 0, depot = 0, budget = 0, taxe = 0
    filtrees.forEach(l => {
      if (vus.has(l.lot_id)) return
      vus.add(l.lot_id)
      loyer += num(l.loyer_mensuel); charges += num(l.charges_mensuelles); depot += num(l.depot_garantie)
      budget += num(l.budget_charges_annuel); taxe += num(l.taxe_fonciere_annuelle)
    })
    return { loyer, charges, depot, budget, taxe }
  }, [filtrees])

  if (isLoading) {
    return <div className="flex justify-center py-16"><Spinner size={24} /></div>
  }
  if (isError) {
    return <div className="card"><EmptyState title="L'état locatif n'a pas pu être chargé" hint="Réessayez dans un instant." /></div>
  }

  if (lignes.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={KeyRound} title="Aucun lot pour l'instant"
          hint="L'état locatif se remplit dès que des lots sont rattachés à vos SCI." />
        <div className="flex justify-center gap-2 pb-8 -mt-4">
          <Link to="/import-global" className="btn-secondary"><Download size={16} strokeWidth={1.5} aria-hidden /> Import données</Link>
          <button type="button" className="btn-ghost" onClick={onGoLots}><Plus size={16} strokeWidth={1.5} aria-hidden /> Créer un lot</button>
        </div>
      </div>
    )
  }

  const colCount = 5 + (cols.charges ? 1 : 0) + (cols.depot ? 1 : 0) + (cols.indexation ? 1 : 0) + (cols.refact ? 2 : 0)
  // Montant facultatif d'un bail : tiret si non renseigné
  const aRenseigner = (l: Ligne, v: string | null) => (!l.bail_id ? '' : v == null ? <span className="text-neutral-400">–</span> : fmtMontant(v))
  const multiSci = groupes.length > 1 || !selectedSciId
  const occLots = kpis.nbLots ? (kpis.nbLoues / kpis.nbLots) * 100 : 0
  const occSurf = kpis.surfTot ? (kpis.surfLouee / kpis.surfTot) * 100 : 0

  const montant = (v: string | number | null) => (v == null || v === '' ? '' : fmtMontant(v))

  return (
    <div>
      {/* Indicateurs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <KpiTile label="Loyer annuel HT" value={fmtMontant(kpis.loyerAnnuel, 0)} icon={Euro}
          hint={`${fmtMontant(kpis.loyerMensuel, 0)} par mois`} />
        <KpiTile label="Taux d'occupation" value={fmtPourcent(occLots, 1)} icon={Percent}
          hint={kpis.surfTot > 0
            ? `${kpis.nbLoues} lot${kpis.nbLoues > 1 ? 's' : ''} sur ${kpis.nbLots} · ${fmtPourcent(occSurf, 1)} en surface`
            : `${kpis.nbLoues} lot${kpis.nbLoues > 1 ? 's' : ''} sur ${kpis.nbLots}`} />
        <KpiTile label="Lots vacants" value={fmtNombre(kpis.nbVacants)} icon={DoorOpen}
          hint={kpis.nbVacants > 0 && kpis.surfTot > 0 ? `${fmtNombre(kpis.surfTot - kpis.surfLouee)} m² disponibles` : undefined} />
        <KpiTile label="Fins de bail sous 6 mois" value={fmtNombre(kpis.finBail)} icon={CalendarClock}
          hint={kpis.triennales > 0
            ? `${kpis.triennales} échéance${kpis.triennales > 1 ? 's' : ''} triennale${kpis.triennales > 1 ? 's' : ''} aussi`
            : kpis.prochaineTri ? `Prochaine triennale le ${fmtDate(kpis.prochaineTri)}` : undefined} />
      </div>

      <div className="card">
        {/* Barre de recherche et filtre */}
        <div className="px-5 py-3.5 border-b flex flex-wrap items-center gap-3" style={{ borderColor: '#E5E5E5' }}>
          <h3 className="section-title text-sm mr-auto">État locatif au {fmtDate(date)}</h3>
          <div className="relative">
            <Search size={16} strokeWidth={1.5} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500" aria-hidden />
            <input type="search" value={recherche} onChange={e => setRecherche(e.target.value)}
              placeholder="Locataire, lot…" aria-label="Rechercher un locataire ou un lot"
              className="input-field pl-8" style={{ width: 220 }} />
          </div>
          <select value={filtreStatut} onChange={e => setFiltreStatut(e.target.value as '' | StatutLot)}
            className="input-field" style={{ width: 150 }} aria-label="Filtrer par statut">
            <option value="">Tous les statuts</option>
            {(Object.keys(STATUTS) as StatutLot[]).map(k => <option key={k} value={k}>{STATUTS[k].label}</option>)}
          </select>
        </div>

        {filtrees.length === 0 ? (
          <EmptyState title="Aucun lot ne correspond" hint="Modifiez la recherche ou le filtre de statut." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili [&_td]:!px-3 [&_th]:!px-3">
              <thead>
                <tr>
                  <th>Lot</th>
                  <th>Locataire</th>
                  <th>Bail</th>
                  <th className="num">Loyer HT / mois</th>
                  {cols.charges && <th className="num">Charges / mois</th>}
                  {cols.depot && <th className="num">Dépôt garantie</th>}
                  {cols.refact && <th className="num">Budget charges<br />/ an</th>}
                  {cols.refact && <th className="num">Taxe foncière<br />/ an</th>}
                  {cols.indexation && <th>Indexation</th>}
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {groupes.map(g => {
                  const lotsSci = g.immeubles.flatMap(i => i.lots)
                  const stLoyer = lotsSci.reduce((s, l) => s + num(l.loyer_mensuel), 0)
                  const stCharges = lotsSci.reduce((s, l) => s + num(l.charges_mensuelles), 0)
                  const stDepot = lotsSci.reduce((s, l) => s + num(l.depot_garantie), 0)
                  const stBudget = lotsSci.reduce((s, l) => s + num(l.budget_charges_annuel), 0)
                  const stTaxe = lotsSci.reduce((s, l) => s + num(l.taxe_fonciere_annuelle), 0)
                  return (
                    <Fragment key={`sci-${g.sci.sci_id}`}>
                      {multiSci && (
                        <tr style={{ backgroundColor: '#F2F2F2' }}>
                          <td colSpan={colCount} className="font-heading font-semibold text-neutral-900">
                            {g.sci.sci_name}
                            <span className="ml-2 text-xs font-normal text-neutral-500">{g.sci.sci_code}</span>
                          </td>
                        </tr>
                      )}
                      {g.immeubles.map(im => (
                        <Fragment key={`imm-${g.sci.sci_id}-${im.imm.immeuble_id}`}>
                          <tr style={{ backgroundColor: '#FAFAFA' }}>
                            <td colSpan={colCount} className="text-xs font-semibold uppercase tracking-[0.06em] text-neutral-700">
                              {im.imm.immeuble_name}
                              {im.imm.immeuble_city && <span className="ml-2 normal-case tracking-normal font-normal text-neutral-500">{im.imm.immeuble_city}</span>}
                            </td>
                          </tr>
                          {im.lots.map(l => {
                            const st = statutDe(l)
                            const ouvrir = () => (l.bail_id ? onOpenBail(l.bail_id) : onOpenLot(l.lot_id))
                            return (
                              <tr key={`lot-${g.sci.sci_id}-${l.lot_id}`} className="table-row-hover cursor-pointer"
                                tabIndex={0} onClick={ouvrir}
                                onKeyDown={e => { if (e.key === 'Enter') ouvrir() }}
                                title={l.bail_id ? 'Ouvrir le bail' : 'Ouvrir le lot'}>
                                <td style={{ minWidth: 170 }}>
                                  <div className="font-medium text-neutral-900 whitespace-nowrap">{l.lot_code}</div>
                                  <div className="text-xs text-neutral-500 tabular-nums">
                                    {[l.lot_name, cols.type && l.lot_type ? (TYPES_LOT[l.lot_type] ?? l.lot_type) : null, num(l.surface) > 0 ? `${fmtNombre(l.surface)} m²` : null].filter(Boolean).join(' · ')}
                                  </div>
                                </td>
                                <td className={l.locataire_nom ? 'text-neutral-900' : 'text-neutral-500'} style={{ minWidth: 140 }}>
                                  {l.locataire_nom || ''}
                                </td>
                                <td className="tabular-nums whitespace-nowrap">
                                  {l.bail_id ? `${fmtDate(l.start_date)} – ${l.end_date ? fmtDate(l.end_date) : 'sans terme'}` : ''}
                                  {l.prochaine_triennale && (
                                    <div className="text-xs text-neutral-500">Triennale {fmtDate(l.prochaine_triennale)}</div>
                                  )}
                                </td>
                                <td className="num">
                                  {montant(l.loyer_mensuel)}
                                  {l.bail_id && l.quittancement_frequency && l.quittancement_frequency !== 'mensuel' && (
                                    <div className="text-xs text-neutral-500 whitespace-nowrap">
                                      {fmtMontant(l.loyer_ht)} par {l.quittancement_frequency === 'trimestriel' ? 'trimestre' : 'an'}
                                    </div>
                                  )}
                                </td>
                                {cols.charges && <td className="num">{num(l.charges_mensuelles) > 0 ? fmtMontant(l.charges_mensuelles) : ''}</td>}
                                {cols.depot && <td className="num">{num(l.depot_garantie) > 0 ? fmtMontant(l.depot_garantie) : ''}</td>}
                                {cols.refact && <td className="num">{aRenseigner(l, l.budget_charges_annuel)}</td>}
                                {cols.refact && <td className="num">{aRenseigner(l, l.taxe_fonciere_annuelle)}</td>}
                                {cols.indexation && (
                                  <td className="tabular-nums whitespace-nowrap text-xs">
                                    {l.bail_id && (l.last_indexation_date
                                      ? <div className="text-neutral-700">Dernière {fmtDate(l.last_indexation_date)}</div>
                                      : <div className="text-neutral-400">Dernière –</div>)}
                                    {l.prochaine_indexation && <div className="text-neutral-500">Prochaine {fmtDate(l.prochaine_indexation)}</div>}
                                  </td>
                                )}
                                <td className="whitespace-nowrap"><StatusBadge statut={STATUTS[st].badge}>{STATUTS[st].label}</StatusBadge></td>
                              </tr>
                            )
                          })}
                        </Fragment>
                      ))}
                      {multiSci && lotsSci.some(l => l.bail_id) && (
                        <tr>
                          <td colSpan={3} className="text-xs font-semibold text-neutral-700">Sous-total {g.sci.sci_name}</td>
                          <td className="num font-semibold">{fmtMontant(stLoyer)}</td>
                          {cols.charges && <td className="num font-semibold">{fmtMontant(stCharges)}</td>}
                          {cols.depot && <td className="num font-semibold">{fmtMontant(stDepot)}</td>}
                          {cols.refact && <td className="num font-semibold">{fmtMontant(stBudget)}</td>}
                          {cols.refact && <td className="num font-semibold">{fmtMontant(stTaxe)}</td>}
                          <td colSpan={1 + (cols.indexation ? 1 : 0)} />
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
                {filtrees.some(l => l.bail_id) && <tr style={{ backgroundColor: '#111111' }}>
                  <td colSpan={3} className="font-heading font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>
                    Total {filtreStatut || recherche ? 'sélection' : 'général'}
                    <span className="ml-2 text-xs font-normal" style={{ color: '#BDBDBD' }}>
                      soit {fmtMontant(totalFiltre.loyer * 12, 0)} HT par an
                    </span>
                  </td>
                  <td className="num font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>{fmtMontant(totalFiltre.loyer)}</td>
                  {cols.charges && <td className="num font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>{fmtMontant(totalFiltre.charges)}</td>}
                  {cols.depot && <td className="num font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>{fmtMontant(totalFiltre.depot)}</td>}
                  {cols.refact && <td className="num font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>{fmtMontant(totalFiltre.budget)}</td>}
                  {cols.refact && <td className="num font-semibold" style={{ color: '#FFFFFF', borderBottom: 0 }}>{fmtMontant(totalFiltre.taxe)}</td>}
                  <td colSpan={1 + (cols.indexation ? 1 : 0)} style={{ borderBottom: 0 }} />
                </tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
