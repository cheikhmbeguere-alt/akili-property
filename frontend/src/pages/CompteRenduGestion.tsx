import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { reportsAPI, immeublesAPI } from '../services/api'
import QuittancesEnAttente from '../components/QuittancesEnAttente'
import { PageHeader, StatusBadge, EmptyState, Spinner, fmtMontant, fmtPourcent, fmtSurface } from '../components/ui'
import { Home, CreditCard, TrendingUp, AlertTriangle, CheckCircle2, Calendar, CalendarRange, CalendarDays, Pin, FileSpreadsheet, Building2, ChevronRight, ChevronDown, FileText, type LucideIcon } from 'lucide-react'

const MOIS_FR = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
                 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']

const currentYear  = new Date().getFullYear()
const currentMonth = new Date().getMonth() + 1
const today        = new Date().toISOString().split('T')[0]
// First day of current month in YYYY-MM-DD format
const firstOfMonth = `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`

type CRGMode = 'mois' | 'borne' | 'annee' | 'date'

// ── Composants utilitaires ───────────────────────────────────────────────────

function KpiCard({ label, value, sub, icon: Icon, alerte }: {
  label: string; value: string; sub?: string; icon: LucideIcon; alerte?: boolean
}) {
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500 font-heading truncate">{label}</p>
        <Icon size={18} strokeWidth={1.5} className="text-neutral-700 flex-shrink-0" aria-hidden />
      </div>
      <p className="mt-2 text-xl font-semibold tabular-nums font-heading whitespace-nowrap" style={{ color: alerte ? '#B3261E' : '#111111' }}>{value}</p>
      {sub && <p className="text-xs mt-1 text-neutral-500">{sub}</p>}
    </div>
  )
}

function StatutBadge({ impaye }: { impaye: boolean }) {
  return <StatusBadge statut={impaye ? 'erreur' : 'succes'}>{impaye ? 'Impayé' : 'À jour'}</StatusBadge>
}

// ── Page principale ──────────────────────────────────────────────────────────

const MODES: { key: CRGMode; label: string; icon: LucideIcon }[] = [
  { key: 'mois',  label: 'Par mois',      icon: Calendar },
  { key: 'borne', label: 'Par période',   icon: CalendarRange },
  { key: 'annee', label: 'Année complète', icon: CalendarDays },
  { key: 'date',  label: 'Solde à date',  icon: Pin },
]

