import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { impayesAPI, notificationsAPI } from '../services/api'
import Protect from '../components/Protect'
import QuittancesEnAttente from '../components/QuittancesEnAttente'
import { ChevronDown, ChevronRight, Mail } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, StatusBadge, fmtMontant, fmtNombre, fmtPourcent } from '../components/ui'

type Filter = 'tous' | 'j7' | 'j14' | 'j15plus'
type RelanceType = 'relance1' | 'relance2' | 'mise_en_demeure'

const RELANCE_LABELS: Record<RelanceType, string> = {
  relance1:        '1ère relance (amiable)',
  relance2:        '2ème relance',
  mise_en_demeure: 'Mise en demeure',
}

function RetardBadge({ jours }: { jours: number }) {
  if (jours <= 0) return <StatusBadge statut="succes">À jour</StatusBadge>
  if (jours <= 7)  return <StatusBadge statut="attention">J+{jours}</StatusBadge>
  return <StatusBadge statut="erreur">J+{jours}</StatusBadge>
}

interface RelanceModalProps {
  bail: any
  onClose: () => void
  onSuccess: () => void
}

function RelanceModal({ bail, onClose, onSuccess }: RelanceModalProps) {
  const [type, setType]           = useState<RelanceType>('relance1')
  const [notes, setNotes]         = useState('')
  const [loading, setLoading]     = useState(false)
  const [sendEmail, setSendEmail] = useState(false)

  const typeMap: Record<RelanceType, string> = {
    relance1:        'premier_rappel',
    relance2:        'deuxieme_rappel',
    mise_en_demeure: 'mise_en_demeure',
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await impayesAPI.createRelance(bail.bail_id, { type, montant_du: bail.solde, notes })
      if (sendEmail) {
        try {
          await notificationsAPI.envoyerRelance(bail.bail_id, typeMap[type])
          toast.success('Relance enregistrée et email envoyé')
        } catch (emailErr: any) {
          toast.success('Relance enregistrée')
          toast.error('Email non envoyé : ' + (emailErr.response?.data?.error || 'erreur SMTP'))
        }
      } else {
        toast.success('Relance enregistrée')
      }
      onSuccess()
      onClose()
    } catch {
      toast.error('Erreur lors de l\'enregistrement')
    } finally {
      setLoading(false)
    }
  }

  const inputCls = 'input-field'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}>
      <div className="bg-white rounded shadow-xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
        <h2 className="text-base font-bold mb-1" style={{ color: '#111111' }}>Enregistrer une relance</h2>
        <p className="text-xs mb-5" style={{ color: '#6B6B6B' }}>
          {bail.locataire_nom} · {bail.lot_code} · Solde:{' '}
          <strong style={{ color: '#B3261E' }}>
            {fmtMontant(parseFloat(bail.solde))}
          </strong>
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>
              Type de relance
            </label>
            <select
              value={type}
              onChange={e => setType(e.target.value as RelanceType)}
              className={inputCls}
            >
              {(Object.entries(RELANCE_LABELS) as [RelanceType, string][]).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Notes</label>
            <textarea
              rows={3}
              placeholder="Contact, canal utilisé, réponse du locataire..."
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className={inputCls}
              style={{ resize: 'vertical' }}
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sendEmail}
              onChange={e => setSendEmail(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="inline-flex items-center gap-1.5 text-sm" style={{ color: '#2B2B2B' }}>
              <Mail size={16} strokeWidth={1.5} className="text-neutral-700" aria-hidden /> Envoyer par email au locataire
            </span>
          </label>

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

export default function Impayes() {
  const [filter, setFilter]           = useState<Filter>('tous')
  const [relanceBail, setRelanceBail] = useState<any>(null)
  const [expanded, setExpanded]       = useState<Set<number>>(new Set())
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['impayes-report'],
    queryFn: async () => {
      const res = await impayesAPI.getReport()
      return res.data
    },
    refetchInterval: 60_000,
  })

  const baux: any[] = data?.baux || []
  const kpis = data?.kpis || { total_impayes: 0, nb_en_retard: 0, total_baux: 0 }

  const filtered = baux.filter(b => {
    const solde = parseFloat(b.solde) || 0
    const jours = parseInt(b.jours_retard) || 0
    if (filter === 'tous')    return true
    if (filter === 'j7')      return solde > 0 && jours >= 1  && jours <= 7
    if (filter === 'j14')     return solde > 0 && jours >= 8  && jours <= 14
    if (filter === 'j15plus') return solde > 0 && jours >= 15
    return true
  })

  const toggleExpanded = (bailId: number) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(bailId)) next.delete(bailId)
      else next.add(bailId)
      return next
    })
  }

  const filters: { id: Filter; label: string }[] = [
    { id: 'tous',    label: 'Tous' },
    { id: 'j7',      label: 'J+1 à J+7' },
    { id: 'j14',     label: 'J+8 à J+14' },
    { id: 'j15plus', label: '+15 jours' },
  ]

  const formatEur = (val: any) => fmtMontant(parseFloat(val || 0))

  return (
    <div>
      <PageHeader title="Impayés" subtitle="Soldes en attente, mis à jour en temps réel" />

      {/* Indicateurs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <KpiTile label="Total impayés" value={isLoading ? '…' : formatEur(kpis.total_impayes)} />
        <KpiTile label="Locataires en retard"
          value={isLoading ? '…' : <>{fmtNombre(kpis.nb_en_retard)}<span className="text-sm font-normal ml-1 text-neutral-500">/ {fmtNombre(kpis.total_baux)}</span></>} />
        <KpiTile label="Taux de recouvrement"
          value={isLoading || kpis.total_baux === 0 ? '—' : fmtPourcent((1 - kpis.nb_en_retard / kpis.total_baux) * 100, 0)} />
      </div>

      {/* Filters */}
      <div className="flex gap-2 mb-4 flex-wrap">
        {filters.map(f => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`px-3 py-1.5 rounded-sm text-xs font-medium border transition-colors ${
              filter === f.id ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-400'}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState title="Aucun impayé" hint="Tous les loyers sont à jour pour ce filtre" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  <th className="w-8" />
                  {['Locataire', 'Lot', 'Loyer mensuel', 'Total dû', 'Payé', 'Solde', 'Retard', 'Dernière relance', 'Actions'].map(h => (
                    <th key={h} className={['Loyer mensuel', 'Total dû', 'Payé', 'Solde'].includes(h) ? 'num' : ''}
                      style={['Loyer mensuel', 'Total dû', 'Payé', 'Solde'].includes(h) ? { textAlign: 'right' } : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((b: any) => {
                  const solde     = parseFloat(b.solde) || 0
                  const jours     = parseInt(b.jours_retard) || 0
                  const isOpen    = expanded.has(b.bail_id)

                  return (
                    <>
                      <tr key={b.bail_id} className="table-row-hover" style={{ backgroundColor: isOpen ? '#F8F5EC' : undefined }}>
                        {/* Bouton expand */}
                        <td className="px-3 py-3">
                          {solde > 0 && (
                            <button
                              onClick={() => toggleExpanded(b.bail_id)}
                              className={`flex items-center justify-center w-6 h-6 rounded-sm border transition-colors ${
                                isOpen ? 'border-akili-gold text-black bg-white' : 'border-neutral-200 text-neutral-700 bg-white'}`}
                              title={isOpen ? 'Masquer les factures' : 'Voir les factures en attente'}
                            >
                              {isOpen ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium" style={{ color: '#111111' }}>
                          {b.locataire_nom || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs font-medium" style={{ color: '#756400' }}>
                            {b.lot_code}
                          </span>
                          {b.lot_name && (
                            <span className="text-xs ml-1" style={{ color: '#6B6B6B' }}>· {b.lot_name}</span>
                          )}
                        </td>
                        <td className="num px-4 py-3" style={{ color: '#6B6B6B' }}>
                          {formatEur(b.loyer_mensuel)}
                        </td>
                        <td className="num px-4 py-3 font-medium" style={{ color: '#111111' }}>
                          {formatEur(b.total_du)}
                        </td>
                        <td className="num px-4 py-3" style={{ color: '#111111' }}>
                          {formatEur(b.total_paye)}
                        </td>
                        <td className="num px-4 py-3 font-semibold"
                          style={{ color: solde > 0 ? '#B3261E' : '#2E7D4F' }}>
                          {solde > 0 ? `- ${formatEur(solde)}` : 'À jour'}
                        </td>
                        <td className="px-4 py-3">
                          <RetardBadge jours={jours} />
                        </td>
                        <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                          {b.derniere_relance
                            ? RELANCE_LABELS[b.derniere_relance as RelanceType] || b.derniere_relance
                            : <span>—</span>
                          }
                        </td>
                        <td className="px-4 py-3">
                          {solde > 0 && (
                            <Protect minRole="editor">
                              <button
                                onClick={() => setRelanceBail(b)}
                                className="btn-secondary !px-3 !py-1 text-xs"
                              >
                                Relancer
                              </button>
                            </Protect>
                          )}
                        </td>
                      </tr>

                      {/* Ligne dépliable : factures en attente */}
                      {isOpen && <QuittancesEnAttente bailId={b.bail_id} />}
                    </>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Relance modal */}
      {relanceBail && (
        <RelanceModal
          bail={relanceBail}
          onClose={() => setRelanceBail(null)}
          onSuccess={() => queryClient.invalidateQueries({ queryKey: ['impayes-report'] })}
        />
      )}
    </div>
  )
}
