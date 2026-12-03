import { useState, useRef, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { encaissementsAPI, bauxAPI, pennylaneAPI, sciAPI, exportAPI, quittancesAPI } from '../services/api'
import EncaissementList from '../components/EncaissementList'
import EncaissementForm from '../components/EncaissementForm'
import Protect from '../components/Protect'
import PennylaneGuide from '../components/PennylaneGuide'
import LiensPennylane from '../components/LiensPennylane'
import {
  List, Clock, PenLine, Upload, Landmark, FileSpreadsheet, RefreshCw, HelpCircle, ArrowLeft, ArrowRight,
  Link2, Download, FileText, Plus, AlertTriangle, type LucideIcon,
} from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, fmtMontant, fmtNombre, fmtDate } from '../components/ui'

type Tab = 'liste' | 'a-encaisser' | 'saisie' | 'import' | 'pennylane' | 'fec'

interface ImportResult {
  imported: number
  skipped: number
  unmatched_count: number
  unmatched: Array<{
    date?: string
    montant?: number
    reference?: string
    locataire_hint?: string
    row_index: number
  }>
}

// ─── Onglet Pennylane ─────────────────────────────────────────────────────────
const RAISONS: Record<string, string> = { client_pennylane: 'client Pennylane', regle: 'déjà rattaché', nom_client: 'nom du client Pennylane' }

