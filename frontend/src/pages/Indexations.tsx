import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { indexationAPI } from '../services/api'
import Protect from '../components/Protect'
import { Zap, RefreshCw, Search, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Plus, ArrowRight } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, fmtMontant, fmtNombre } from '../components/ui'

type Tab = 'a-faire' | 'historique' | 'indices' | 'rattrapage'

// En-têtes de colonnes chiffrées (alignées à droite)
const NUM_HEADERS = new Set(['Loyer actuel', 'Variation', 'Nouveau loyer', 'Ancien loyer', 'Coefficient', 'Loyer mensuel avant', 'Loyer mensuel après', 'Loyer annuel'])

// ─── Modal saisie valeur indice ───────────────────────────────────────────────
function AddIndiceValueModal({ indice, onClose, onSaved }: { indice: any; onClose: () => void; onSaved: () => void }) {
  const currentYear    = new Date().getFullYear()
  const currentQuarter = Math.ceil((new Date().getMonth() + 1) / 3)
  const [year, setYear]       = useState(currentYear)
  const [quarter, setQuarter] = useState(currentQuarter)
  const [value, setValue]     = useState('')
  const [pubDate, setPubDate] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await indexationAPI.addIndiceValue(indice.id, { year, quarter, value: parseFloat(value), publication_date: pubDate || null })
      toast.success(`Valeur ${indice.code} T${quarter} ${year} enregistrée`)
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  const inputCls = 'input-field'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white rounded border border-neutral-200 shadow-xl w-full max-w-sm p-6">
        <h2 className="text-base font-bold mb-5" style={{ color: '#111111' }}>
          Ajouter une valeur — {indice.code}
        </h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année</label>
              <input type="number" value={year} onChange={e => setYear(+e.target.value)}
                className={inputCls} required />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Trimestre</label>
              <select value={quarter} onChange={e => setQuarter(+e.target.value)}
                className={inputCls}>
                {[1,2,3,4].map(q => <option key={q} value={q}>T{q}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Valeur publiée *</label>
            <input type="number" step="0.0001" value={value} onChange={e => setValue(e.target.value)}
              className={inputCls} placeholder="ex : 122,45" required />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Date de publication</label>
            <input type="date" value={pubDate} onChange={e => setPubDate(e.target.value)}
              className={inputCls} />
          </div>
          <div className="flex justify-end gap-3 pt-1">
            <button type="button" onClick={onClose}
              className="btn-secondary">
              Annuler
            </button>
            <button type="submit" disabled={loading}
              className="btn-primary">
              {loading ? '…' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ─── Page principale ──────────────────────────────────────────────────────────
export default function Indexations() {
  const [tab, setTab]                 = useState<Tab>('a-faire')
  const [selectedIndice, setSelectedIndice] = useState<any>(null)
  const [applying, setApplying]       = useState<Set<number>>(new Set())
  const [syncing, setSyncing]         = useState(false)
  const [rattrapageBailId, setRattrapageBailId] = useState<string>('')
  const [rattrapageData, setRattrapageData]     = useState<any>(null)
  const [loadingRattrapage, setLoadingRattrapage] = useState(false)
  const [applyingYear, setApplyingYear]           = useState<number | null>(null)
  const [lastApplied, setLastApplied]             = useState<{ year: number; loyer: number } | null>(null)
  const navigate                      = useNavigate()
  const queryClient                   = useQueryClient()

  const { data: aFaire = [], isLoading: loadingAFaire } = useQuery({
    queryKey: ['indexations-a-faire'],
    queryFn: () => indexationAPI.getAFaire().then(r => r.data),
  })

  const { data: historique = [], isLoading: loadingHisto } = useQuery({
    queryKey: ['indexations-historique'],
    queryFn: () => indexationAPI.getHistorique().then(r => r.data),
    enabled: tab === 'historique',
  })

  const { data: indices = [], isLoading: loadingIndices } = useQuery({
    queryKey: ['indices'],
    queryFn: () => indexationAPI.getIndices().then(r => r.data),
    enabled: tab === 'indices',
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['indexations-a-faire'] })
    queryClient.invalidateQueries({ queryKey: ['indexations-historique'] })
    queryClient.invalidateQueries({ queryKey: ['baux'] })
  }

  const handleLoadRattrapage = async () => {
    const id = parseInt(rattrapageBailId)
    if (!id) return toast.error('Saisissez un ID de bail')
    setLoadingRattrapage(true)
    setRattrapageData(null)
    try {
      const res = await indexationAPI.getRattrapage(id)
      setRattrapageData(res.data)
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Bail introuvable ou indexation non applicable')
    } finally {
      setLoadingRattrapage(false)
    }
  }

  const handleApplyRattrapage = async (row: any) => {
    if (!row.can_apply || !rattrapageData) return
    setApplyingYear(row.year)
    try {
      await indexationAPI.apply(rattrapageData.bail_id, {
        nouveau_loyer_ht: row.nouveau_loyer,
        indice_ancien:    row.indice_ancien,
        indice_nouveau:   row.indice_nouveau,
        indexation_date:  row.anniversary_date,
        notes:            `Rattrapage ${row.year}`,
      })
      // Confirmation inline + toast
      setLastApplied({ year: row.year, loyer: row.nouveau_loyer })
      setTimeout(() => setLastApplied(null), 4000)
      toast.success(`Indexation ${row.year} appliquée — loyer : ${formatEur(row.nouveau_loyer)}`)
      // Recharger le rattrapage pour mettre à jour
      const res = await indexationAPI.getRattrapage(rattrapageData.bail_id)
      setRattrapageData(res.data)
      invalidate()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setApplyingYear(null)
    }
  }

  const handleApplyAllRattrapage = async () => {
    if (!rattrapageData) return
    const pending = rattrapageData.rows.filter((r: any) => r.can_apply)
    if (!pending.length) return toast('Aucune indexation à appliquer')
    // Appliquer en série (ordre chronologique)
    for (const row of pending) {
      setApplyingYear(row.year)
      try {
        await indexationAPI.apply(rattrapageData.bail_id, {
          nouveau_loyer_ht: row.nouveau_loyer,
          indice_ancien:    row.indice_ancien,
          indice_nouveau:   row.indice_nouveau,
          indexation_date:  row.anniversary_date,
          notes:            `Rattrapage ${row.year}`,
        })
      } catch (err: any) {
        toast.error(`Erreur ${row.year}: ${err?.response?.data?.error || 'Erreur'}`)
        break
      }
    }
    setApplyingYear(null)
    const res = await indexationAPI.getRattrapage(rattrapageData.bail_id)
    setRattrapageData(res.data)
    invalidate()
    toast.success(`${pending.length} indexation(s) de rattrapage appliquées`)
  }

  const handleApply = async (bail: any) => {
    if (!bail.nouveau_loyer_ht || !bail.indice_nouveau || !bail.indice_ancien) {
      return toast.error('Valeur d\'indice manquante — ajoutez-la dans l\'onglet Indices')
    }
    setApplying(s => new Set(s).add(bail.bail_id))
    try {
      await indexationAPI.apply(bail.bail_id, {
        nouveau_loyer_ht: bail.nouveau_loyer_ht,
        indice_ancien: bail.indice_ancien,
        indice_nouveau: bail.indice_nouveau,
      })
      toast.success(`Indexation appliquée — nouveau loyer : ${formatEur(bail.nouveau_loyer_ht)}/mois`)
      invalidate()
    } catch {
      toast.error('Erreur lors de l\'indexation')
    } finally {
      setApplying(s => { const n = new Set(s); n.delete(bail.bail_id); return n })
    }
  }

  const handleSyncInsee = async () => {
    setSyncing(true)
    try {
      const res = await indexationAPI.syncInsee()
      const { totalImported, details } = res.data
      const errors = details.filter((d: any) => d.error)
      if (totalImported > 0) {
        toast.success(`${totalImported} valeur(s) synchronisées depuis INSEE`)
      } else if (!errors.length) {
        toast('Indices déjà à jour')
      }
      if (errors.length) {
        errors.forEach((d: any) => toast.error(`${d.code} : ${d.error}`))
      }
      queryClient.invalidateQueries({ queryKey: ['indices'] })
      queryClient.invalidateQueries({ queryKey: ['indexations-a-faire'] })
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Erreur de synchronisation INSEE'
      toast.error(msg)
    } finally {
      setSyncing(false)
    }
  }

  const handleApplyAll = async () => {
    const eligible = aFaire.filter((b: any) => b.nouveau_loyer_ht && b.indice_nouveau && b.indice_ancien)
    if (!eligible.length) return toast.error('Aucun bail avec indice disponible')
    try {
      const res = await indexationAPI.applyBatch(eligible.map((b: any) => ({
        bail_id: b.bail_id,
        nouveau_loyer_ht: b.nouveau_loyer_ht,
        indice_ancien: b.indice_ancien,
        indice_nouveau: b.indice_nouveau,
      })))
      toast.success(`${res.data.applied} indexation(s) appliquée(s)`)
      if (res.data.errors?.length) res.data.errors.forEach((e: string) => toast.error(e))
      invalidate()
    } catch {
      toast.error('Erreur lors de l\'indexation en masse')
    }
  }

  const formatEur = (v: number | null) =>
    v != null ? fmtMontant(v) : '—'

  const formatPct = (v: number | null) =>
    v != null ? `${v > 0 ? '+' : ''}${fmtNombre(v, 2)}\u00A0%` : '—'

  const TABS: { id: Tab; label: string }[] = [
    { id: 'a-faire',    label: 'À faire' },
    { id: 'historique', label: 'Historique' },
    { id: 'indices',    label: 'Indices' },
    { id: 'rattrapage', label: 'Rattrapage' },
  ]

  const eligible = aFaire.filter((b: any) => b.nouveau_loyer_ht && b.indice_nouveau)
  // loyer_effectif = dernier nouveau_loyer ou loyer_ht de base si jamais indexé
  const loyerEffectif = (b: any) => b.loyer_effectif ?? b.loyer_ht

  return (
    <div>
      <PageHeader
        title="Indexation des loyers"
        subtitle="Révision annuelle des loyers selon l'indice de référence"
        actions={<>
          {tab === 'indices' && (
            <Protect minRole="admin">
              <button onClick={handleSyncInsee} disabled={syncing} className="btn-secondary">
                <RefreshCw size={16} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} aria-hidden />
                {syncing ? 'Synchronisation…' : 'Synchroniser INSEE'}
              </button>
            </Protect>
          )}
          {tab === 'a-faire' && aFaire.length > 0 && (
            <Protect minRole="editor">
              <button onClick={handleApplyAll} disabled={eligible.length === 0} className="btn-primary">
                <Zap size={16} strokeWidth={1.5} aria-hidden /> Appliquer tout ({eligible.length})
              </button>
            </Protect>
          )}
        </>}
      />

      {/* KPI banner */}
      {tab === 'a-faire' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-6">
          <KpiTile label="Indexations dues" value={aFaire.length} />
          <KpiTile label="Prêtes à appliquer" value={eligible.length} />
          <KpiTile label="Gain mensuel estimé"
            value={formatEur(eligible.reduce((s: number, b: any) => s + (b.nouveau_loyer_ht - loyerEffectif(b)), 0))} />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 mb-5 border-b border-neutral-200">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 transition-colors ${tab === t.id ? 'tab-active' : 'tab-inactive'}`}
            style={{ marginBottom: '-1px' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── À faire ── */}
      {tab === 'a-faire' && (
        <div className="card overflow-hidden">
          {loadingAFaire ? (
            <div className="flex justify-center py-16">
              <Spinner size={28} />
            </div>
          ) : aFaire.length === 0 ? (
            <EmptyState title="Tous les loyers sont à jour" hint="Aucune indexation due pour l'année en cours" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-akili">
                <thead>
                  <tr>
                    {['Locataire', 'Lot', 'Loyer actuel', 'Indice', 'Base → Nouveau', 'Variation', 'Nouveau loyer', 'Date prévue', 'Action'].map(h => (
                      <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : ''}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {aFaire.map((b: any) => {
                    const hasIndice = !!b.indice_nouveau
                    return (
                      <tr key={b.bail_id} className="table-row-hover">
                        <td className="px-4 py-3 font-medium" style={{ color: '#111111' }}>{b.locataire_nom}</td>
                        <td className="px-4 py-3">
                          <span className="text-xs font-medium" style={{ color: '#756400' }}>{b.lot_code}</span>
                          {b.lot_name && <span className="text-xs ml-1" style={{ color: '#6B6B6B' }}>· {b.lot_name}</span>}
                        </td>
                        <td className="px-4 py-3 font-medium num" style={{ color: '#111111' }}>
                          {formatEur(loyerEffectif(b))}
                          {b.loyer_effectif && b.loyer_effectif !== b.loyer_ht && (
                            <span className="block text-xs" style={{ color: '#6B6B6B' }}>
                              base {formatEur(b.loyer_ht)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="badge-termine">
                            {b.indice_code}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                          {hasIndice
                            ? <>{fmtNombre(b.indice_ancien, 2)} → <strong style={{ color: '#111111' }}>{fmtNombre(b.indice_nouveau, 2)}</strong></>
                            : <span className="badge-vacant">Valeur manquante</span>}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold num"
                          style={{ color: b.variation_pct < 0 ? '#B3261E' : '#111111' }}>
                          {formatPct(b.variation_pct)}
                        </td>
                        <td className="px-4 py-3 font-semibold num" style={{ color: '#111111' }}>
                          {hasIndice ? formatEur(b.nouveau_loyer_ht) : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                          {b.date_prevue ? new Date(b.date_prevue).toLocaleDateString('fr-FR') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Protect minRole="editor">
                            <button
                              onClick={() => handleApply(b)}
                              disabled={!hasIndice || applying.has(b.bail_id)}
                              className="btn-secondary !px-3 !py-1 text-xs">
                              {applying.has(b.bail_id) ? '…' : 'Appliquer'}
                            </button>
                          </Protect>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Historique ── */}
      {tab === 'historique' && (
        <div className="card overflow-hidden">
          {loadingHisto ? (
            <div className="flex justify-center py-16">
              <Spinner size={28} />
            </div>
          ) : historique.length === 0 ? (
            <EmptyState title="Aucune indexation enregistrée" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-akili">
                <thead>
                  <tr>
                    {['Date', 'Locataire', 'Lot', 'Indice', 'Ancien loyer', 'Nouveau loyer', 'Coefficient', 'Variation'].map(h => (
                      <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : ''}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {historique.map((ix: any) => {
                    const variation = (ix.coefficient - 1) * 100
                    return (
                      <tr key={ix.id} className="table-row-hover">
                        <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                          {new Date(ix.indexation_date).toLocaleDateString('fr-FR')}
                        </td>
                        <td className="px-4 py-3 font-medium" style={{ color: '#111111' }}>{ix.locataire_nom}</td>
                        <td className="px-4 py-3 text-xs font-medium" style={{ color: '#756400' }}>{ix.lot_code}</td>
                        <td className="px-4 py-3">
                          <span className="badge-termine">
                            {ix.indice_code}
                          </span>
                        </td>
                        <td className="px-4 py-3 num" style={{ color: '#6B6B6B' }}>{formatEur(ix.ancien_loyer_ht)}</td>
                        <td className="px-4 py-3 font-semibold num" style={{ color: '#111111' }}>{formatEur(ix.nouveau_loyer_ht)}</td>
                        <td className="px-4 py-3 text-xs num" style={{ color: '#6B6B6B' }}>
                          ×{fmtNombre(ix.coefficient, 4)}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold num"
                          style={{ color: variation < 0 ? '#B3261E' : '#111111' }}>
                          {formatPct(variation)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Indices ── */}
      {tab === 'indices' && (
        <div className="space-y-4">
          {loadingIndices ? (
            <div className="flex justify-center py-16">
              <Spinner size={28} />
            </div>
          ) : (
            indices.map((indice: any) => (
              <IndiceCard
                key={indice.id}
                indice={indice}
                onAddValue={() => setSelectedIndice(indice)}
              />
            ))
          )}
        </div>
      )}

      {/* ── Rattrapage ── */}
      {tab === 'rattrapage' && (
        <div className="space-y-5">
          {/* Sélection bail */}
          <div className="card p-5">
            <p className="text-sm font-semibold mb-3" style={{ color: '#111111' }}>
              Sélectionner un bail à rattraper
            </p>
            <div className="flex gap-3 items-end flex-wrap">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: '#6B6B6B' }}>ID Bail</label>
                <input
                  type="number" value={rattrapageBailId}
                  onChange={e => setRattrapageBailId(e.target.value)}
                  placeholder="ex: 1"
                  className="input-field !w-32"
                  onKeyDown={e => e.key === 'Enter' && handleLoadRattrapage()}
                />
              </div>
              <button
                onClick={handleLoadRattrapage}
                disabled={loadingRattrapage}
                className="btn-primary">
                <Search size={16} strokeWidth={1.5} aria-hidden /> {loadingRattrapage ? 'Chargement…' : 'Calculer'}
              </button>
              {rattrapageData && (
                <Protect minRole="editor">
                  <button
                    onClick={handleApplyAllRattrapage}
                    disabled={applyingYear !== null}
                    className="btn-secondary">
                    <Zap size={16} strokeWidth={1.5} aria-hidden /> Tout appliquer
                  </button>
                </Protect>
              )}
            </div>
          </div>

          {/* Résultats */}
          {rattrapageData && (
            <>
            {/* ── Bandeau statut indexation ── */}
            {(() => {
              const manquantes = rattrapageData.rows.filter((r: any) => !r.already_done && r.can_apply)
              const loyerAttendu = [...rattrapageData.rows].reverse().find((r: any) => r.nouveau_loyer)?.nouveau_loyer ?? null
              const loyerActuel = rattrapageData.loyer_reprise ?? rattrapageData.loyer_contractuel
              const hasRows = rattrapageData.rows.length > 0
              if (!hasRows) return null
              if (manquantes.length === 0) return (
                <div className="rounded-sm border px-5 py-4 flex items-center gap-3"
                  style={{ backgroundColor: '#E3F1E8', borderColor: '#E3F1E8' }}>
                  <CheckCircle2 size={20} strokeWidth={1.5} style={{ color: '#2E7D4F' }} aria-hidden />
                  <div>
                    <p className="text-sm font-semibold" style={{ color: '#2E7D4F' }}>Indexation à jour</p>
                    <p className="text-xs mt-0.5" style={{ color: '#2E7D4F' }}>
                      Toutes les années connues sont correctement indexées.
                      {loyerAttendu && <span> Loyer indexé : <strong>{formatEur(loyerAttendu)}</strong> / mois</span>}
                    </p>
                  </div>
                </div>
              )
              return (
                <div className="rounded-sm border px-5 py-4 flex items-start gap-3 justify-between flex-wrap"
                  style={{ backgroundColor: '#FBEBD6', borderColor: '#FBEBD6' }}>
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={20} strokeWidth={1.5} style={{ color: '#B26A00' }} className="shrink-0" aria-hidden />
                    <div>
                      <p className="text-sm font-semibold" style={{ color: '#B26A00' }}>
                        {manquantes.length} année{manquantes.length > 1 ? 's' : ''} non indexée{manquantes.length > 1 ? 's' : ''} détectée{manquantes.length > 1 ? 's' : ''}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: '#B26A00' }}>
                        Loyer actuel : <strong>{formatEur(loyerActuel)}</strong>
                        {loyerAttendu && <> · Loyer indexé attendu : <strong>{formatEur(loyerAttendu)}</strong></>}
                        {loyerAttendu && loyerActuel && <> · Écart : <strong>+{formatEur(loyerAttendu - loyerActuel)}</strong></>}
                      </p>
                    </div>
                  </div>
                  <Protect minRole="editor">
                    <button
                      onClick={handleApplyAllRattrapage}
                      disabled={applyingYear !== null}
                      className="btn-secondary whitespace-nowrap">
                      <Zap size={16} strokeWidth={1.5} aria-hidden /> {applyingYear !== null ? 'Application…' : 'Appliquer le rattrapage complet'}
                    </button>
                  </Protect>
                </div>
              )
            })()}

            {/* ── Bandeau anomalie (variation négative) ── */}
            {(() => {
              const anomalies = rattrapageData.rows.filter(
                (r: any) => r.variation_pct !== null && r.variation_pct < -0.5
              )
              if (anomalies.length === 0) return null
              const hasApplied = anomalies.some((r: any) => r.already_done)
              const first = anomalies[0]
              return (
                <div className="rounded-sm border px-5 py-4 space-y-2"
                  style={{ backgroundColor: '#F8E3E1', borderColor: '#F8E3E1' }}>
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={20} strokeWidth={1.5} style={{ color: '#B3261E' }} className="shrink-0" aria-hidden />
                    <div className="flex-1">
                      <p className="text-sm font-semibold" style={{ color: '#B3261E' }}>
                        Variation négative détectée en {first.year} : {formatPct(first.variation_pct)}
                      </p>
                      <p className="text-xs mt-1 leading-relaxed" style={{ color: '#B3261E' }}>
                        La valeur de base de l'indice <strong>({rattrapageData.indice_base_value ?? '?'})</strong> semble
                        incorrecte pour {rattrapageData.indice_code} {rattrapageData.indice_base_year} T{rattrapageData.ref_quarter}.
                        Cela arrive lorsqu'une valeur récente est saisie comme référence sur un bail ancien.
                        <br />
                        <strong>Pour corriger :</strong> 1) Modifiez la valeur de base dans le bail,
                        2) Supprimez les indexations erronées si déjà appliquées,
                        3) Relancez le rattrapage.
                      </p>
                      {hasApplied && (
                        <p className="text-xs mt-1 font-medium" style={{ color: '#B3261E' }}>
                          Des indexations avec variation négative ont déjà été appliquées — supprimez-les via l'onglet Historique avant de relancer.
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => navigate('/etat-locatif')}
                      className="btn-secondary flex-shrink-0 !px-3 !py-1.5 text-xs whitespace-nowrap">
                      Modifier le bail <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
                    </button>
                  </div>
                </div>
              )
            })()}

            {/* ── Confirmation inline après apply ── */}
            {lastApplied && (
              <div className="rounded-sm border px-5 py-3 flex items-center gap-3"
                style={{ backgroundColor: '#E3F1E8', borderColor: '#E3F1E8' }}>
                <CheckCircle2 size={18} strokeWidth={1.5} style={{ color: '#2E7D4F' }} aria-hidden />
                <p className="text-sm font-semibold" style={{ color: '#2E7D4F' }}>
                  Indexation {lastApplied.year} appliquée — Nouveau loyer : <strong>{formatEur(lastApplied.loyer)}</strong> / mois
                </p>
              </div>
            )}

            <div className="card overflow-hidden">
              {/* Info bail */}
              <div className="px-5 py-3 border-b border-neutral-200 flex flex-wrap gap-4 text-xs bg-white">
                <span><span style={{ color: '#6B6B6B' }}>Bail ID</span> <strong style={{ color: '#111111' }}>{rattrapageData.bail_id}</strong></span>
                <span><span style={{ color: '#6B6B6B' }}>Loyer contractuel</span> <strong style={{ color: '#111111' }}>{formatEur(rattrapageData.loyer_contractuel)}</strong></span>
                {rattrapageData.loyer_reprise && (
                  <span><span style={{ color: '#6B6B6B' }}>Loyer reprise</span> <strong style={{ color: '#111111' }}>{formatEur(rattrapageData.loyer_reprise)}</strong></span>
                )}
                <span><span style={{ color: '#6B6B6B' }}>Indice</span> <strong style={{ color: '#111111' }}>{rattrapageData.indice_code}</strong></span>
                <span><span style={{ color: '#6B6B6B' }}>Trimestre référence</span> <strong style={{ color: '#111111' }}>T{rattrapageData.ref_quarter}</strong></span>
                <span>
                  <span className="badge-termine">
                    {rattrapageData.indexation_frequency === 'triennale' ? 'Triennale (tous les 3 ans)' : 'Annuelle'}
                  </span>
                </span>
                {rattrapageData.solde_reprise_date && (
                  <span><span style={{ color: '#6B6B6B' }}>Date reprise</span> <strong style={{ color: '#111111' }}>{new Date(rattrapageData.solde_reprise_date).toLocaleDateString('fr-FR')}</strong></span>
                )}
              </div>

              <div>
                <table className="table-akili">
                  <thead>
                    <tr>
                      {['Année', 'Indices (N-1 → N)', 'Loyer mensuel avant', 'Loyer mensuel après', 'Loyer annuel', 'Variation', 'Statut'].map(h => (
                        <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : ''}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rattrapageData.rows.map((row: any) => (
                      <tr key={row.year} style={{ backgroundColor: row.can_apply || row.already_done ? 'white' : '#F8F5EC' }}>
                        <td className="px-3 py-2.5 font-semibold" style={{ color: '#111111' }}>
                          {row.year}
                          <div className="text-xs font-normal" style={{ color: '#6B6B6B' }}>
                            {new Date(row.anniversary_date).toLocaleDateString('fr-FR')}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-xs tabular-nums">
                          {row.indice_ancien != null && row.indice_nouveau != null ? (
                            <span>
                              <span style={{ color: '#6B6B6B' }}>{row.ref_year_ancien} T{row.ref_quarter} = </span>
                              <strong style={{ color: '#111111' }}>{fmtNombre(row.indice_ancien, 2)}</strong>
                              <span style={{ color: '#6B6B6B' }}> → </span>
                              <span style={{ color: '#6B6B6B' }}>{row.ref_year_nouveau} T{row.ref_quarter} = </span>
                              <strong style={{ color: '#111111' }}>{fmtNombre(row.indice_nouveau, 2)}</strong>
                            </span>
                          ) : (
                            <span className="badge-vacant">Indice manquant</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 num" style={{ color: '#6B6B6B' }}>{formatEur(row.loyer_base)}</td>
                        <td className="px-3 py-2.5 font-semibold num" style={{ color: row.nouveau_loyer ? '#111111' : '#6B6B6B' }}>
                          {row.nouveau_loyer ? formatEur(row.nouveau_loyer) : '—'}
                        </td>
                        <td className="px-3 py-2.5 num" style={{ color: row.nouveau_loyer ? '#111111' : '#6B6B6B' }}>
                          {row.nouveau_loyer ? formatEur(row.nouveau_loyer * 12) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold num"
                          style={{ color: row.variation_pct == null ? '#6B6B6B' : row.variation_pct < 0 ? '#B3261E' : '#111111' }}>
                          {row.variation_pct != null
                            ? `${row.variation_pct >= 0 ? '+' : ''}${fmtNombre(row.variation_pct, 2)}\u00A0%`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          {row.already_done ? (
                            <span className="badge-actif">
                              Fait
                            </span>
                          ) : row.can_apply ? (
                            <Protect minRole="editor">
                              <button
                                onClick={() => handleApplyRattrapage(row)}
                                disabled={applyingYear !== null}
                                className="btn-secondary !px-3 !py-1 text-xs">
                                {applyingYear === row.year ? '…' : 'Appliquer'}
                              </button>
                            </Protect>
                          ) : (
                            <span className="badge-vacant">
                              Manquant
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Récap */}
              {(() => {
                const last = rattrapageData.rows.filter((r: any) => r.already_done || r.nouveau_loyer).slice(-1)[0]
                const loyerFinal = last?.already_done
                  ? last.existing?.nouveau_loyer_ht
                  : last?.nouveau_loyer
                return loyerFinal ? (
                  <div className="px-5 py-4 border-t flex items-center justify-between" style={{ borderColor: '#E5E5E5' }}>
                    <span className="text-sm" style={{ color: '#6B6B6B' }}>
                      Loyer effectif après rattrapage complet
                    </span>
                    <span className="text-lg font-semibold tabular-nums font-heading" style={{ color: '#111111' }}>
                      {formatEur(loyerFinal)} / mois
                    </span>
                  </div>
                ) : null
              })()}
            </div>
            </>
          )}
        </div>
      )}

      {/* Modal saisie indice */}
      {selectedIndice && (
        <AddIndiceValueModal
          indice={selectedIndice}
          onClose={() => setSelectedIndice(null)}
          onSaved={() => {
            queryClient.invalidateQueries({ queryKey: ['indices'] })
            queryClient.invalidateQueries({ queryKey: ['indexations-a-faire'] })
          }}
        />
      )}
    </div>
  )
}

// ─── Card indice ──────────────────────────────────────────────────────────────
function IndiceCard({ indice, onAddValue }: { indice: any; onAddValue: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [values, setValues]     = useState<any[]>([])
  const [loading, setLoading]   = useState(false)

  const loadValues = async () => {
    if (expanded) { setExpanded(false); return }
    setLoading(true)
    try {
      const res = await indexationAPI.getIndiceValues(indice.id)
      setValues(res.data)
      setExpanded(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <span className="text-base font-semibold px-3 py-1 rounded-sm font-heading border border-neutral-200 text-neutral-900">{indice.code}</span>
          <div>
            <p className="text-sm font-semibold" style={{ color: '#111111' }}>{indice.name}</p>
            {indice.derniere_valeur ? (
              <p className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                Dernière valeur : <strong style={{ color: '#111111' }}>{fmtNombre(parseFloat(indice.derniere_valeur), 2)}</strong>
                {' '}— T{indice.dernier_trimestre} {indice.derniere_annee}
              </p>
            ) : (
              <p className="mt-1"><span className="badge-vacant">Aucune valeur enregistrée</span></p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Indices communs à tous les clients : saisie réservée au superadmin */}
          <Protect minRole="superadmin">
            <button
              onClick={onAddValue}
              className="btn-secondary !px-3 !py-1.5 text-xs">
              <Plus size={14} strokeWidth={1.5} aria-hidden /> Valeur
            </button>
          </Protect>
          <button
            onClick={loadValues}
            className="btn-ghost text-xs">
            {loading ? '…' : expanded
              ? <><ChevronUp size={14} strokeWidth={1.5} aria-hidden /> Masquer</>
              : <><ChevronDown size={14} strokeWidth={1.5} aria-hidden /> Historique</>}
          </button>
        </div>
      </div>

      {expanded && values.length > 0 && (
        <div className="border-t border-neutral-200 px-5 py-3">
          <div className="grid grid-cols-4 gap-2">
            {values.slice(0, 12).map(v => (
              <div key={v.id} className="rounded-sm p-2.5 text-center border border-neutral-200">
                <p className="text-xs font-semibold" style={{ color: '#6B6B6B' }}>T{v.quarter} {v.year}</p>
                <p className="text-sm font-semibold mt-0.5 tabular-nums" style={{ color: '#111111' }}>
                  {fmtNombre(parseFloat(v.value), 2)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