export default function CompteRenduGestion() {
  const [mode, setMode]             = useState<CRGMode>('mois')
  const [annee, setAnnee]           = useState(currentYear)
  const [mois, setMois]             = useState(currentMonth)
  const [dateBorne1, setDateBorne1] = useState(firstOfMonth)
  const [dateBorne2, setDateBorne2] = useState(today)
  const [dateRef, setDateRef]       = useState(today)
  const [immeubleId, setImmeubleId] = useState('')
  const [exporting, setExporting]   = useState(false)
  const [expanded, setExpanded]     = useState<Set<number>>(new Set())

  const toggleExpanded = (bailId: number) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(bailId)) next.delete(bailId)
      else next.add(bailId)
      return next
    })
  }

  // Paramètres de la requête (calculés selon le mode)
  const queryParams = useMemo(() => {
    const p: Record<string, any> = { mode }
    if (mode !== 'date' && mode !== 'borne') p.annee = annee
    if (mode === 'mois')  p.mois      = mois
    if (mode === 'borne') { p.date_debut = dateBorne1; p.date_fin = dateBorne2; }
    if (mode === 'date')  p.date_ref  = dateRef
    if (immeubleId)       p.immeuble_id = immeubleId
    return p
  }, [mode, annee, mois, dateBorne1, dateBorne2, dateRef, immeubleId])

  // Données CRG
  const { data, isLoading, error } = useQuery({
    queryKey: ['crg', queryParams],
    queryFn: async () => (await reportsAPI.getCompteRenduGestion(queryParams)).data,
    staleTime: 30_000,
  })

  // Liste des immeubles pour le filtre
  const { data: immeubles = [] } = useQuery({
    queryKey: ['immeubles'],
    queryFn: async () => (await immeublesAPI.getAll()).data,
  })

  // Grouper les baux par immeuble
  const groups = useMemo(() => {
    if (!data?.baux?.length) return []
    const map = new Map<number, { immeuble_name: string; sci_name: string | null; baux: any[] }>()
    for (const b of data.baux) {
      if (!map.has(b.immeuble_id)) {
        map.set(b.immeuble_id, { immeuble_name: b.immeuble_name, sci_name: b.sci_name ?? null, baux: [] })
      }
      map.get(b.immeuble_id)!.baux.push(b)
    }
    return Array.from(map.values())
  }, [data])

  // Regrouper les immeubles par SCI (le backend trie déjà par SCI)
  const sciGroups = useMemo(() => {
    const out: { sci_name: string | null; groups: typeof groups }[] = []
    for (const g of groups) {
      const last = out[out.length - 1]
      if (last && last.sci_name === g.sci_name) last.groups.push(g)
      else out.push({ sci_name: g.sci_name, groups: [g] })
    }
    return out
  }, [groups])

  const periodeLabel = data?.periode?.label ?? ''
  const isDateMode   = mode === 'date'

  // Export Excel
  const handleExport = async () => {
    setExporting(true)
    try {
      const blob = await reportsAPI.exportCRG({ ...queryParams, immeuble_id: immeubleId ? parseInt(immeubleId) : undefined })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      const slug = mode === 'date'  ? `a-date-${dateRef}`
                 : mode === 'borne' ? `borne-${dateBorne1}-${dateBorne2}`
                 : mode === 'annee' ? `annee-${annee}`
                 : `${MOIS_FR[mois].toLowerCase()}-${annee}`
      a.download = `crg-${slug}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Export téléchargé')
    } catch {
      toast.error("Erreur lors de l'export")
    } finally {
      setExporting(false)
    }
  }

  const kpis = data?.kpis
  const fmt  = (n: number) => fmtMontant(n ?? 0)

  return (
    <div>
      <PageHeader
        title="Compte rendu de gestion"
        subtitle={periodeLabel ? `Période : ${periodeLabel}` : 'Synthèse des encaissements et soldes'}
        actions={
          <button
            onClick={handleExport}
            disabled={exporting || isLoading || !data}
            className="btn-primary"
          >
            <FileSpreadsheet size={16} strokeWidth={1.5} aria-hidden />
            {exporting ? 'Export…' : 'Exporter Excel'}
          </button>
        }
      />

      {/* ── Sélecteur de mode ────────────────────────────────────────────── */}
      <div className="card p-4 mb-4">
        <p className="text-[11px] font-semibold mb-3 uppercase tracking-[0.08em] font-heading text-neutral-500">Vision</p>
        <div className="flex flex-wrap gap-2">
          {MODES.map(m => (
            <button
              key={m.key}
              onClick={() => setMode(m.key)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-sm font-medium transition-colors"
              style={{
                backgroundColor: mode === m.key ? '#111111' : '#fff',
                color: mode === m.key ? '#fff' : '#2B2B2B',
                border: `1px solid ${mode === m.key ? '#111111' : '#CFCFCF'}`,
              }}
            >
              <m.icon size={16} strokeWidth={1.5} aria-hidden /> {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Filtres ──────────────────────────────────────────────────────── */}
      <div className="card p-4 mb-6">
        <div className="flex flex-wrap gap-4 items-end">

          {/* Mois (mode mois uniquement) */}
          {mode === 'mois' && (
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Mois</label>
              <select
                value={mois}
                onChange={e => setMois(Number(e.target.value))}
                className="input-field" style={{ minWidth: '130px' }}
              >
                {MOIS_FR.slice(1).map((m, i) => (
                  <option key={i + 1} value={i + 1}>{m}</option>
                ))}
              </select>
            </div>
          )}

          {/* Plage de dates (mode borne uniquement) */}
          {mode === 'borne' && (
            <>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Date de début</label>
                <input
                  type="date"
                  lang="fr"
                  value={dateBorne1}
                  onChange={e => setDateBorne1(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Date de fin</label>
                <input
                  type="date"
                  lang="fr"
                  value={dateBorne2}
                  onChange={e => setDateBorne2(e.target.value)}
                  className="input-field"
                />
              </div>
            </>
          )}

          {/* Date de référence (mode date uniquement) */}
          {mode === 'date' && (
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>
                Date de référence
              </label>
              <input
                type="date"
                  lang="fr"
                value={dateRef}
                onChange={e => setDateRef(e.target.value)}
                className="input-field"
              />
              <p className="text-xs mt-1" style={{ color: '#A3A3A3' }}>
                Cumul du 1ᵉʳ loyer jusqu'à cette date
              </p>
            </div>
          )}

          {/* Année (modes mois et annee uniquement) */}
          {(mode === 'mois' || mode === 'annee') && (
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année</label>
              <input
                type="number"
                min="2020" max="2099"
                value={annee}
                onChange={e => setAnnee(Number(e.target.value))}
                className="input-field w-24"
              />
            </div>
          )}

          {/* Filtre immeuble */}
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Immeuble</label>
            <select
              value={immeubleId}
              onChange={e => setImmeubleId(e.target.value)}
              className="input-field" style={{ minWidth: '180px' }}
            >
              <option value="">Tous les immeubles</option>
              {immeubles.map((im: any) => (
                <option key={im.id} value={im.id}>
                  {im.sci_links?.length ? `${im.sci_links.map((l: any) => l.sci_name).join(', ')} · ${im.name}` : im.name}
                </option>
              ))}
            </select>
          </div>

          {/* Label période (desktop) */}
          {periodeLabel && (
            <div className="ml-auto hidden sm:block">
              <p className="text-sm" style={{ color: '#6B6B6B' }}>
                Période : <strong style={{ color: '#111111' }}>{periodeLabel}</strong>
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── KPI Cards ────────────────────────────────────────────────────── */}
      {kpis && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <KpiCard
            label="Loyers attendus"
            value={fmt(kpis.total_attendu)}
            sub={`${kpis.nb_baux_actifs} baux actifs`}
            icon={Home}
          />
          <KpiCard
            label="Total encaissé"
            value={fmt(kpis.total_encaisse)}
            sub={periodeLabel}
            icon={CreditCard}
          />
          <KpiCard
            label="Taux de recouvrement"
            value={fmtPourcent(kpis.taux_recouvrement)}
            sub={
              kpis.taux_recouvrement >= 100 ? 'Complet' :
              kpis.taux_recouvrement >= 80  ? 'Partiel' : 'Insuffisant'
            }
            icon={TrendingUp}
          />
          <KpiCard
            label={isDateMode ? 'Impayés cumulés' : 'Impayés de la période'}
            value={fmt(kpis.total_impayes)}
            sub={`${kpis.nb_lots_vacants} lot${kpis.nb_lots_vacants !== 1 ? 's' : ''} vacant${kpis.nb_lots_vacants !== 1 ? 's' : ''}`}
            icon={kpis.total_impayes > 0 ? AlertTriangle : CheckCircle2}
            alerte={kpis.total_impayes > 0}
          />
        </div>
      )}

      {/* ── Tableau principal ─────────────────────────────────────────────── */}
      {isLoading ? (
        <div className="card p-12 flex items-center justify-center">
          <Spinner />
        </div>
      ) : error ? (
        <div className="card p-12 flex flex-col items-center justify-center">
          <p className="text-sm" style={{ color: '#B3261E' }}>Erreur lors du chargement</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="card">
          <EmptyState icon={FileText} title="Aucun bail actif pour cette période" />
        </div>
      ) : (
        <div className="space-y-8 mb-6">
          {sciGroups.map(sg => {
            const bauxSci    = sg.groups.flatMap(g => g.baux)
            const sciAttendu = bauxSci.reduce((s: number, b: any) => s + b.loyer_attendu, 0)
            const sciEnc     = bauxSci.reduce((s: number, b: any) => s + b.encaisse_periode, 0)
            const sciSolde   = bauxSci.reduce((s: number, b: any) => s + b.solde_periode, 0)
            return (
            <section key={sg.sci_name ?? '—'}>
              {/* En-tête SCI : nom une seule fois, total de la SCI à droite */}
              <div className="mb-3">
                <div className="h-[3px] w-12 bg-akili-gold mb-2" aria-hidden />
                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                  <h2 className="font-heading font-semibold text-base text-neutral-900">{sg.sci_name ?? 'Sans SCI'}</h2>
                  <span className="text-xs" style={{ color: '#6B6B6B' }}>
                    {sg.groups.length} immeuble{sg.groups.length !== 1 ? 's' : ''} · {bauxSci.length} bail{bauxSci.length !== 1 ? 's' : ''}
                  </span>
                  <div className="ml-auto flex gap-6 text-xs tabular-nums">
                    <span style={{ color: '#6B6B6B' }}>Attendu <strong className="font-semibold" style={{ color: '#111111' }}>{fmt(sciAttendu)}</strong></span>
                    <span style={{ color: '#6B6B6B' }}>Encaissé <strong className="font-semibold" style={{ color: '#111111' }}>{fmt(sciEnc)}</strong></span>
                    <span style={{ color: '#6B6B6B' }}>Solde <strong className="font-semibold" style={{ color: sciSolde > 0.01 ? '#B3261E' : '#111111' }}>{sciSolde > 0.01 ? `+${fmt(sciSolde)}` : fmt(sciSolde)}</strong></span>
                  </div>
                </div>
              </div>
              <div className="space-y-4">
          {sg.groups.map(group => {
            const totalAttendu = group.baux.reduce((s: number, b: any) => s + b.loyer_attendu, 0)
            const totalEnc     = group.baux.reduce((s: number, b: any) => s + b.encaisse_periode, 0)
            const totalSolde   = group.baux.reduce((s: number, b: any) => s + b.solde_periode, 0)
            const nbImpayes    = group.baux.filter((b: any) => b.solde_periode > 0.01).length

            return (
              <div key={group.immeuble_name} className="card overflow-hidden">

                {/* En-tête immeuble */}
                <div className="px-5 py-3 flex items-center gap-3 border-b border-neutral-200 bg-akili-ivory">
                  <Building2 size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
                  <span className="font-semibold text-sm font-heading text-neutral-900">{group.immeuble_name}</span>
                  <span className="text-xs" style={{ color: '#6B6B6B' }}>
                    {group.baux.length} bail{group.baux.length !== 1 ? 's' : ''}
                  </span>
                  {nbImpayes > 0 && (
                    <span className="ml-auto"><StatusBadge statut="erreur">
                      {nbImpayes} impayé{nbImpayes !== 1 ? 's' : ''}
                    </StatusBadge></span>
                  )}
                </div>

                {/* Table */}
                <div className="overflow-x-auto">
                  <table className="table-akili" style={{ minWidth: isDateMode ? '860px' : '740px' }}>
                    <thead>
                      <tr>
                        <th className="w-8" />
                        <th style={{ textAlign: 'left' }}>Lot</th>
                        <th style={{ textAlign: 'left' }}>Locataire</th>
                        <th style={{ textAlign: 'left' }}>N° Bail</th>
                        <th style={{ textAlign: 'right' }}>Mensuel</th>
                        {isDateMode && (
                          <th style={{ textAlign: 'right' }}>
                            Mois actifs
                          </th>
                        )}
                        <th style={{ textAlign: 'right' }}>
                          {isDateMode ? 'Total dû' : 'Attendu'}
                        </th>
                        <th style={{ textAlign: 'right' }}>Encaissé</th>
                        <th style={{ textAlign: 'right' }}>Solde</th>
                        <th style={{ textAlign: 'center' }}>Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.baux.map((b: any) => {
                        const isImpaye = b.solde_periode > 0.01
                        const isOpen   = expanded.has(b.bail_id)
                        const nbCols   = isDateMode ? 10 : 9
                        return (
                          <>
                            <tr key={b.bail_id}
                              style={{
                                backgroundColor: '#fff',
                              }}>
                              {/* Bouton expand (seulement si impayé) */}
                              <td className="px-3">
                                {isImpaye && (
                                  <button
                                    onClick={() => toggleExpanded(b.bail_id)}
                                    className="flex items-center justify-center w-6 h-6 rounded-sm border transition-colors"
                                    style={{
                                      borderColor:     isOpen ? '#AF9500' : '#CFCFCF',
                                      backgroundColor: '#fff',
                                      color:           '#2B2B2B',
                                    }}
                                    title={isOpen ? 'Masquer les factures' : 'Voir les factures en attente'}
                                  >
                                    {isOpen ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
                                  </button>
                                )}
                              </td>
                              <td>
                                <p className="font-semibold text-xs" style={{ color: '#111111' }}>{b.lot_code}</p>
                                <p className="text-xs" style={{ color: '#A3A3A3' }}>{b.lot_name || b.lot_type || ''}</p>
                              </td>
                              <td>
                                <p className="text-xs" style={{ color: '#111111' }}>{b.locataire_nom}</p>
                                <p className="text-xs" style={{ color: '#A3A3A3' }}>
                                  {b.locataire_type === 'entreprise' ? 'Entreprise' : 'Particulier'}
                                </p>
                              </td>
                              <td className="text-xs" style={{ color: '#6B6B6B' }}>{b.bail_code}</td>
                              <td className="num text-xs font-medium" style={{ color: '#111111' }}>
                                {fmt(b.loyer_mensuel)}
                              </td>
                              {isDateMode && (
                                <td className="num text-xs font-medium" style={{ color: '#6B6B6B' }}>
                                  {b.nb_mois ?? '—'} mois
                                </td>
                              )}
                              <td className="num text-xs font-semibold" style={{ color: '#111111' }}>
                                {fmt(b.loyer_attendu)}
                              </td>
                              <td className="num">
                                <span className="text-xs font-semibold" style={{ color: '#111111' }}>
                                  {fmt(b.encaisse_periode)}
                                </span>
                                {b.nb_encaissements > 0 && (
                                  <p className="text-xs" style={{ color: '#A3A3A3' }}>
                                    {b.nb_encaissements} mvt{b.nb_encaissements !== 1 ? 's' : ''}
                                  </p>
                                )}
                              </td>
                              <td className="num text-xs font-semibold"
                                style={{ color: isImpaye ? '#B3261E' : '#111111' }}>
                                {isImpaye ? `+${fmt(b.solde_periode)}` : fmt(b.solde_periode)}
                              </td>
                              <td className="text-center">
                                <StatutBadge impaye={isImpaye} />
                              </td>
                            </tr>

                            {/* Ligne dépliable : factures en attente */}
                            {isOpen && <QuittancesEnAttente bailId={b.bail_id} colSpan={nbCols} />}
                          </>
                        )
                      })}
                    </tbody>

                    {/* Sous-total immeuble */}
                    <tfoot>
                      <tr className="font-heading" style={{ backgroundColor: '#F8F5EC', borderTop: '1px solid #111111' }}>
                        <td />
                        <td colSpan={4}
                          className="px-4 py-2.5 text-xs font-semibold"
                          style={{ color: '#2B2B2B' }}>
                          Sous-total {group.immeuble_name}
                        </td>
                        {isDateMode && <td className="px-4 py-2.5" />}
                        <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-xs font-semibold" style={{ color: '#111111' }}>
                          {fmt(totalAttendu)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-xs font-semibold" style={{ color: '#111111' }}>
                          {fmt(totalEnc)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-xs font-semibold"
                          style={{ color: totalSolde > 0.01 ? '#B3261E' : '#111111' }}>
                          {totalSolde > 0.01 ? `+${fmt(totalSolde)}` : fmt(totalSolde)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )
          })}
              </div>
            </section>
            )
          })}
        </div>
      )}

      {/* ── Lots vacants ─────────────────────────────────────────────────── */}
      {data?.lots_vacants?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-5 py-3 flex items-center gap-3 border-b border-neutral-200 bg-akili-ivory">
            <Building2 size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
            <span className="font-semibold text-sm font-heading text-neutral-900">
              Lots vacants · {data.lots_vacants.length} lot{data.lots_vacants.length !== 1 ? 's' : ''}
            </span>
            <span className="ml-auto"><StatusBadge statut="attention">Vacant</StatusBadge></span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>SCI</th>
                  <th style={{ textAlign: 'left' }}>Immeuble</th>
                  <th style={{ textAlign: 'left' }}>Lot</th>
                  <th style={{ textAlign: 'left' }}>Désignation</th>
                  <th style={{ textAlign: 'left' }}>Type</th>
                  <th style={{ textAlign: 'right' }}>Surface</th>
                </tr>
              </thead>
              <tbody>
                {data.lots_vacants.map((v: any, i: number) => (
                  <tr key={i} className="table-row-hover">
                    <td className="px-4 py-2.5 text-xs font-semibold" style={{ color: '#111111' }}>{v.sci_name || '—'}</td>
                    <td className="px-4 py-2.5 text-xs" style={{ color: '#2B2B2B' }}>{v.immeuble_name}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold" style={{ color: '#111111' }}>{v.lot_code}</td>
                    <td className="px-4 py-2.5 text-xs" style={{ color: '#6B6B6B' }}>{v.lot_name || '—'}</td>
                    <td className="px-4 py-2.5 text-xs" style={{ color: '#6B6B6B' }}>{v.lot_type || '—'}</td>
                    <td className="num text-xs" style={{ color: '#6B6B6B' }}>
                      {v.surface ? fmtSurface(parseFloat(v.surface)) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
