import { useState, useRef } from 'react'
import toast from 'react-hot-toast'
import { bauxAPI } from '../services/api'
import { StatusBadge, fmtMontant, fmtDate } from './ui'
import { X, Download, Upload, AlertTriangle, CheckCircle2, ArrowLeft } from 'lucide-react'

type Step = 1 | 2 | 3
type RowAction = 'create' | 'overwrite' | 'ignore'

interface ImportRow {
  _row: number
  status: 'new' | 'conflict' | 'error'
  errors: string[]
  warnings: string[]
  action: RowAction
  nom: string
  prenom: string
  email: string
  lot_code: string
  immeuble_nom: string
  sci_nom: string
  loyer_ht: number | null
  start_date: string | null
  type_bail: string
  locataire_conflict: boolean
  bail_conflict: boolean
  [key: string]: any
}

interface Summary { total: number; new: number; conflicts: number; errors: number }

interface Props { onClose: () => void; onImported: () => void }

export default function ImportBaux({ onClose, onImported }: Props) {
  const [step, setStep]       = useState<Step>(1)
  const [rows, setRows]       = useState<ImportRow[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  // ─── Étape 1 : télécharger template ──────────────────────────────────────
  const handleDownload = async () => {
    const res = await bauxAPI.importTemplate()
    const url = URL.createObjectURL(new Blob([res.data]))
    const a   = document.createElement('a')
    a.href = url; a.download = 'template_import_baux.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  // ─── Étape 1 → 2 : upload et preview ─────────────────────────────────────
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setLoading(true)
    try {
      const res = await bauxAPI.importPreview(file)
      setRows(res.data.rows)
      setSummary(res.data.summary)
      setStep(2)
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur lecture fichier')
    } finally {
      setLoading(false)
    }
  }

  // ─── Changer action d'une ligne ───────────────────────────────────────────
  const setAction = (rowIdx: number, action: RowAction) => {
    setRows(r => r.map((row, i) => i === rowIdx ? { ...row, action } : row))
  }

  const setAllConflicts = (action: RowAction) => {
    setRows(r => r.map(row => row.status === 'conflict' ? { ...row, action } : row))
  }

  // ─── Étape 2 → 3 : confirmer import ──────────────────────────────────────
  const handleConfirm = async () => {
    setLoading(true)
    try {
      const res = await bauxAPI.importConfirm(rows)
      const { created, skipped, errors } = res.data
      if (errors?.length) {
        errors.forEach((e: string) => toast.error(e, { duration: 6000 }))
      }
      toast.success(`${created} bail(s) importé(s), ${skipped} ignoré(s)`)
      setStep(3)
      onImported()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur lors de l\'import')
    } finally {
      setLoading(false)
    }
  }

  const formatEur = (v: number | null) =>
    v != null ? fmtMontant(v * 12) : '—'

  const actionToLabel: Record<RowAction, string> = {
    create:    'Créer',
    overwrite: 'Écraser',
    ignore:    'Ignorer',
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white rounded shadow-2xl w-full flex flex-col"
        style={{ maxWidth: step === 2 ? '900px' : '520px', maxHeight: '90vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b" style={{ borderColor: '#E5E5E5' }}>
          <div>
            <h2 className="section-title">Import Excel · Baux</h2>
            <p className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
              Étape {step} / 3 · {step === 1 ? 'Préparer le fichier' : step === 2 ? 'Vérifier et configurer' : 'Import terminé'}
            </p>
          </div>
          <button onClick={onClose} className="btn-ghost" aria-label="Fermer"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-5">

          {/* ── Étape 1 ── */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="rounded border p-4" style={{ borderColor: '#E5E5E5' }}>
                <p className="text-sm font-semibold font-heading mb-2" style={{ color: '#111111' }}>1. Télécharger le modèle</p>
                <p className="text-xs mb-3" style={{ color: '#6B6B6B' }}>
                  Remplissez le fichier Excel avec vos données. Le loyer et les charges doivent être saisis en <strong>montants annuels HC</strong>.
                </p>
                <button onClick={handleDownload} className="btn-secondary">
                  <Download size={16} strokeWidth={1.5} aria-hidden /> Télécharger le modèle
                </button>
              </div>

              <div className="rounded border p-4" style={{ borderColor: '#E5E5E5' }}>
                <p className="text-sm font-semibold font-heading mb-2" style={{ color: '#111111' }}>2. Importer le fichier rempli</p>
                <p className="text-xs mb-3" style={{ color: '#6B6B6B' }}>
                  Format accepté : <code>.xlsx</code>, 10 Mo maximum
                </p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={loading}
                  className="btn-primary">
                  <Upload size={16} strokeWidth={1.5} aria-hidden />
                  {loading ? 'Analyse en cours…' : 'Sélectionner le fichier'}
                </button>
              </div>
            </div>
          )}

          {/* ── Étape 2 ── */}
          {step === 2 && summary && (
            <div className="space-y-4">
              {/* Résumé */}
              <div className="grid grid-cols-4 gap-3">
                {[
                  { label: 'Total lignes',  val: summary.total },
                  { label: 'Nouvelles',     val: summary.new },
                  { label: 'Conflits',      val: summary.conflicts },
                  { label: 'Erreurs',       val: summary.errors, alerte: summary.errors > 0 },
                ].map(k => (
                  <div key={k.label} className="card p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] font-heading text-neutral-500">{k.label}</p>
                    <p className="text-xl font-semibold font-heading tabular-nums mt-1" style={{ color: k.alerte ? '#B3261E' : '#111111' }}>{k.val}</p>
                  </div>
                ))}
              </div>

              {/* Actions globales conflits */}
              {summary.conflicts > 0 && (
                <div className="flex items-center gap-2 flex-wrap rounded p-3"
                  style={{ backgroundColor: '#FBEBD6' }}>
                  <AlertTriangle size={16} strokeWidth={1.5} style={{ color: '#B26A00' }} aria-hidden />
                  <span className="text-xs font-semibold" style={{ color: '#B26A00' }}>
                    {summary.conflicts} conflit(s) · action globale :
                  </span>
                  {(['overwrite', 'ignore'] as RowAction[]).map(a => (
                    <button key={a} onClick={() => setAllConflicts(a)}
                      className="btn-secondary text-xs px-3 py-1">
                      {actionToLabel[a]} tous
                    </button>
                  ))}
                </div>
              )}

              {/* Tableau */}
              <div className="rounded border overflow-hidden" style={{ borderColor: '#E5E5E5' }}>
                <div className="overflow-x-auto">
                  <table className="table-akili text-xs">
                    <thead>
                      <tr>
                        {['#', 'Statut', 'Locataire', 'Lot', 'Immeuble', 'Loyer annuel', 'Début', 'Type', 'Action'].map(h => (
                          <th key={h} style={h === 'Loyer annuel' ? { textAlign: 'right' } : undefined}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, i) => (
                        <tr key={row._row}>
                          <td className="px-3 py-2.5" style={{ color: '#6B6B6B' }}>{row._row}</td>
                          <td className="px-3 py-2.5">
                            {row.status === 'new' && <StatusBadge statut="succes">Nouveau</StatusBadge>}
                            {row.status === 'conflict' && <StatusBadge statut="attention">Conflit</StatusBadge>}
                            {row.status === 'error' && (
                              <span className="badge-erreur" title={row.errors.join(' | ')}>
                                Erreur
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-medium" style={{ color: '#111111' }}>
                            {row.prenom} {row.nom}
                            {row.warnings.length > 0 && (
                              <span className="ml-1 inline-flex align-middle" style={{ color: '#B26A00' }} title={row.warnings.join(' | ')}><AlertTriangle size={12} strokeWidth={1.5} /></span>
                            )}
                          </td>
                          <td className="px-3 py-2.5" style={{ color: '#111111' }}>{row.lot_code}</td>
                          <td className="px-3 py-2.5" style={{ color: '#6B6B6B' }}>{row.immeuble_nom}</td>
                          <td className="px-3 py-2.5 font-medium num" style={{ color: '#111111' }}>{formatEur(row.loyer_ht)}</td>
                          <td className="px-3 py-2.5" style={{ color: '#6B6B6B' }}>
                            {row.start_date ? fmtDate(row.start_date) : '—'}
                          </td>
                          <td className="px-3 py-2.5 capitalize" style={{ color: '#6B6B6B' }}>{row.type_bail}</td>
                          <td className="px-3 py-2.5">
                            {row.status === 'error' ? (
                              <span className="text-xs" style={{ color: '#B3261E' }}>—</span>
                            ) : row.status === 'new' ? (
                              <span className="text-xs font-medium" style={{ color: '#2E7D4F' }}>Créer</span>
                            ) : (
                              <select
                                value={row.action}
                                onChange={e => setAction(i, e.target.value as RowAction)}
                                className="border rounded-sm px-2 py-1 text-xs outline-none bg-white"
                                style={{ borderColor: '#E5E5E5', color: '#111111' }}>
                                <option value="overwrite">Écraser</option>
                                <option value="ignore">Ignorer</option>
                              </select>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ── Étape 3 ── */}
          {step === 3 && (
            <div className="flex flex-col items-center justify-center py-8 gap-4">
              <CheckCircle2 size={32} strokeWidth={1.5} style={{ color: '#2E7D4F' }} aria-hidden />
              <p className="section-title">Import terminé</p>
              <p className="text-sm text-center" style={{ color: '#6B6B6B' }}>
                Les baux ont été importés avec succès.
              </p>
              <button onClick={onClose} className="btn-primary mt-2">
                Fermer
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        {step === 2 && (
          <div className="flex justify-between items-center px-6 py-4 border-t" style={{ borderColor: '#E5E5E5' }}>
            <button onClick={() => setStep(1)} className="btn-secondary">
              <ArrowLeft size={16} strokeWidth={1.5} aria-hidden /> Retour
            </button>
            <button
              onClick={handleConfirm}
              disabled={loading || rows.filter(r => r.status !== 'error' && r.action === 'create').length === 0 &&
                rows.filter(r => r.status === 'conflict' && r.action === 'overwrite').length === 0}
              className="btn-primary">
              {loading ? 'Import en cours…' : `Confirmer l'import (${rows.filter(r => r.status !== 'error' && r.action !== 'ignore').length} baux)`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
