import { useState, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { chargesReellesAPI, immeublesAPI, pennylaneAPI } from '../services/api'
import { useSci } from '../context/SciContext'
import { useRole } from '../hooks/useRole'
import { Pencil, Plus, Landmark, Download, Scale, CheckCircle2 } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, fmtMontant } from '../components/ui'

// ─── Types & constantes ───────────────────────────────────────────────────────

const TYPES_CHARGE = [
  { value: 'eau',           label: 'Eau' },
  { value: 'electricite',   label: 'Électricité' },
  { value: 'chauffage',     label: 'Chauffage' },
  { value: 'gaz',           label: 'Gaz' },
  { value: 'gardiennage',   label: 'Gardiennage' },
  { value: 'entretien',     label: 'Entretien / Nettoyage' },
  { value: 'travaux',       label: 'Travaux' },
  { value: 'assurance',     label: 'Assurance' },
  { value: 'taxe_fonciere', label: 'Taxe foncière' },
  { value: 'autre',         label: 'Autre' },
]

const MOIS_FR = ['', 'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun',
                 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc']

const currentYear = new Date().getFullYear()

type Tab = 'saisie' | 'pennylane' | 'regularisation'

// En-têtes de colonnes chiffrées (alignées à droite)
const NUM_HEADERS = new Set(['Montant HT', 'TTC', 'Montant', 'Charges/mois', 'Mois actifs', 'Provisions', 'Charges réelles', 'Solde'])

const fmt = (n: number) => fmtMontant(n ?? 0)

// ─── Formulaire de saisie ─────────────────────────────────────────────────────

const emptyForm = {
  sci_id: '', immeuble_id: '', lot_id: '', bail_id: '',
  periode_annee: currentYear, periode_mois: '',
  type_charge: 'autre', libelle: '',
  montant_ht: '', tva_taux: '0', montant_ttc: '',
  date_facture: '', reference: '', notes: '',
}

function SaisieTab({
  immeubles, refetch, canEdit,
}: {
  immeubles: any[], refetch: () => void, canEdit: boolean,
}) {
  const { selectedSciId } = useSci()
  const [form, setForm] = useState<any>({ ...emptyForm, sci_id: selectedSciId ?? '' })
  const [loading, setLoading] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)

  const { canDelete } = useRole()

  const { data: allCharges = [], isLoading } = useQuery({
    queryKey: ['charges-reelles', selectedSciId],
    queryFn: async () => (await chargesReellesAPI.getAll(selectedSciId ? { sci_id: selectedSciId } : {})).data,
  })

  const { data: lotsData = [] } = useQuery({
    queryKey: ['lots-for-imm', form.immeuble_id],
    queryFn: async () => {
      if (!form.immeuble_id) return []
      const res = await fetch(`/api/lots/immeuble/${form.immeuble_id}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      })
      return res.json()
    },
    enabled: !!form.immeuble_id,
  })

  const set = (k: string, v: any) => {
    setForm((prev: any) => {
      const next = { ...prev, [k]: v }
      // Auto-calc TTC
      if (k === 'montant_ht' || k === 'tva_taux') {
        const ht  = parseFloat(k === 'montant_ht'  ? v : next.montant_ht)  || 0
        const tva = parseFloat(k === 'tva_taux' ? v : next.tva_taux) || 0
        next.montant_ttc = (ht * (1 + tva / 100)).toFixed(2)
      }
      if (k === 'montant_ttc') {
        const ttc = parseFloat(v) || 0
        const tva = parseFloat(next.tva_taux) || 0
        next.montant_ht = tva > 0 ? (ttc / (1 + tva / 100)).toFixed(2) : ttc.toFixed(2)
      }
      // Reset lot si changement immeuble
      if (k === 'immeuble_id') { next.lot_id = ''; next.bail_id = '' }
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.libelle || !form.montant_ttc) {
      toast.error('Libellé et montant requis')
      return
    }
    setLoading(true)
    try {
      const payload = {
        ...form,
        sci_id:       form.sci_id       ? Number(form.sci_id)       : null,
        immeuble_id:  form.immeuble_id  ? Number(form.immeuble_id)  : null,
        lot_id:       form.lot_id       ? Number(form.lot_id)       : null,
        bail_id:      form.bail_id      ? Number(form.bail_id)      : null,
        periode_mois: form.periode_mois ? Number(form.periode_mois) : null,
        tva_taux:     Number(form.tva_taux),
        montant_ht:   Number(form.montant_ht) || 0,
        montant_ttc:  Number(form.montant_ttc),
      }
      if (editingId) {
        await chargesReellesAPI.update(editingId, payload)
        toast.success('Charge mise à jour')
        setEditingId(null)
      } else {
        await chargesReellesAPI.create(payload)
        toast.success('Charge enregistrée')
      }
      setForm({ ...emptyForm, sci_id: selectedSciId ?? '' })
      refetch()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await chargesReellesAPI.delete(id)
      toast.success('Charge supprimée')
      refetch()
    } catch {
      toast.error('Erreur suppression')
    }
  }

  const handleEdit = (c: any) => {
    setEditingId(c.id)
    setForm({
      sci_id: c.sci_id ?? '', immeuble_id: c.immeuble_id ?? '', lot_id: c.lot_id ?? '',
      bail_id: c.bail_id ?? '',
      periode_annee: c.periode_annee, periode_mois: c.periode_mois ?? '',
      type_charge: c.type_charge, libelle: c.libelle,
      montant_ht: c.montant_ht, tva_taux: c.tva_taux, montant_ttc: c.montant_ttc,
      date_facture: c.date_facture ? c.date_facture.substring(0, 10) : '',
      reference: c.reference ?? '', notes: c.notes ?? '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const inputCls = 'input-field'
  const labelCls = 'block text-xs font-semibold mb-1'

  return (
    <div className="space-y-6">
      {/* Formulaire */}
      {canEdit && (
        <div className="card p-5">
          <h3 className="section-title mb-4 flex items-center gap-2">
            {editingId
              ? <><Pencil size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden /> Modifier la charge</>
              : <><Plus size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden /> Nouvelle charge réelle</>}
          </h3>
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Ligne 1 : périmètre */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Immeuble</label>
                <select value={form.immeuble_id} onChange={e => set('immeuble_id', e.target.value)}
                  className={inputCls}>
                  <option value="">— Tous immeubles —</option>
                  {immeubles.map((im: any) => (
                    <option key={im.id} value={im.id}>{im.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Lot <span style={{ color: '#6B6B6B' }}>(optionnel)</span></label>
                <select value={form.lot_id} onChange={e => set('lot_id', e.target.value)}
                  disabled={!form.immeuble_id}
                  className={inputCls}>
                  <option value="">— Tous lots —</option>
                  {lotsData.map((l: any) => (
                    <option key={l.id} value={l.id}>{l.code} {l.name ? `— ${l.name}` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Type de charge</label>
                <select value={form.type_charge} onChange={e => set('type_charge', e.target.value)}
                  className={inputCls}>
                  {TYPES_CHARGE.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
            </div>

            {/* Ligne 2 : libellé */}
            <div>
              <label className={labelCls} style={{ color: '#2B2B2B' }}>Libellé *</label>
              <input required value={form.libelle} onChange={e => set('libelle', e.target.value)}
                className={inputCls}
                placeholder="Ex: Facture EDF janv. 2025 — Imm. Clairoix" />
            </div>

            {/* Ligne 3 : montants */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Montant HT (€)</label>
                <input type="number" step="0.01" min="0" value={form.montant_ht}
                  onChange={e => set('montant_ht', e.target.value)}
                  className={inputCls} placeholder="0,00" />
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>TVA (%)</label>
                <select value={form.tva_taux} onChange={e => set('tva_taux', e.target.value)}
                  className={inputCls}>
                  <option value="0">0 %</option>
                  <option value="5.5">5,5 %</option>
                  <option value="10">10 %</option>
                  <option value="20">20 %</option>
                </select>
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Montant TTC (€) *</label>
                <input required type="number" step="0.01" min="0" value={form.montant_ttc}
                  onChange={e => set('montant_ttc', e.target.value)}
                  className={inputCls} placeholder="0,00" />
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Date facture</label>
                <input type="date" value={form.date_facture}
                  onChange={e => set('date_facture', e.target.value)}
                  className={inputCls} />
              </div>
            </div>

            {/* Ligne 4 : période + référence */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Année *</label>
                <input required type="number" min="2020" max="2099" value={form.periode_annee}
                  onChange={e => set('periode_annee', e.target.value)}
                  className={inputCls} />
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Mois <span style={{ color: '#6B6B6B' }}>(optionnel)</span></label>
                <select value={form.periode_mois} onChange={e => set('periode_mois', e.target.value)}
                  className={inputCls}>
                  <option value="">— Annuel —</option>
                  {MOIS_FR.slice(1).map((m, i) => (
                    <option key={i + 1} value={i + 1}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Référence facture</label>
                <input value={form.reference} onChange={e => set('reference', e.target.value)}
                  className={inputCls} placeholder="FACT-2025-001" />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-1">
              {editingId && (
                <button type="button" onClick={() => { setEditingId(null); setForm({ ...emptyForm, sci_id: selectedSciId ?? '' }) }}
                  className="btn-secondary">
                  Annuler
                </button>
              )}
              <button type="submit" disabled={loading}
                className="btn-primary">
                {loading ? '…' : editingId ? 'Mettre à jour' : 'Enregistrer la charge'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Liste */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-200 flex items-center justify-between bg-white">
          <p className="text-[11px] font-semibold uppercase tracking-wide font-heading text-neutral-500">
            Charges enregistrées — {allCharges.length} entrée(s)
          </p>
        </div>
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Spinner size={24} />
          </div>
        ) : allCharges.length === 0 ? (
          <EmptyState title="Aucune charge enregistrée" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['Année', 'Immeuble / Lot', 'Type', 'Libellé', 'Montant HT', 'TTC', 'Source', 'Actions'].map(h => (
                    <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : ''}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allCharges.map((c: any) => (
                  <tr key={c.id} className="table-row-hover">
                    <td className="px-4 py-3 text-xs font-semibold" style={{ color: '#111111' }}>
                      {c.periode_annee}{c.periode_mois ? ` / ${MOIS_FR[c.periode_mois]}` : ''}
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: '#2B2B2B' }}>
                      <p className="font-medium">{c.immeuble_name ?? '—'}</p>
                      {c.lot_code && <p style={{ color: '#6B6B6B' }}>{c.lot_code}{c.lot_name ? ` ${c.lot_name}` : ''}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="badge-termine">
                        {TYPES_CHARGE.find(t => t.value === c.type_charge)?.label ?? c.type_charge}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: '#2B2B2B' }}>
                      <p>{c.libelle}</p>
                      {c.reference && <p style={{ color: '#6B6B6B' }}>{c.reference}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs num font-medium" style={{ color: '#2B2B2B' }}>
                      {fmt(parseFloat(c.montant_ht))}
                    </td>
                    <td className="px-4 py-3 text-xs num font-semibold" style={{ color: '#111111' }}>
                      {fmt(parseFloat(c.montant_ttc))}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="badge-termine">
                        {c.source === 'pennylane' ? 'Pennylane' : 'Manuel'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {canEdit && (
                          <button onClick={() => handleEdit(c)}
                            className="text-xs link-gold">
                            Modifier
                          </button>
                        )}
                        {canDelete && (
                          <button onClick={() => handleDelete(c.id)}
                            className="btn-danger text-xs">
                            Supprimer
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Onglet Pennylane ─────────────────────────────────────────────────────────

function PennylaneTab({ immeubles, refetch }: { immeubles: any[], refetch: () => void }) {
  const { sciList, selectedSciId } = useSci()
  const [sciId, setSciId]           = useState<number | ''>(selectedSciId ?? '')
  const [token, setToken]           = useState('')
  const [tokenStatus, setTokenStatus] = useState<any>(null)
  const [tokenLoading, setTokenLoading] = useState(false)
  const [transactions, setTransactions] = useState<any[]>([])
  const [txLoading, setTxLoading]   = useState(false)
  const [cursor, setCursor]         = useState<string | null>(null)
  const [hasMore, setHasMore]       = useState(false)
  const [matchOverrides, setMatchOverrides] = useState<Record<string, { immeuble_id: string; type_charge: string }>>({})
  const [importing, setImporting]   = useState(false)
  const [periodeAnnee, setPeriodeAnnee] = useState(currentYear)

  const checkStatus = async (id: number) => {
    try {
      const res = await pennylaneAPI.getStatus(id)
      setTokenStatus(res.data)
    } catch {
      setTokenStatus(null)
    }
  }

  const handleSciChange = (id: number | '') => {
    setSciId(id)
    setTransactions([])
    setCursor(null)
    setTokenStatus(null)
    if (id) checkStatus(id as number)
  }

  const handleSaveToken = async () => {
    if (!sciId || !token.trim()) return
    setTokenLoading(true)
    try {
      await pennylaneAPI.saveToken(sciId as number, token)
      await checkStatus(sciId as number)
      setToken('')
      toast.success('Token Pennylane enregistré')
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Token invalide')
    } finally {
      setTokenLoading(false)
    }
  }

  const handleDeleteToken = async () => {
    if (!sciId) return
    try {
      await pennylaneAPI.deleteToken(sciId as number)
      setTokenStatus(null)
      setTransactions([])
      toast.success('Token supprimé')
    } catch {
      toast.error('Erreur')
    }
  }

  const fetchTransactions = async (nextCursor?: string | null) => {
    if (!sciId) return
    setTxLoading(true)
    try {
      // On réutilise l'API Pennylane mais pour les dépenses (Pennylane filtre côté serveur)
      const res = await pennylaneAPI.getTransactions(sciId as number, {
        cursor: nextCursor ?? undefined,
        type: 'expense',  // filtre côté backend si supporté
      })
      const data = res.data
      const newTxs = (data.transactions ?? []).map((tx: any) => ({
        ...tx,
        // Exclure les transactions déjà importées comme encaissements
        already_imported_charge: false,
      }))
      setTransactions(prev => nextCursor ? [...prev, ...newTxs] : newTxs)
      setHasMore(data.meta?.has_more ?? false)
      setCursor(data.meta?.next_cursor ?? null)
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur chargement transactions')
    } finally {
      setTxLoading(false)
    }
  }

  const handleImportBatch = async () => {
    const toImport = transactions.filter(tx => !tx.already_imported)
    if (!toImport.length) { toast.error('Aucune transaction à importer'); return }
    setImporting(true)
    try {
      const items = toImport.map(tx => {
        const override = matchOverrides[tx.id] ?? {}
        return {
          sci_id:       sciId,
          immeuble_id:  override.immeuble_id ? Number(override.immeuble_id) : (tx.suggested_immeuble_id ?? null),
          type_charge:  override.type_charge || 'autre',
          libelle:      tx.label || tx.thirdparty,
          montant_ht:   Math.abs(tx.amount),
          tva_taux:     tx.vat_rate ?? 0,
          montant_ttc:  Math.abs(tx.amount_with_tax ?? tx.amount),
          date_facture: tx.date,
          reference:    tx.reference ?? null,
          periode_annee: periodeAnnee,
          pennylane_id: tx.id,
        }
      })
      const res = await chargesReellesAPI.importBatch(items)
      toast.success(`${res.data.imported} charge(s) importée(s)`)
      refetch()
      setTransactions([])
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur import')
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Sélection SCI + token */}
      <div className="card p-5">
        <p className="text-[11px] font-semibold uppercase tracking-wide font-heading mb-3 text-neutral-500">
          Connexion Pennylane
        </p>
        <div className="flex flex-wrap gap-3 items-end mb-4">
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>SCI</label>
            <select value={sciId} onChange={e => handleSciChange(e.target.value ? Number(e.target.value) : '')}
              className="input-field !w-auto" style={{ minWidth: '180px' }}>
              <option value="">— Choisir une SCI —</option>
              {sciList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          {sciId && !tokenStatus?.configured && (
            <>
              <div className="flex-1" style={{ minWidth: '200px' }}>
                <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Token API Pennylane</label>
                <input type="password" value={token} onChange={e => setToken(e.target.value)}
                  className="input-field" placeholder="eyJ…" />
              </div>
              <button onClick={handleSaveToken} disabled={tokenLoading || !token.trim()}
                className="btn-secondary">
                {tokenLoading ? '…' : 'Enregistrer'}
              </button>
            </>
          )}
          {tokenStatus?.configured && (
            <div className="flex items-center gap-3">
              <span className="badge-actif gap-1">
                <CheckCircle2 size={12} strokeWidth={1.5} aria-hidden /> Connecté — {tokenStatus.sci_name}{tokenStatus.mode === 'cabinet' ? ' (via le cabinet)' : ''}
              </span>
              {tokenStatus.mode !== 'cabinet' && (
                <button onClick={handleDeleteToken}
                  className="btn-danger text-xs">
                  Déconnecter
                </button>
              )}
            </div>
          )}
        </div>

        {tokenStatus?.configured && (
          <div className="flex items-center gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année à imputer</label>
              <input type="number" min="2020" max="2099" value={periodeAnnee}
                onChange={e => setPeriodeAnnee(Number(e.target.value))}
                className="input-field !w-24" />
            </div>
            <div className="mt-5">
              <button onClick={() => fetchTransactions()} disabled={txLoading}
                className="btn-primary">
                <Landmark size={16} strokeWidth={1.5} aria-hidden /> {txLoading ? 'Chargement…' : 'Charger les dépenses Pennylane'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Transactions */}
      {transactions.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-5 py-3 border-b border-neutral-200 flex items-center justify-between bg-white">
            <p className="text-[11px] font-semibold uppercase tracking-wide font-heading text-neutral-500">
              {transactions.length} transaction(s) — sélectionnez les immeubles à associer
            </p>
            <button onClick={handleImportBatch} disabled={importing}
              className="btn-secondary">
              <Download size={16} strokeWidth={1.5} aria-hidden />
              {importing ? 'Import…' : `Importer tout (${transactions.filter(t => !t.already_imported).length})`}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['Date', 'Tiers / Libellé', 'Montant', 'Immeuble', 'Type', 'Statut'].map(h => (
                    <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : ''}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {transactions.map(tx => {
                  const override = matchOverrides[tx.id] ?? {}
                  return (
                    <tr key={tx.id} style={{ opacity: tx.already_imported ? 0.4 : 1 }}>
                      <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                        {tx.date ? new Date(tx.date).toLocaleDateString('fr-FR') : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-semibold" style={{ color: '#111111' }}>{tx.thirdparty || '—'}</p>
                        <p style={{ color: '#6B6B6B' }}>{tx.label}</p>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold num" style={{ color: '#111111' }}>
                        {fmt(Math.abs(tx.amount))}
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ minWidth: '160px' }}>
                        <select
                          value={override.immeuble_id ?? tx.suggested_immeuble_id ?? ''}
                          onChange={e => setMatchOverrides(prev => ({
                            ...prev,
                            [tx.id]: { ...prev[tx.id], immeuble_id: e.target.value },
                          }))}
                          disabled={tx.already_imported}
                          className="input-field !px-2 !py-1 !text-xs">
                          <option value="">— Non imputé —</option>
                          {immeubles.map((im: any) => (
                            <option key={im.id} value={im.id}>{im.name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ minWidth: '140px' }}>
                        <select
                          value={override.type_charge ?? 'autre'}
                          onChange={e => setMatchOverrides(prev => ({
                            ...prev,
                            [tx.id]: { ...prev[tx.id], type_charge: e.target.value },
                          }))}
                          disabled={tx.already_imported}
                          className="input-field !px-2 !py-1 !text-xs">
                          {TYPES_CHARGE.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {tx.already_imported ? (
                          <span className="badge-termine">Déjà importé</span>
                        ) : (
                          <span className="badge-info">À importer</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {hasMore && (
            <div className="p-4 text-center border-t border-neutral-200">
              <button onClick={() => fetchTransactions(cursor)} disabled={txLoading}
                className="text-sm link-gold">
                {txLoading ? 'Chargement…' : 'Charger plus'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Onglet Régularisation ────────────────────────────────────────────────────

function RegularisationTab({ immeubles }: { immeubles: any[] }) {
  const [annee, setAnnee]             = useState(currentYear - 1)
  const [immeubleId, setImmeubleId]   = useState('')
  const [queried, setQueried]         = useState(false)

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['regularisation', annee, immeubleId],
    queryFn: async () => {
      const params: any = { annee }
      if (immeubleId) params.immeuble_id = immeubleId
      return (await chargesReellesAPI.getRegularisation(params)).data
    },
    enabled: queried,
    staleTime: 10_000,
  })

  const handleCalculer = () => {
    setQueried(true)
    if (queried) refetch()
  }

  const lignes = data?.lignes ?? []
  const kpis   = data?.kpis ?? {}

  // Grouper par immeuble
  const groups = useMemo(() => {
    const map = new Map<string, any[]>()
    for (const l of lignes) {
      const k = l.immeuble_name
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(l)
    }
    return Array.from(map.entries()).map(([name, items]) => ({ name, items }))
  }, [lignes])

  return (
    <div className="space-y-4">
      {/* Filtres */}
      <div className="card p-5">
        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année de régularisation</label>
            <input type="number" min="2020" max="2099" value={annee}
              onChange={e => setAnnee(Number(e.target.value))}
              className="input-field !w-24" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Immeuble</label>
            <select value={immeubleId} onChange={e => setImmeubleId(e.target.value)}
              className="input-field !w-auto" style={{ minWidth: '180px' }}>
              <option value="">Tous les immeubles</option>
              {immeubles.map((im: any) => <option key={im.id} value={im.id}>{im.name}</option>)}
            </select>
          </div>
          <button onClick={handleCalculer} disabled={isLoading}
            className="btn-primary">
            <Scale size={16} strokeWidth={1.5} aria-hidden /> {isLoading ? 'Calcul…' : 'Calculer la régularisation'}
          </button>
        </div>

        {data && (
          <p className="text-xs mt-3" style={{ color: '#6B6B6B' }}>
            Résultat basé sur les baux actifs en {annee} et les charges enregistrées pour cette année.
            Répartition des charges d'immeuble au <strong>prorata des surfaces</strong>.
          </p>
        )}
      </div>

      {/* KPIs */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <KpiTile label="Provisions payées" value={fmt(kpis.total_provisions)} />
          <KpiTile label="Charges réelles" value={fmt(kpis.total_charges)} />
          <KpiTile label="Solde global" value={fmt(kpis.total_solde)}
            hint={kpis.total_solde > 0 ? 'Complément à appeler' : 'Pas de complément'} />
          <KpiTile label="À rembourser" value={`${kpis.nb_remboursements ?? 0} locataires`} />
        </div>
      )}

      {/* Tableau par immeuble */}
      {queried && !isLoading && groups.length === 0 && (
        <div className="card">
          <EmptyState title={`Aucun bail actif trouvé pour ${annee}`} />
        </div>
      )}

      {groups.map(group => {
        const totalProv   = group.items.reduce((s: number, l: any) => s + l.provisions, 0)
        const totalCharge = group.items.reduce((s: number, l: any) => s + l.charges_reelles, 0)
        const totalSolde  = group.items.reduce((s: number, l: any) => s + l.solde, 0)
        return (
          <div key={group.name} className="card overflow-hidden">
            <div className="px-5 py-3 flex items-center gap-3 border-b border-neutral-200 bg-white">
              <span className="w-[3px] h-4 bg-akili-gold" aria-hidden />
              <span className="section-title text-sm">{group.name}</span>
              <span className="text-xs ml-auto font-semibold tabular-nums"
                style={{ color: totalSolde > 0.01 ? '#B3261E' : '#111111' }}>
                Solde : {totalSolde > 0.01 ? `+${fmt(totalSolde)}` : fmt(totalSolde)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="table-akili">
                <thead>
                  <tr>
                    {['Lot', 'Locataire', 'Charges/mois', 'Mois actifs', 'Provisions', 'Charges réelles', 'Solde', 'Type'].map(h => (
                      <th key={h} className={NUM_HEADERS.has(h) ? '!text-right' : h === 'Type' ? '!text-center' : ''}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {group.items.map((l: any) => (
                    <tr key={l.bail_id} className="table-row-hover">
                      <td className="px-4 py-3 text-xs">
                        <p className="font-semibold" style={{ color: '#111111' }}>{l.lot_code}</p>
                        {l.lot_name && <p style={{ color: '#A3A3A3' }}>{l.lot_name}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p style={{ color: '#2B2B2B' }}>{l.locataire_nom}</p>
                        {l.locataire_email && <p style={{ color: '#A3A3A3' }}>{l.locataire_email}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs num" style={{ color: '#2B2B2B' }}>{fmt(l.charges_ht_mensuel)}</td>
                      <td className="px-4 py-3 text-xs num" style={{ color: '#6B6B6B' }}>{l.nb_mois} mois</td>
                      <td className="px-4 py-3 text-xs num" style={{ color: '#111111' }}>{fmt(l.provisions)}</td>
                      <td className="px-4 py-3 text-xs num" style={{ color: '#111111' }}>{fmt(l.charges_reelles)}</td>
                      <td className="px-4 py-3 text-xs num font-semibold"
                        style={{ color: l.solde > 0.01 ? '#B3261E' : '#111111' }}>
                        {l.solde > 0.01 ? `+${fmt(l.solde)}` : fmt(l.solde)}
                      </td>
                      <td className="px-4 py-3 text-xs text-center">
                        {l.type === 'complement' && (
                          <span className="badge-erreur">
                            Complément
                          </span>
                        )}
                        {l.type === 'remboursement' && (
                          <span className="badge-actif">
                            Remboursement
                          </span>
                        )}
                        {l.type === 'equilibre' && (
                          <span className="badge-termine">
                            Équilibre
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ backgroundColor: '#F8F5EC', borderTop: '1px solid #E5E5E5' }}>
                    <td colSpan={4} className="px-4 py-2.5 text-xs font-semibold font-heading" style={{ color: '#111111' }}>
                      Sous-total {group.name}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-right tabular-nums" style={{ color: '#111111' }}>{fmt(totalProv)}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-right tabular-nums" style={{ color: '#111111' }}>{fmt(totalCharge)}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-right tabular-nums"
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
  )
}

// ─── Page principale ──────────────────────────────────────────────────────────

export default function RegularisationCharges() {
  const [tab, setTab] = useState<Tab>('saisie')
  const { canEdit }   = useRole()
  const queryClient   = useQueryClient()

  const { data: immeubles = [] } = useQuery({
    queryKey: ['immeubles'],
    queryFn: async () => (await immeublesAPI.getAll()).data,
  })

  const refetch = () => {
    queryClient.invalidateQueries({ queryKey: ['charges-reelles'] })
  }

  const TABS: { key: Tab; label: string }[] = [
    { key: 'saisie',         label: 'Saisie manuelle' },
    { key: 'pennylane',      label: 'Import Pennylane' },
    { key: 'regularisation', label: 'Régularisation' },
  ]

  return (
    <div>
      <PageHeader
        title="Régularisation de charges"
        subtitle="Saisie des charges réelles · Import Pennylane · Calcul du solde par locataire"
      />

      <div className="flex gap-1 mb-5 border-b border-neutral-200">
        {TABS.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 transition-colors ${tab === t.key ? 'tab-active' : 'tab-inactive'}`}
            style={{ marginBottom: '-1px' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Contenu */}
      {tab === 'saisie'         && <SaisieTab immeubles={immeubles} refetch={refetch} canEdit={canEdit} />}
      {tab === 'pennylane'      && <PennylaneTab immeubles={immeubles} refetch={refetch} />}
      {tab === 'regularisation' && <RegularisationTab immeubles={immeubles} />}
    </div>
  )
}
