import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { depotGarantieAPI } from '../services/api'
import { fmtMontant, Spinner } from './ui'
import { X, AlertTriangle, LogOut } from 'lucide-react'

interface Props {
  bailId: number
  onClose: () => void
  onSuccess: () => void
}

const fmt = (n: any) => fmtMontant(parseFloat(n || 0))

export default function SortieLocataireModal({ bailId, onClose, onSuccess }: Props) {
  const [dateSortie, setDateSortie] = useState(new Date().toISOString().split('T')[0])
  const [etatDesLieux, setEtatDesLieux] = useState('bon_etat')
  const [retenues, setRetenues] = useState('0')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  const { data: calcul, isLoading } = useQuery({
    queryKey: ['calcul-sortie', bailId],
    queryFn: () => depotGarantieAPI.getCalculSortie(bailId).then(r => r.data),
  })

  const retenuesNum = parseFloat(retenues || '0') || 0
  const soldeImpaye = calcul?.solde_impaye || 0
  const depotRecu = calcul?.depot_garantie_recu || 0
  const montantRestitue = Math.max(0, depotRecu - retenuesNum - soldeImpaye)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await depotGarantieAPI.enregistrerSortie(bailId, {
        date_sortie: dateSortie,
        etat_des_lieux: etatDesLieux,
        retenues: retenuesNum,
        notes: notes || undefined,
      })
      toast.success('Sortie enregistrée, bail terminé')
      onSuccess()
      onClose()
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur lors de la sortie')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b" style={{ borderColor: '#E5E5E5' }}>
          <div>
            <h2 className="section-title flex items-center gap-2">
              <LogOut size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden /> Sortie de locataire
            </h2>
            {calcul && (
              <p className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                {calcul.locataire_nom} · {calcul.immeuble_name} / {calcul.lot_code}
              </p>
            )}
          </div>
          <button onClick={onClose} className="btn-ghost" aria-label="Fermer"><X size={18} strokeWidth={1.5} /></button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Spinner size={28} />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-5">

            {/* Calcul automatique */}
            <div className="rounded border p-4 space-y-2.5" style={{ borderColor: '#E5E5E5' }}>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] font-heading mb-3" style={{ color: '#6B6B6B' }}>
                Récapitulatif financier
              </p>

              <div className="flex items-center justify-between text-sm">
                <span style={{ color: '#6B6B6B' }}>Dépôt de garantie reçu</span>
                <span className="font-semibold tabular-nums whitespace-nowrap" style={{ color: '#111111' }}>{fmt(depotRecu)}</span>
              </div>

              {soldeImpaye > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span style={{ color: '#6B6B6B' }}>Loyers impayés</span>
                  <span className="font-semibold tabular-nums whitespace-nowrap" style={{ color: '#B3261E' }}>− {fmt(soldeImpaye)}</span>
                </div>
              )}

              {retenuesNum > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span style={{ color: '#6B6B6B' }}>Retenues (dégradations)</span>
                  <span className="font-semibold tabular-nums whitespace-nowrap" style={{ color: '#B3261E' }}>− {fmt(retenuesNum)}</span>
                </div>
              )}

              <div className="border-t pt-2.5" style={{ borderColor: '#E5E5E5' }}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold font-heading" style={{ color: '#111111' }}>Montant à restituer</span>
                  <span className="text-lg font-semibold font-heading tabular-nums whitespace-nowrap"
                    style={{ color: '#111111' }}>
                    {fmt(montantRestitue)}
                  </span>
                </div>
                {montantRestitue === 0 && depotRecu > 0 && (
                  <p className="text-xs mt-1" style={{ color: '#6B6B6B' }}>
                    Le dépôt de garantie est intégralement retenu
                  </p>
                )}
              </div>
            </div>

            {/* Formulaire */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                  Date de sortie *
                </label>
                <input type="date" lang="fr" value={dateSortie}
                  onChange={e => setDateSortie(e.target.value)} required
                  className="input-field" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                  État des lieux
                </label>
                <select value={etatDesLieux} onChange={e => setEtatDesLieux(e.target.value)}
                  className="input-field">
                  <option value="bon_etat">Bon état</option>
                  <option value="degradations">Dégradations</option>
                  <option value="non_realise">Non réalisé</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                Retenues pour dégradations (€)
              </label>
              <input type="number" min="0" step="0.01" value={retenues}
                onChange={e => setRetenues(e.target.value)}
                placeholder="0,00"
                className="input-field" />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: '#2B2B2B' }}>
                Notes (optionnel)
              </label>
              <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
                placeholder="Observations sur l'état du logement, motif de retenue..."
                className="input-field resize-none" />
            </div>

            {/* Avertissement */}
            <div className="rounded p-3" style={{ backgroundColor: '#FBEBD6' }}>
              <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: '#B26A00' }}><AlertTriangle size={14} strokeWidth={1.5} aria-hidden /> Action irréversible</p>
              <p className="text-xs mt-0.5" style={{ color: '#B26A00' }}>
                Cette action terminera le bail définitivement et enregistrera le mouvement de dépôt de garantie.
              </p>
            </div>

            <div className="flex gap-3">
              <button type="button" onClick={onClose} className="btn-secondary flex-1">
                Annuler
              </button>
              <button type="submit" disabled={saving}
                className="btn-primary flex-1">
                {saving ? 'Enregistrement…' : 'Confirmer la sortie'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
