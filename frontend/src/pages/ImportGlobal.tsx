import { useState, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import api from '../services/api'
import { PageHeader, KpiTile, StatusBadge } from '../components/ui'
import { Landmark, Building2, DoorOpen, User, FileText, Download, Upload, ArrowRight, CheckCircle2, RotateCcw } from 'lucide-react'

type Preview = {
  sci:        any[]
  immeubles:  any[]
  lots:       any[]
  locataires: any[]
  baux:       any[]
}

type Counts = { sci: number; immeubles: number; lots: number; locataires: number; baux: number }

type Step = 'idle' | 'preview' | 'done'

const SECTIONS = [
  { key: 'sci',        label: 'SCI',        icon: Landmark },
  { key: 'immeubles',  label: 'Immeubles',  icon: Building2 },
  { key: 'lots',       label: 'Lots',       icon: DoorOpen },
  { key: 'locataires', label: 'Locataires', icon: User },
  { key: 'baux',       label: 'Baux',       icon: FileText },
] as const

export default function ImportGlobal() {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)

  const [step, setStep]       = useState<Step>('idle')
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [errors, setErrors]   = useState<string[]>([])
  const [counts, setCounts]   = useState<Counts | null>(null)
  const [results, setResults] = useState<any | null>(null)
  const [fileName, setFileName] = useState('')

  // ── Télécharger le template ──────────────────────────────────────────────────
  const downloadTemplate = async () => {
    try {
      const res = await api.get('/import/global/template', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href = url; a.download = 'template_import_global.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Erreur téléchargement template')
    }
  }

  // ── Upload + Preview ─────────────────────────────────────────────────────────
  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setLoading(true)
    setErrors([])
    setPreview(null)
    setCounts(null)
    setStep('idle')

    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await api.post('/import/global/preview', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      setPreview(res.data.preview)
      setErrors(res.data.errors ?? [])
      setCounts(res.data.counts)
      setStep('preview')
    } catch (err: any) {
      toast.error(err.response?.data?.error ?? 'Erreur lors de l\'analyse du fichier')
    } finally {
      setLoading(false)
    }
  }

  // ── Confirmer l'import ───────────────────────────────────────────────────────
  const confirmImport = async () => {
    if (!preview) return
    setLoading(true)
    try {
      const res = await api.post('/import/global/confirm', { preview })
      setResults(res.data.results)
      setStep('done')
      qc.invalidateQueries({ queryKey: ['sci'] })
      qc.invalidateQueries({ queryKey: ['immeubles'] })
      qc.invalidateQueries({ queryKey: ['lots'] })
      qc.invalidateQueries({ queryKey: ['locataires'] })
      qc.invalidateQueries({ queryKey: ['baux'] })
      toast.success('Import réalisé avec succès')
    } catch (err: any) {
      toast.error(err.response?.data?.error ?? 'Erreur lors de l\'import')
    } finally {
      setLoading(false)
    }
  }

  const reset = () => {
    setStep('idle'); setPreview(null); setErrors([]); setCounts(null); setResults(null); setFileName('')
    if (fileRef.current) fileRef.current.value = ''
  }

  const hasBlockingErrors = errors.length > 0 && errors.some(e => !e.includes('déjà existant'))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import global"
        subtitle="Importez SCI, immeubles, lots, locataires et baux en une seule opération"
        actions={step !== 'idle' ? (
          <button onClick={reset} className="btn-secondary">
            <RotateCcw size={16} strokeWidth={1.5} aria-hidden /> Recommencer
          </button>
        ) : undefined}
      />

      {/* Étape 1 : télécharger + uploader */}
      {step === 'idle' && (
        <div className="space-y-4">
          {/* Télécharger template */}
          <div className="card p-6 flex items-center gap-5">
            <div className="flex-shrink-0 w-10 h-10 rounded-sm border border-neutral-200 flex items-center justify-center text-neutral-700">
              <Download size={18} strokeWidth={1.5} aria-hidden />
            </div>
            <div className="flex-1">
              <p className="font-semibold font-heading" style={{ color: '#111111' }}>Étape 1 · Télécharger le modèle Excel</p>
              <p className="text-sm mt-0.5" style={{ color: '#6B6B6B' }}>
                5 onglets : SCI · Immeubles · Lots · Locataires · Baux. Chaque ligne d'exemple est à remplacer par vos données
              </p>
            </div>
            <button onClick={downloadTemplate} className="btn-secondary flex-shrink-0">
              Télécharger
            </button>
          </div>

          {/* Uploader */}
          <div className="card p-6">
            <div className="flex items-center gap-5">
              <div className="flex-shrink-0 w-10 h-10 rounded-sm border border-neutral-200 flex items-center justify-center text-neutral-700">
                <Upload size={18} strokeWidth={1.5} aria-hidden />
              </div>
              <div className="flex-1">
                <p className="font-semibold font-heading" style={{ color: '#111111' }}>Étape 2 · Importer votre fichier complété</p>
                <p className="text-sm mt-0.5" style={{ color: '#6B6B6B' }}>
                  Fichier .xlsx, 10 Mo maximum. Les données existantes ne seront pas écrasées
                </p>
              </div>
              <label className={`btn-primary cursor-pointer flex-shrink-0 ${loading ? 'opacity-50' : ''}`}>
                {loading ? 'Analyse…' : 'Choisir le fichier'}
                <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={handleFile} disabled={loading} />
              </label>
            </div>
          </div>

          {/* Ordre d'import */}
          <div className="card p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] font-heading mb-3 text-neutral-500">
              Ordre d'import
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              {SECTIONS.map((s, i) => (
                <div key={s.key} className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-sm border border-neutral-200 text-neutral-900">
                    <s.icon size={14} strokeWidth={1.5} className="text-neutral-700" aria-hidden /> {s.label}
                  </span>
                  {i < SECTIONS.length - 1 && <ArrowRight size={14} strokeWidth={1.5} className="text-neutral-400" aria-hidden />}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Étape 2 : Preview */}
      {step === 'preview' && preview && (
        <div className="space-y-4">
          <p className="text-sm font-medium" style={{ color: '#6B6B6B' }}>
            Fichier analysé : <strong style={{ color: '#111111' }}>{fileName}</strong>
          </p>

          {/* Compteurs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {SECTIONS.map(s => (
              <KpiTile key={s.key} label={s.label} value={counts?.[s.key] ?? 0} icon={s.icon} />
            ))}
          </div>

          {/* Erreurs bloquantes */}
          {errors.filter(e => !e.includes('déjà existant')).length > 0 && (
            <div className="rounded p-4 space-y-1"
              style={{ backgroundColor: '#F8E3E1' }}>
              <p className="text-sm font-semibold mb-2" style={{ color: '#B3261E' }}>
                Erreurs à corriger avant import
              </p>
              {errors.filter(e => !e.includes('déjà existant')).map((e, i) => (
                <p key={i} className="text-xs" style={{ color: '#B3261E' }}>• {e}</p>
              ))}
            </div>
          )}

          {/* Warnings (doublons) */}
          {errors.filter(e => e.includes('déjà existant')).length > 0 && (
            <div className="rounded p-4 space-y-1"
              style={{ backgroundColor: '#FBEBD6' }}>
              <p className="text-sm font-semibold mb-2" style={{ color: '#B26A00' }}>
                Ces entrées existent déjà et seront ignorées
              </p>
              {errors.filter(e => e.includes('déjà existant')).map((e, i) => (
                <p key={i} className="text-xs" style={{ color: '#B26A00' }}>• {e}</p>
              ))}
            </div>
          )}

          {/* Aperçu détaillé par section */}
          {SECTIONS.map(s => {
            const rows = preview[s.key]
            if (!rows.length) return null
            // Labels lisibles par clé
            const LABELS: Record<string, string> = {
              name: 'Nom', sci_name: 'SCI', immeuble_name: 'Immeuble',
              code: 'Réf. lot', type: 'Type', surface: 'Surface (m²)', floor: 'Étage',
              company_name: 'Raison sociale', first_name: 'Prénom', last_name: 'Nom',
              email: 'Email', phone: 'Téléphone',
              lot_code: 'Lot', locataire_ref: 'Locataire', bail_ref: 'Réf. bail',
              start_date: 'Début', end_date: 'Fin', loyer_ht: 'Loyer HT', type_bail: 'Type bail',
            }
            const HIDDEN = ['notes', 'tenant_id', 'tva_rate', 'tva_applicable', 'indexation', 'indice', 'date_indexation', 'charges_ht', 'depot_garantie', 'frequency', 'address', 'postal_code', 'city', 'tva_number']
            return (
              <div key={s.key} className="card overflow-hidden">
                <div className="px-5 py-3 flex items-center gap-2 border-b border-neutral-200 bg-akili-ivory">
                  <s.icon size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
                  <span className="font-semibold text-sm font-heading text-neutral-900">{s.label}</span>
                  <span className="ml-auto"><StatusBadge statut="na">{rows.length} ligne{rows.length > 1 ? 's' : ''}</StatusBadge></span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <tbody>
                      {rows.slice(0, 5).map((row: any, i: number) => (
                        <tr key={i} style={{ borderBottom: '1px solid #E5E5E5' }}>
                          {Object.entries(row)
                            .filter(([k]) => !HIDDEN.includes(k))
                            .slice(0, 6)
                            .map(([k, v]) => (
                            <td key={k} className="px-4 py-2" style={{ color: '#2B2B2B' }}>
                              <span className="font-medium" style={{ color: '#A3A3A3' }}>{LABELS[k] ?? k}: </span>
                              {v == null || v === ''
                                ? <span style={{ color: '#CFCFCF', fontStyle: 'italic' }}>(auto)</span>
                                : String(v)}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {rows.length > 5 && (
                        <tr><td colSpan={6} className="px-4 py-2 text-center text-xs" style={{ color: '#A3A3A3' }}>
                          + {rows.length - 5} ligne{rows.length - 5 > 1 ? 's' : ''} supplémentaire{rows.length - 5 > 1 ? 's' : ''}
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            <button onClick={reset} className="btn-secondary">
              Annuler
            </button>
            <button onClick={confirmImport} disabled={loading || hasBlockingErrors}
              className="btn-primary flex-1">
              {loading ? 'Import en cours…' : hasBlockingErrors ? 'Corriger les erreurs d\'abord' : `Confirmer l'import (${Object.values(counts ?? {}).reduce((a: number, b: number) => a + b, 0)} lignes)`}
            </button>
          </div>
        </div>
      )}

      {/* Étape 3 : Résultat */}
      {step === 'done' && results && (
        <div className="space-y-4">
          <div className="rounded p-5 flex items-center gap-3"
            style={{ backgroundColor: '#E3F1E8' }}>
            <CheckCircle2 size={20} strokeWidth={1.5} style={{ color: '#2E7D4F' }} aria-hidden />
            <p className="text-base font-semibold font-heading" style={{ color: '#2E7D4F' }}>Import réalisé avec succès</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {SECTIONS.map(s => (
              <KpiTile key={s.key} label={s.label} value={results[s.key] ?? 0} icon={s.icon} hint={`créé${results[s.key] > 1 ? 's' : ''}`} />
            ))}
          </div>

          {results.skipped?.length > 0 && (
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] font-heading mb-2 text-neutral-500">
                Ignorés (déjà existants)
              </p>
              {results.skipped.map((s: string, i: number) => (
                <p key={i} className="text-xs" style={{ color: '#6B6B6B' }}>• {s}</p>
              ))}
            </div>
          )}

          <button onClick={reset} className="btn-secondary w-full">
            Faire un autre import
          </button>
        </div>
      )}
    </div>
  )
}