function PennylaneTab({ onImported }: { onImported: () => void }) {
  const [showLiens, setShowLiens] = useState(false)
  const [synchro, setSynchro] = useState(false)
  const [bilanSynchro, setBilanSynchro] = useState<string | null>(null)
  const [selectedSciId, setSelectedSciId] = useState<number | null>(null)
  const [showGuide, setShowGuide] = useState(false)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadingTx, setLoadingTx] = useState(false)
  const [transactions, setTransactions] = useState<any[]>([])
  const [meta, setMeta] = useState<any>({})
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [cursorHistory, setCursorHistory] = useState<string[]>([])
  const [importing, setImporting] = useState<Set<string>>(new Set())
  const [matchOverrides, setMatchOverrides] = useState<Record<string, string>>({})
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [importingBatch, setImportingBatch] = useState(false)
  const [periodeMap, setPeriodeMap] = useState<Record<string, { mois: string; annee: string }>>({})

  const { data: sciList = [] } = useQuery({
    queryKey: ['sci-list'],
    queryFn: () => sciAPI.getAll().then(r => r.data),
  })

  const { data: status, refetch: refetchStatus } = useQuery({
    queryKey: ['pennylane-status', selectedSciId],
    queryFn: () => selectedSciId ? pennylaneAPI.getStatus(selectedSciId).then(r => r.data) : null,
    enabled: !!selectedSciId,
  })

  const { data: bauxList = [] } = useQuery({
    queryKey: ['baux-actifs'],
    queryFn: () => bauxAPI.getAll().then(r => r.data.filter((b: any) => b.status === 'actif')),
  })

  const getBailLabel = (b: any) => {
    const loc = b.locataire_type === 'entreprise'
      ? b.locataire_company || b.locataire_last_name
      : [b.locataire_first_name, b.locataire_last_name].filter(Boolean).join(' ')
    return `${b.code} — ${loc} (${fmtMontant(parseFloat(b.loyer_ht))})`
  }

  const loadTransactions = async (cur?: string) => {
    if (!selectedSciId) return
    setLoadingTx(true)
    try {
      const r = await pennylaneAPI.getTransactions(selectedSciId, { cursor: cur })
      setTransactions(r.data.transactions || [])
      setMeta(r.data.meta || {})
      setCursor(cur)
      setSelectedIds(new Set())
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur Pennylane')
    } finally {
      setLoadingTx(false)
    }
  }

  const handleSaveToken = async () => {
    if (!token.trim() || !selectedSciId) return
    setSaving(true)
    try {
      const r = await pennylaneAPI.saveToken(selectedSciId, token.trim())
      toast.success(`Connecté à Pennylane — ${r.data.sci_name}`)
      refetchStatus()
      loadTransactions(undefined)
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Token invalide')
    } finally {
      setSaving(false)
    }
  }

  const handleDisconnect = async () => {
    if (!selectedSciId) return
    await pennylaneAPI.deleteToken(selectedSciId)
    toast('Déconnecté de Pennylane')
    refetchStatus()
    setTransactions([])
  }

  const handleImportOne = async (tx: any) => {
    const bailId = matchOverrides[tx.id] || tx.suggested_bail?.bail_id
    if (!bailId) return toast.error('Sélectionnez un bail pour cette transaction')
    setImporting(s => new Set(s).add(String(tx.id)))
    try {
      const d = new Date(tx.date)
      await pennylaneAPI.importOne({
        transaction_id: tx.id,
        bail_id: Number(bailId),
        date: tx.date,
        amount: tx.amount,
        label: tx.label,
        periode_mois:  periodeMap[tx.id]?.mois  ? parseInt(periodeMap[tx.id].mois)  : d.getMonth() + 1,
        periode_annee: periodeMap[tx.id]?.annee ? parseInt(periodeMap[tx.id].annee) : d.getFullYear(),
      })
      toast.success(`Encaissement créé — ${fmtMontant(tx.amount)}`)
      setTransactions(prev => prev.filter(t => t.id !== tx.id))
      onImported()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur d\'import')
    } finally {
      setImporting(s => { const n = new Set(s); n.delete(String(tx.id)); return n })
    }
  }

  const handleImportBatch = async () => {
    const toImport = transactions.filter(tx => {
      if (!selectedIds.has(String(tx.id))) return false
      return !!(matchOverrides[tx.id] || tx.suggested_bail?.bail_id)
    })
    if (!toImport.length) return toast.error('Aucune transaction sélectionnée avec bail associé')
    setImportingBatch(true)
    try {
      const items = toImport.map(tx => {
        const d = new Date(tx.date)
        return {
          transaction_id: tx.id,
          bail_id: Number(matchOverrides[tx.id] || tx.suggested_bail?.bail_id),
          date: tx.date,
          amount: tx.amount,
          label: tx.label,
          periode_mois:  periodeMap[tx.id]?.mois  ? parseInt(periodeMap[tx.id].mois)  : d.getMonth() + 1,
          periode_annee: periodeMap[tx.id]?.annee ? parseInt(periodeMap[tx.id].annee) : d.getFullYear(),
        }
      })
      const r = await pennylaneAPI.importBatch(items)
      toast.success(`${r.data.imported} encaissement(s) importé(s)`)
      if (r.data.errors?.length) r.data.errors.forEach((e: string) => toast.error(e))
      setTransactions(prev => prev.filter(tx => !selectedIds.has(String(tx.id))))
      setSelectedIds(new Set())
      onImported()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur import batch')
    } finally {
      setImportingBatch(false)
    }
  }

  const toggleSelect = (id: string) =>
    setSelectedIds(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  const selectAllWithMatch = () => {
    const ids = transactions
      .filter(tx => !tx.already_imported && (tx.suggested_bail || matchOverrides[tx.id]))
      .map(tx => String(tx.id))
    setSelectedIds(new Set(ids))
  }

  useEffect(() => {
    if (status?.configured) loadTransactions(undefined)
  }, [status?.configured, selectedSciId])

  const formatEur = (v: number) => fmtMontant(v)

  // ── Sélecteur de SCI ──
  if (!selectedSciId) {
    return (
      <div className="max-w-lg space-y-5">
        {showGuide && <PennylaneGuide onClose={() => setShowGuide(false)} />}
        <div className="flex items-start justify-between gap-3">
          <div className="border p-5 flex-1 rounded" style={{ backgroundColor: '#F8F5EC', borderColor: '#E5E5E5' }}>
            <p className="text-sm font-semibold mb-1 font-heading" style={{ color: '#111111' }}>Synchronisation Pennylane</p>
          <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>
            Chaque société dispose de son propre workspace Pennylane et donc de son propre token API.
            Sélectionnez la société pour laquelle vous souhaitez importer des transactions.
          </p>
          </div>
          <button onClick={() => setShowGuide(true)}
            title="Guide de connexion"
            className="btn-ghost shrink-0 w-9 h-9 justify-center !p-0">
            <HelpCircle size={18} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
            Société (SCI)
          </label>
          <select
            onChange={e => { setSelectedSciId(Number(e.target.value)); setTransactions([]); setCursorHistory([]) }}
            className="input-field">
            <option value="">— Sélectionner une SCI —</option>
            {sciList.map((s: any) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      </div>
    )
  }

  // ── Token invalide ou expiré ──
  if (status?.error) {
    return (
      <div className="max-w-lg space-y-5">
        {showGuide && <PennylaneGuide onClose={() => setShowGuide(false)} />}
        <div className="flex items-center justify-between">
          <button onClick={() => { setSelectedSciId(null); setTransactions([]) }}
            className="link-gold inline-flex items-center gap-1 text-xs"><ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> Changer de société</button>
          <button onClick={() => setShowGuide(true)}
            className="btn-ghost text-xs">
            <HelpCircle size={14} strokeWidth={1.5} aria-hidden /> Guide de connexion
          </button>
        </div>
        <div className="rounded p-5" style={{ backgroundColor: '#F8E3E1' }}>
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold mb-1" style={{ color: '#B3261E' }}><AlertTriangle size={16} strokeWidth={1.5} aria-hidden /> Token invalide ou expiré</p>
          <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>
            Le token Pennylane enregistré pour cette SCI n'est plus valide. Générez-en un nouveau dans Pennylane → Paramètres → API.
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>Nouveau token API</label>
          <input type="password" value={token} onChange={e => setToken(e.target.value)}
            placeholder="eyJ..." className="input-field font-mono" />
        </div>
        <button onClick={handleSaveToken} disabled={saving || !token.trim()}
          className="btn-secondary w-full">
          {saving ? 'Vérification…' : <><Link2 size={16} strokeWidth={1.5} aria-hidden /> Enregistrer le nouveau token</>}
        </button>
      </div>
    )
  }

  // ── SCI sélectionnée mais token non configuré ──
  if (!status?.configured) {
    return (
      <div className="max-w-lg space-y-5">
        <button onClick={() => { setSelectedSciId(null); setTransactions([]) }}
          className="link-gold inline-flex items-center gap-1 text-xs">
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> Changer de société
        </button>
        <div className="border p-5 rounded" style={{ backgroundColor: '#F8F5EC', borderColor: '#E5E5E5' }}>
          <p className="text-sm font-semibold mb-1 font-heading" style={{ color: '#111111' }}>
            Connexion Pennylane — {status?.sci_name || sciList.find((s: any) => s.id === selectedSciId)?.name}
          </p>
          <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>
            Collez le token API du workspace Pennylane de cette société.
            Retrouvez-le dans Pennylane → Paramètres → API.
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
            Token API Pennylane
          </label>
          <input
            type="password"
            value={token}
            onChange={e => setToken(e.target.value)}
            placeholder="eyJ..."
            className="input-field font-mono"
          />
        </div>
        <button
          onClick={handleSaveToken}
          disabled={saving || !token.trim()}
          className="btn-secondary w-full">
          {saving ? 'Vérification…' : <><Link2 size={16} strokeWidth={1.5} aria-hidden /> Connecter Pennylane</>}
        </button>
      </div>
    )
  }

  // ── Configuré ──
  return (
    <div className="space-y-4">
      {/* Status bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-sm" style={{ backgroundColor: '#E3F1E8' }}>
              <div className="w-2 h-2 rounded-full" style={{ backgroundColor: '#2E7D4F' }} />
              <span className="text-xs font-semibold" style={{ color: '#2E7D4F' }}>
                Pennylane — {status.sci_name}{status.mode === 'cabinet' ? ' (via le cabinet)' : ''}
              </span>
            </div>
            <button onClick={() => { setSelectedSciId(null); setTransactions([]); setCursorHistory([]) }}
              className="btn-ghost text-xs">
              Changer
            </button>
          </div>
          <div className="flex items-center gap-2">
            <Protect minRole="editor">
              <button onClick={() => setShowLiens(true)} className="btn-ghost text-xs">Baux et clients Pennylane</button>
              <button onClick={async () => {
                setSynchro(true); setBilanSynchro(null)
                try {
                  const r = await pennylaneAPI.synchroniser(selectedSciId)
                  setBilanSynchro(r.data.importes
                    ? `${r.data.importes} encaissement(s) rattaché(s) et importé(s) (${fmtMontant(r.data.montant)}) depuis le ${fmtDate(r.data.depuis)}.${r.data.a_verifier ? ` ${r.data.a_verifier} restent à vérifier ci-dessous.` : ''}`
                    : `Aucun nouvel encaissement rattaché depuis le ${fmtDate(r.data.depuis)}.${r.data.a_verifier ? ` ${r.data.a_verifier} restent à vérifier ci-dessous.` : ''}`)
                  if (r.data.importes) onImported()
                  loadTransactions(cursor)
                } catch (e: any) { toast.error(e?.response?.data?.error || 'Synchronisation impossible') }
                finally { setSynchro(false) }
              }} disabled={synchro} className="btn-secondary !py-1.5 text-xs">
                {synchro ? 'Import…' : 'Importer les encaissements rattachés'}
              </button>
            </Protect>
            <button onClick={() => loadTransactions(cursor)}
              className="btn-ghost" title="Actualiser" aria-label="Actualiser">
              <RefreshCw size={16} strokeWidth={1.5} aria-hidden />
            </button>
            {status.mode !== 'cabinet' && (
              <button onClick={handleDisconnect}
                className="btn-danger text-xs px-2">
                Déconnecter
              </button>
            )}
          </div>
        </div>
        {bilanSynchro && (
          <div className="rounded-[2px] border-l-4 px-4 py-2 text-sm" style={{ borderColor: '#2E7D4F', backgroundColor: '#E3F1E8', color: '#111111' }}>{bilanSynchro}</div>
        )}
        {showLiens && (
          <LiensPennylane sciId={selectedSciId} sciNom={status.sci_name} onClose={() => setShowLiens(false)}
            onSaved={() => { setShowLiens(false); toast.success('Liens enregistrés'); loadTransactions(cursor) }} />
        )}
        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={handleImportBatch} disabled={importingBatch}
              className="btn-secondary !py-1.5 text-xs">
              {importingBatch ? '…' : `Importer (${selectedIds.size})`}
            </button>
            <button onClick={selectAllWithMatch}
              className="btn-ghost text-xs">
              Tout sélectionner
            </button>
          </div>
        )}
      </div>

      {/* Transactions */}
      <div className="card overflow-hidden">
        {loadingTx ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : transactions.length === 0 ? (
          <EmptyState title="Aucune transaction à rapprocher" hint="Toutes les transactions sont déjà importées" />
        ) : (
          <>
            {/* ── Vue mobile : cartes ── */}
            <div className="sm:hidden divide-y divide-neutral-200">
              {transactions.map((tx: any) => {
                const hasBail = !!(matchOverrides[tx.id] || tx.suggested_bail)
                const isSelected = selectedIds.has(String(tx.id))
                return (
                  <div key={tx.id} className="p-4 space-y-3"
                    style={{ backgroundColor: tx.already_imported ? '#F8F5EC' : isSelected ? '#FBF8EC' : 'white', opacity: tx.already_imported ? 0.6 : 1 }}>
                    {/* Ligne 1 : date + montant + checkbox */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {!tx.already_imported && (
                          <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(String(tx.id))} />
                        )}
                        <span className="text-xs" style={{ color: '#6B6B6B' }}>
                          {new Date(tx.date).toLocaleDateString('fr-FR')}
                        </span>
                      </div>
                      <span className="text-sm font-semibold tabular-nums"
                        style={{ color: tx.amount > 0 ? '#111111' : '#B3261E' }}>
                        {formatEur(tx.amount)}
                      </span>
                    </div>
                    {/* Ligne 2 : libellé + tiers */}
                    <div>
                      <p className="text-xs font-semibold truncate" style={{ color: '#111111' }}>{tx.label}</p>
                      {tx.thirdparty && <p className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>{tx.thirdparty}</p>}
                    </div>
                    {/* Bail + période + action */}
                    {tx.already_imported ? (
                      <span className="badge-actif">Déjà importé</span>
                    ) : (
                      <div className="space-y-2">
                        {tx.suggested_bail && !matchOverrides[tx.id] && (tx.suggested_bail.sur ? (
                          <span className="badge-actif">
                            Rattaché ({RAISONS[tx.suggested_bail.raison] ?? 'sûr'}) — {tx.suggested_bail.lot_code} · {tx.suggested_bail.locataire_nom}
                          </span>
                        ) : (
                          <span className="badge-termine">
                            Suggestion {fmtNombre(tx.suggested_bail.score)}&nbsp;% — {tx.suggested_bail.lot_code} · {tx.suggested_bail.locataire_nom}
                          </span>
                        ))}
                        <select
                          value={matchOverrides[tx.id] || (tx.suggested_bail ? String(tx.suggested_bail.bail_id) : '')}
                          onChange={e => setMatchOverrides(p => ({ ...p, [tx.id]: e.target.value }))}
                          className="text-xs border rounded px-2 py-1.5 w-full"
                          style={{ borderColor: hasBail ? '#AF9500' : '#E5E5E5' }}>
                          <option value="">— Choisir un bail —</option>
                          {bauxList.map((b: any) => <option key={b.id} value={b.id}>{getBailLabel(b)}</option>)}
                        </select>
                        <div className="flex items-center gap-2">
                          <select value={periodeMap[tx.id]?.mois || ''}
                            onChange={e => setPeriodeMap(p => ({ ...p, [tx.id]: { ...p[tx.id], mois: e.target.value } }))}
                            className="text-xs border rounded px-1 py-1.5 flex-1"
                            style={{ borderColor: '#E5E5E5' }}>
                            <option value="">Mois</option>
                            {Array.from({ length: 12 }, (_, i) => <option key={i+1} value={i+1}>{i+1}</option>)}
                          </select>
                          <select value={periodeMap[tx.id]?.annee || ''}
                            onChange={e => setPeriodeMap(p => ({ ...p, [tx.id]: { ...p[tx.id], annee: e.target.value } }))}
                            className="text-xs border rounded px-1 py-1.5 flex-1"
                            style={{ borderColor: '#E5E5E5' }}>
                            <option value="">Année</option>
                            {[2023, 2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
                          </select>
                          <button onClick={() => handleImportOne(tx)}
                            disabled={importing.has(String(tx.id)) || !hasBail}
                            className="btn-secondary !px-3 !py-1 text-xs flex-1">
                            {importing.has(String(tx.id)) ? '…' : 'Importer'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* ── Vue desktop : tableau ── */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="table-akili">
                <thead>
                  <tr>
                    <th className="w-8">
                      <input type="checkbox"
                        checked={selectedIds.size === transactions.filter(t => !t.already_imported).length && transactions.length > 0}
                        onChange={e => e.target.checked
                          ? setSelectedIds(new Set(transactions.filter(t => !t.already_imported).map(t => String(t.id))))
                          : setSelectedIds(new Set())} />
                    </th>
                    {['Date', 'Libellé', 'Tiers', 'Montant', 'Bail suggéré', 'Période', 'Action'].map(h => (
                      <th key={h} style={h === 'Montant' ? { textAlign: 'right' } : undefined}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx: any) => {
                    const hasBail = !!(matchOverrides[tx.id] || tx.suggested_bail)
                    const isSelected = selectedIds.has(String(tx.id))
                    return (
                      <tr key={tx.id}
                        style={{ backgroundColor: tx.already_imported ? '#F8F5EC' : isSelected ? '#FBF8EC' : 'white', opacity: tx.already_imported ? 0.6 : 1 }}>
                        <td className="px-3 py-3">
                          {!tx.already_imported && (
                            <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(String(tx.id))} />
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                          {new Date(tx.date).toLocaleDateString('fr-FR')}
                        </td>
                        <td className="px-3 py-3 max-w-[200px]">
                          <p className="text-xs font-medium truncate" style={{ color: '#111111' }}>{tx.label}</p>
                        </td>
                        <td className="px-3 py-3 text-xs" style={{ color: '#6B6B6B' }}>{tx.thirdparty || '—'}</td>
                        <td className="num px-3 py-3 font-semibold text-xs"
                          style={{ color: tx.amount > 0 ? '#111111' : '#B3261E' }}>
                          {formatEur(tx.amount)}
                        </td>
                        <td className="px-3 py-3 min-w-[200px]">
                          {tx.already_imported ? (
                            <span className="badge-actif">Déjà importé</span>
                          ) : (
                            <div className="space-y-1">
                              {tx.suggested_bail && !matchOverrides[tx.id] && (
                                <div className="flex items-center gap-1">
                                  <span className={tx.suggested_bail.sur ? 'badge-actif' : 'badge-termine'}>
                                    {tx.suggested_bail.sur ? 'Rattaché' : <>{fmtNombre(tx.suggested_bail.score)}&nbsp;%</>}
                                  </span>
                                  <span className="text-xs truncate" style={{ color: '#6B6B6B' }}>
                                    {tx.suggested_bail.lot_code} · {tx.suggested_bail.locataire_nom}
                                  </span>
                                </div>
                              )}
                              <select
                                value={matchOverrides[tx.id] || (tx.suggested_bail ? String(tx.suggested_bail.bail_id) : '')}
                                onChange={e => setMatchOverrides(p => ({ ...p, [tx.id]: e.target.value }))}
                                className="text-xs border rounded px-2 py-1 w-full"
                                style={{ borderColor: hasBail ? '#AF9500' : '#E5E5E5', color: '#111111' }}>
                                <option value="">— Choisir un bail —</option>
                                {bauxList.map((b: any) => <option key={b.id} value={b.id}>{getBailLabel(b)}</option>)}
                              </select>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 min-w-[120px]">
                          {!tx.already_imported && (
                            <div className="flex gap-1">
                              <select value={periodeMap[tx.id]?.mois || ''}
                                onChange={e => setPeriodeMap(p => ({ ...p, [tx.id]: { ...p[tx.id], mois: e.target.value } }))}
                                className="text-xs border rounded px-1 py-1" style={{ borderColor: '#E5E5E5', width: '55px' }}>
                                <option value="">M</option>
                                {Array.from({ length: 12 }, (_, i) => <option key={i+1} value={i+1}>{i+1}</option>)}
                              </select>
                              <select value={periodeMap[tx.id]?.annee || ''}
                                onChange={e => setPeriodeMap(p => ({ ...p, [tx.id]: { ...p[tx.id], annee: e.target.value } }))}
                                className="text-xs border rounded px-1 py-1" style={{ borderColor: '#E5E5E5', width: '65px' }}>
                                <option value="">An</option>
                                {[2023, 2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
                              </select>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {!tx.already_imported && (
                            <button onClick={() => handleImportOne(tx)}
                              disabled={importing.has(String(tx.id)) || !hasBail}
                              className="btn-secondary !px-3 !py-1 text-xs whitespace-nowrap">
                            {importing.has(String(tx.id)) ? '…' : 'Importer'}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Pagination curseur */}
      {(meta.has_more || cursorHistory.length > 0) && (
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={() => {
              const prev = cursorHistory.slice(0, -1)
              setCursorHistory(prev)
              loadTransactions(prev[prev.length - 1])
            }}
            disabled={cursorHistory.length === 0}
            className="btn-secondary !px-3 !py-1 text-xs"><ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> Précédent</button>
          <span className="text-xs" style={{ color: '#6B6B6B' }}>Page {cursorHistory.length + 1}</span>
          <button
            onClick={() => {
              if (meta.next_cursor) {
                setCursorHistory(h => [...h, cursor || ''])
                loadTransactions(meta.next_cursor)
              }
            }}
            disabled={!meta.has_more || !meta.next_cursor}
            className="btn-secondary !px-3 !py-1 text-xs">Suivant <ArrowRight size={14} strokeWidth={1.5} aria-hidden /></button>
        </div>
      )}
    </div>
  )
}

// ─── Tab À encaisser ──────────────────────────────────────────────────────────
function AEncaisserTab({ quittances, bauxList, loading, onEncaisser, onRefresh }: {
  quittances: any[]
  bauxList: any[]
  loading: boolean
  onEncaisser: (bailId: number, montant: number) => void
  onRefresh: () => void
}) {
  const MOIS_FR = ['','Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc']
  const TYPE_LABELS: Record<string, string> = {
    quittance: 'Quittance', appel_loyer: 'Appel loyer', facture: 'Facture'
  }

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  }

  // Calculer les totaux
  const totalAEncaisser = quittances.reduce((s, q) => s + parseFloat(q.total_ttc || 0), 0)

  // Enrichir avec les soldes de reprise depuis bauxList
  const bailsAvecReprise = bauxList.filter((b: any) => parseFloat(b.solde_reprise || 0) > 0)
  const totalReprise = bailsAvecReprise.reduce((s: number, b: any) => s + parseFloat(b.solde_reprise || 0), 0)

  // Grouper les quittances par bail
  const byBail = quittances.reduce((acc: Record<string, any[]>, q: any) => {
    const key = q.bail_id
    if (!acc[key]) acc[key] = []
    acc[key].push(q)
    return acc
  }, {})

  const formatEur = (n: any) => fmtMontant(parseFloat(n || 0))

  return (
    <div className="space-y-5">
      {/* Indicateurs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiTile label="Total à encaisser" value={formatEur(totalAEncaisser + totalReprise)} />
        <KpiTile label="Quittances ouvertes" value={fmtNombre(quittances.length)} />
        <KpiTile label="Dont soldes reprise" value={formatEur(totalReprise)} />
      </div>

      {/* Soldes de reprise */}
      {bailsAvecReprise.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-5 py-3 border-b border-neutral-200 flex items-center justify-between">
            <h3 className="section-title text-sm">Soldes de reprise</h3>
            <span className="text-xs" style={{ color: '#6B6B6B' }}>Historique avant entrée dans le système</span>
          </div>
          <div className="divide-y divide-neutral-200">
            {bailsAvecReprise.map((b: any) => {
              const locataire = b.locataire_type === 'entreprise'
                ? b.locataire_company_name || '—'
                : [b.locataire_first_name, b.locataire_last_name].filter(Boolean).join(' ') || '—'
              return (
                <div key={b.id} className="flex items-center justify-between px-5 py-3">
                  <div>
                    <span className="text-sm font-medium" style={{ color: '#111111' }}>{locataire}</span>
                    <span className="ml-2 text-xs" style={{ color: '#756400' }}>{b.code}</span>
                    <span className="ml-2 text-xs" style={{ color: '#6B6B6B' }}>{b.lot_code} · {b.immeuble_code}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold tabular-nums" style={{ color: '#B3261E' }}>{formatEur(b.solde_reprise)}</span>
                    <button
                      onClick={() => onEncaisser(b.id, parseFloat(b.solde_reprise))}
                      className="btn-secondary !px-3 !py-1 text-xs">
                      Encaisser
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Quittances ouvertes */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-200 flex items-center justify-between">
          <h3 className="section-title text-sm">Quittances émises en attente</h3>
          <button onClick={onRefresh} className="btn-ghost text-xs"><RefreshCw size={14} strokeWidth={1.5} aria-hidden /> Actualiser</button>
        </div>

        {quittances.length === 0 ? (
          <EmptyState title="Aucune quittance en attente" hint="Toutes les quittances émises ont été réglées." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['Locataire', 'Bail / Lot', 'Période', 'Type', 'Montant TTC', 'Échéance', ''].map(h => (
                    <th key={h} style={h === '' || h === 'Montant TTC' ? { textAlign: 'right' } : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(byBail).map(([bailId, rows]: [string, any[]]) => {
                  const first = rows[0]
                  const bailTotal = rows.reduce((s, r) => s + parseFloat(r.total_ttc || 0), 0)
                  const locataire = first.locataire_type === 'entreprise'
                    ? first.locataire_company || '—'
                    : [first.locataire_first_name, first.locataire_last_name].filter(Boolean).join(' ') || '—'
                  return (
                    <>
                      {rows.map((q: any, idx: number) => {
                        const d = new Date(q.period_start)
                        const isLate = q.due_date && new Date(q.due_date) < new Date()
                        return (
                          <tr key={q.id}>
                            <td className="px-4 py-3" style={{ color: '#2B2B2B' }}>
                              {idx === 0 ? locataire : ''}
                            </td>
                            <td className="px-4 py-3">
                              {idx === 0 && (
                                <span className="text-xs font-medium" style={{ color: '#756400' }}>
                                  {first.bail_code} · {first.lot_name || first.lot_code}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-sm" style={{ color: '#6B6B6B' }}>
                              {MOIS_FR[d.getMonth() + 1]} {d.getFullYear()}
                            </td>
                            <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                              {TYPE_LABELS[q.type_document] || q.type_document}
                            </td>
                            <td className="num px-4 py-3 font-semibold" style={{ color: '#111111' }}>
                              {formatEur(q.total_ttc)}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap"
                              style={{ color: isLate ? '#B3261E' : '#6B6B6B' }}>
                              {q.due_date ? fmtDate(q.due_date) : '—'}
                              {isLate && <AlertTriangle size={12} strokeWidth={1.5} className="inline ml-1 -mt-0.5" aria-label="En retard" />}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {idx === rows.length - 1 && (
                                <button
                                  onClick={() => onEncaisser(parseInt(bailId), bailTotal)}
                                  className="btn-secondary !px-3 !py-1 text-xs whitespace-nowrap">
                                  Encaisser ({formatEur(bailTotal)})
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Page principale ──────────────────────────────────────────────────────────
export default function Encaissements() {
  const [activeTab, setActiveTab] = useState<Tab>('liste')
  const [editingItem, setEditingItem] = useState<any>(null)
  const [prefillBailId, setPrefillBailId] = useState<number | null>(null)
  const [prefillAmount, setPrefillAmount] = useState<number | null>(null)

  // CSV import state
  const [csvFile, setCsvFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [unmatchedAssign, setUnmatchedAssign] = useState<Record<number, string>>({})
  const fileInputRef = useRef<HTMLInputElement>(null)

  const queryClient = useQueryClient()

  // FEC export state
  const [fecAnnee, setFecAnnee] = useState<number>(new Date().getFullYear())
  const [fecSciId, setFecSciId] = useState<string>('')
  const [fecLoading, setFecLoading] = useState(false)

  const { data: sciList = [] } = useQuery({
    queryKey: ['sci-list'],
    queryFn: () => sciAPI.getAll().then(r => r.data),
  })

  const handleFecExport = async () => {
    setFecLoading(true)
    try {
      await exportAPI.fec(fecAnnee, fecSciId ? Number(fecSciId) : undefined)
      toast.success(`FEC ${fecAnnee} exporté`)
    } catch {
      toast.error('Erreur lors de l\'export FEC')
    } finally {
      setFecLoading(false)
    }
  }

  const { data: encaissements = [], isLoading } = useQuery({
    queryKey: ['encaissements'],
    queryFn: async () => {
      const res = await encaissementsAPI.getAll()
      return res.data
    }
  })

  const { data: bauxList = [] } = useQuery({
    queryKey: ['baux-actifs'],
    queryFn: async () => {
      const res = await bauxAPI.getAll()
      return res.data.filter((b: any) => b.status === 'actif')
    }
  })

  // Quittances ouvertes (status='emis') pour le tab "À encaisser"
  const { data: quittancesOuvertes = [], isLoading: loadingQuittancesOuvertes, refetch: refetchQuittancesOuvertes } = useQuery({
    queryKey: ['quittances-ouvertes'],
    queryFn: async () => {
      const res = await quittancesAPI.getAll({ status: 'emis' })
      return res.data
    }
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['encaissements'] })
    queryClient.invalidateQueries({ queryKey: ['quittances-ouvertes'] })
  }

  const handleCreate = async (data: any) => {
    await encaissementsAPI.create(data)
    toast.success('Encaissement enregistré')
    refresh()
    setPrefillBailId(null); setPrefillAmount(null)
    setActiveTab('liste')
  }

  const handleEdit = (item: any) => { setEditingItem(item); setActiveTab('saisie') }
  const handleUpdate = async (data: any) => {
    await encaissementsAPI.update(editingItem.id, data)
    toast.success('Encaissement mis à jour')
    setEditingItem(null); refresh(); setActiveTab('liste')
  }
  const cancelForm = () => { setEditingItem(null); setPrefillBailId(null); setPrefillAmount(null); setActiveTab('liste') }

  // Depuis "À encaisser" : pré-remplir saisie avec bail + montant
  const handleEncaisserQuittance = (bailId: number, montant: number) => {
    setEditingItem(null)
    setPrefillBailId(bailId)
    setPrefillAmount(montant)
    setActiveTab('saisie')
  }

  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (file && file.name.endsWith('.csv')) { setCsvFile(file); setImportResult(null) }
    else toast.error('Veuillez déposer un fichier CSV')
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) { setCsvFile(file); setImportResult(null) }
  }

  const handleImport = async () => {
    if (!csvFile) return
    setImporting(true)
    try {
      const res = await encaissementsAPI.importCSV(csvFile)
      const result: ImportResult = res.data
      setImportResult(result)
      if (result.imported > 0) { toast.success(`${result.imported} encaissement(s) importé(s)`); refresh() }
      if (result.skipped > 0) toast(`${result.skipped} doublon(s) ignoré(s)`)
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur lors de l\'import')
    } finally { setImporting(false) }
  }

  const handleAssignUnmatched = async (rowIndex: number, bailId: string) => {
    const row = importResult?.unmatched.find(u => u.row_index === rowIndex)
    if (!row || !bailId) return
    try {
      await encaissementsAPI.create({
        bail_id: Number(bailId),
        payment_date: row.date || new Date().toISOString().split('T')[0],
        amount: row.montant,
        reference: row.reference,
        source: 'import_csv',
      })
      toast.success('Encaissement associé')
      refresh()
      setImportResult(prev => prev
        ? { ...prev, unmatched: prev.unmatched.filter(u => u.row_index !== rowIndex) }
        : null)
    } catch { toast.error('Erreur lors de l\'association') }
  }

  const getBailLabel = (b: any) => {
    const locataire = b.locataire_type === 'entreprise'
      ? b.locataire_company || b.locataire_last_name
      : [b.locataire_first_name, b.locataire_last_name].filter(Boolean).join(' ')
    return `${b.code} — ${locataire}`
  }

  const tabs: { id: Tab; label: string; labelMobile: string; icon: LucideIcon; badge?: number }[] = [
    { id: 'liste',        label: 'Liste',           labelMobile: 'Liste',       icon: List },
    { id: 'a-encaisser',  label: 'À encaisser',     labelMobile: 'À enc.',      icon: Clock, badge: quittancesOuvertes.length },
    { id: 'saisie',       label: 'Saisie manuelle', labelMobile: 'Saisie',      icon: PenLine },
    { id: 'import',       label: 'Import CSV',      labelMobile: 'Import',      icon: Upload },
    { id: 'pennylane',    label: 'Pennylane',       labelMobile: 'Pennylane',   icon: Landmark },
    { id: 'fec',          label: 'Export FEC',      labelMobile: 'FEC',         icon: FileSpreadsheet },
  ]

  return (
    <div>
      <PageHeader
        title="Encaissements"
        subtitle={`Suivi des paiements reçus, ${fmtNombre(encaissements.length)} entrée(s)`}
        actions={
          <Protect minRole="editor">
            <button
              onClick={() => { setEditingItem(null); setActiveTab('saisie') }}
              className={activeTab === 'saisie' ? 'btn-secondary' : 'btn-primary'}>
              <Plus size={16} strokeWidth={1.5} aria-hidden /> Nouveau paiement
            </button>
          </Protect>
        }
      />

      {/* Onglets */}
      <div className="border-b border-neutral-200 mb-6 overflow-x-auto">
        <nav className="flex gap-0 min-w-max">
          {tabs.map(tab => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 sm:py-3 text-xs sm:text-sm whitespace-nowrap -mb-px ${active ? 'tab-active' : 'tab-inactive'}`}>
                <Icon size={16} strokeWidth={1.5} className={active ? 'text-akili-gold' : 'text-neutral-700'} aria-hidden />
                <span className="sm:hidden">{tab.labelMobile}</span>
                <span className="hidden sm:inline">{tab.label}</span>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="badge-vacant !px-1.5 !py-0 text-[10px] tabular-nums">{tab.badge}</span>
                )}
              </button>
            )
          })}
        </nav>
      </div>

      {/* Tab: À encaisser */}
      {activeTab === 'a-encaisser' && (
        <AEncaisserTab
          quittances={quittancesOuvertes}
          bauxList={bauxList}
          loading={loadingQuittancesOuvertes}
          onEncaisser={handleEncaisserQuittance}
          onRefresh={refetchQuittancesOuvertes}
        />
      )}

      {/* Tab: Liste */}
      {activeTab === 'liste' && (
        <div className="card">
          {isLoading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : (
            <EncaissementList list={encaissements} onEdit={handleEdit} onRefresh={refresh} />
          )}
        </div>
      )}

      {/* Tab: Saisie manuelle */}
      {activeTab === 'saisie' && (
        <div className="card p-6 max-w-xl">
          <h2 className="section-title mb-5">
            {editingItem ? 'Modifier l\'encaissement' : 'Nouvel encaissement'}
          </h2>
          {prefillBailId && !editingItem && (
            <div className="mb-4 px-3 py-2 rounded-sm text-xs font-medium border-l-[3px]"
              style={{ backgroundColor: '#F8F5EC', color: '#2B2B2B', borderLeftColor: '#AF9500' }}>
              Pré-rempli depuis « À encaisser » : bail pré-sélectionné
            </div>
          )}
          <EncaissementForm
            onSubmit={editingItem ? handleUpdate : handleCreate}
            onCancel={cancelForm}
            initialData={editingItem || (prefillBailId ? { bail_id: prefillBailId, amount: prefillAmount } : null)}
            isEdit={!!editingItem}
          />
        </div>
      )}

      {/* Tab: Import CSV */}
      {activeTab === 'import' && (
        <div className="space-y-6 max-w-2xl">
          <div className="border p-4 rounded" style={{ backgroundColor: '#F8F5EC', borderColor: '#E5E5E5' }}>
            <p className="text-sm font-semibold mb-1 font-heading" style={{ color: '#111111' }}>
              Import CSV flexible (export banque, Pennylane, etc.)
            </p>
            <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>
              L'import détecte automatiquement les colonnes date, montant, libellé et locataire.
              Les lignes non-associées à un bail apparaîtront en bas pour traitement manuel.
            </p>
          </div>
          <div
            className="border border-dashed rounded p-10 text-center cursor-pointer transition-colors"
            style={{ borderColor: csvFile ? '#AF9500' : '#CFCFCF', backgroundColor: csvFile ? '#FBF8EC' : '#FFFFFF' }}
            onDragOver={e => e.preventDefault()}
            onDrop={handleFileDrop}
            onClick={() => fileInputRef.current?.click()}>
            <input type="file" accept=".csv" ref={fileInputRef} className="hidden" onChange={handleFileChange} />
            <div className="mb-3 flex justify-center text-neutral-700">{csvFile ? <FileText size={28} strokeWidth={1.5} aria-hidden /> : <Upload size={28} strokeWidth={1.5} aria-hidden />}</div>
            {csvFile ? (
              <>
                <p className="text-sm font-semibold" style={{ color: '#111111' }}>{csvFile.name}</p>
                <p className="text-xs mt-1" style={{ color: '#6B6B6B' }}>
                  {fmtNombre(csvFile.size / 1024, 1)} Ko — Cliquer pour changer
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium" style={{ color: '#6B6B6B' }}>Glissez-déposez votre fichier CSV ici</p>
                <p className="text-xs mt-1" style={{ color: '#6B6B6B' }}>ou cliquez pour parcourir</p>
              </>
            )}
          </div>
          {csvFile && !importResult && (
            <button onClick={handleImport} disabled={importing}
              className="btn-secondary w-full">
              {importing ? 'Import en cours…' : 'Importer le fichier'}
            </button>
          )}
          {importResult && (
            <div className="card p-4 space-y-1">
              <p className="section-title text-sm">Résultat de l'import</p>
              <div className="flex gap-4 mt-2 flex-wrap">
                <span className="badge-actif">
                  {importResult.imported} importé(s)
                </span>
                {importResult.skipped > 0 && (
                  <span className="badge-vacant">
                    {importResult.skipped} doublon(s)
                  </span>
                )}
                {importResult.unmatched_count > 0 && (
                  <span className="badge-erreur">
                    {importResult.unmatched_count} non-associé(s)
                  </span>
                )}
              </div>
            </div>
          )}
          {importResult && importResult.unmatched.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-4 py-3 border-b border-neutral-200">
                <p className="section-title text-sm">Lignes non associées</p>
              </div>
              <div className="divide-y divide-neutral-200">
                {importResult.unmatched.map(row => (
                  <div key={row.row_index} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: '#111111' }}>
                        {row.reference || '(pas de libellé)'}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                        {row.date} · {row.montant != null
                          ? fmtMontant(row.montant)
                          : '—'}
                        {row.locataire_hint ? ` · ${row.locataire_hint}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={unmatchedAssign[row.row_index] || ''}
                        onChange={e => setUnmatchedAssign(prev => ({ ...prev, [row.row_index]: e.target.value }))}
                        className="input-field !w-auto text-xs !py-1.5"
                        style={{ minWidth: '180px' }}>
                        <option value="">— Choisir un bail —</option>
                        {bauxList.map((b: any) => (
                          <option key={b.id} value={b.id}>{getBailLabel(b)}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => handleAssignUnmatched(row.row_index, unmatchedAssign[row.row_index])}
                        disabled={!unmatchedAssign[row.row_index]}
                        className="btn-secondary !px-3 !py-1 text-xs">
                        Associer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {importResult && (
            <button onClick={() => { setCsvFile(null); setImportResult(null); setUnmatchedAssign({}) }}
              className="link-gold inline-flex items-center gap-1 text-sm">
              <ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> Importer un autre fichier
            </button>
          )}
        </div>
      )}

      {/* Tab: Pennylane */}
      {activeTab === 'pennylane' && (
        <PennylaneTab onImported={refresh} />
      )}

      {/* Tab: Export FEC */}
      {activeTab === 'fec' && (
        <div className="space-y-6 max-w-lg">
          <div className="border p-4 rounded" style={{ backgroundColor: '#F8F5EC', borderColor: '#E5E5E5' }}>
            <p className="text-sm font-semibold mb-1 font-heading" style={{ color: '#111111' }}>
              Fichier des écritures comptables (FEC)
            </p>
            <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>
              Export au format FEC conforme à l'article A47 A-1 du Livre des Procédures Fiscales.
              Génère 2 écritures par encaissement : débit banque (512000) et crédit loyers (706100).
            </p>
          </div>

          <div className="card p-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                Année fiscale
              </label>
              <select
                value={fecAnnee}
                onChange={e => setFecAnnee(Number(e.target.value))}
                className="input-field">
                {[2023, 2024, 2025, 2026].map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                Société (SCI) — optionnel
              </label>
              <select
                value={fecSciId}
                onChange={e => setFecSciId(e.target.value)}
                className="input-field">
                <option value="">— Toutes les sociétés —</option>
                {sciList.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <p className="text-xs mt-1" style={{ color: '#6B6B6B' }}>
                Laissez vide pour exporter toutes les SCI dans un seul fichier.
              </p>
            </div>

            <button
              onClick={handleFecExport}
              disabled={fecLoading}
              className="btn-secondary w-full">
              {fecLoading ? (
                <>
                  <Spinner size={14} />
                  Génération en cours…
                </>
              ) : (
                <><Download size={16} strokeWidth={1.5} aria-hidden /> Télécharger FEC {fecAnnee}{fecSciId ? ` — ${sciList.find((s: any) => s.id === Number(fecSciId))?.name || ''}` : ''}</>
              )}
            </button>
          </div>

          <div className="border p-4 rounded" style={{ borderColor: '#E5E5E5', backgroundColor: '#F8F5EC' }}>
            <p className="text-xs font-semibold mb-2 font-heading" style={{ color: '#2B2B2B' }}>Structure du fichier généré</p>
            <div className="space-y-1.5">
              {[
                { compte: '512000', lib: 'Banque — débit du paiement reçu' },
                { compte: '706100', lib: 'Produits des loyers — crédit' },
              ].map(row => (
                <div key={row.compte} className="flex items-center gap-3 text-xs" style={{ color: '#6B6B6B' }}>
                  <span className="font-mono font-semibold px-2 py-0.5 rounded-sm bg-white border border-neutral-200" style={{ color: '#111111' }}>
                    {row.compte}
                  </span>
                  <span>{row.lib}</span>
                </div>
              ))}
            </div>
            <p className="text-xs mt-3" style={{ color: '#6B6B6B' }}>
              Format : texte tabulé (TAB) · Encodage : UTF-8 avec BOM · Compatible FEC Validator
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
