import { useState, useEffect } from 'react'
import { encaissementsAPI } from '../services/api'
import toast from 'react-hot-toast'
import Protect from './Protect'
import Pagination, { usePagination } from './Pagination'
import { Link2, Wallet } from 'lucide-react'
import { EmptyState, Spinner, fmtMontant, fmtDate } from './ui'

const PAGE_SIZE = 25

interface Props {
  list: any[]
  onEdit: (item: any) => void
  onRefresh: () => void
}

const METHODE_LABELS: Record<string, string> = {
  virement: 'Virement',
  cheque: 'Chèque',
  prelevement: 'Prélèvement',
  especes: 'Espèces',
  carte: 'Carte',
}

const MOIS_FR = ['','Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc']
const TYPE_LABELS: Record<string, string> = {
  quittance: 'Quittance', appel_loyer: 'Appel loyer', facture: 'Facture'
}

function fmtEur(n: any) {
  return fmtMontant(parseFloat(n || 0))
}

function SourceBadge({ source }: { source: string }) {
  if (source === 'pennylane' || source === 'import_csv') {
    return (
      <span className="badge-info">Import</span>
    )
  }
  return (
    <span className="badge-termine">Manuel</span>
  )
}

// ─── Modal Lettrage ───────────────────────────────────────────────────────────
function LettrageModal({ encaissement, onClose, onSuccess }: {
  encaissement: any
  onClose: () => void
  onSuccess: () => void
}) {
  const [quittances, setQuittances] = useState<any[]>([])
  const [lettrages, setLettrages]   = useState<any[]>([])
  const [selected, setSelected]     = useState<number[]>([])
  const [loading, setLoading]       = useState(true)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    Promise.all([
      encaissementsAPI.getQuittancesDisponibles(encaissement.id),
      encaissementsAPI.getLettrage(encaissement.id),
    ]).then(([q, l]) => {
      setQuittances(q.data || [])
      setLettrages(l.data || [])
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [encaissement.id])

  const toggle = (id: number) =>
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])

  const handleLettrer = async () => {
    if (!selected.length) return
    setSubmitting(true)
    try {
      const res = await encaissementsAPI.lettrer(encaissement.id, selected)
      toast.success(`${res.data.nb_lettres} quittance(s) lettrée(s) et marquée(s) payées`)
      onSuccess()
      onClose()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteLettrage = async (lettrageId: number) => {
    try {
      await encaissementsAPI.deleteLettrage(encaissement.id, lettrageId)
      toast.success('Lettrage annulé — quittance remise en émis')
      setLettrages(prev => prev.filter(l => l.id !== lettrageId))
      onSuccess()
    } catch {
      toast.error('Erreur')
    }
  }

  const encNom = encaissement.locataire_type === 'entreprise'
    ? encaissement.locataire_company
    : [encaissement.locataire_first_name, encaissement.locataire_last_name].filter(Boolean).join(' ')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }} onClick={onClose}>
      <div className="bg-white rounded shadow-xl w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="mb-5">
          <h2 className="text-base font-bold" style={{ color: '#111111' }}>Lettrage</h2>
          <p className="text-sm mt-0.5" style={{ color: '#6B6B6B' }}>
            {encNom} · <span className="font-semibold tabular-nums" style={{ color: '#111111' }}>
              {fmtEur(encaissement.amount)}
            </span>
            {' '}du {fmtDate(encaissement.payment_date)}
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : (
          <>
            {/* Lettrages existants */}
            {lettrages.length > 0 && (
              <div className="mb-5">
                <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: '#6B6B6B' }}>
                  Déjà lettrés
                </p>
                <div className="space-y-2">
                  {lettrages.map(l => {
                    const d = new Date(l.period_start)
                    return (
                      <div key={l.id} className="flex items-center justify-between rounded-sm px-3 py-2"
                        style={{ backgroundColor: '#E3F1E8' }}>
                        <div>
                          <span className="text-sm font-medium" style={{ color: '#2E7D4F' }}>
                            {l.quittance_code}
                          </span>
                          <span className="text-xs ml-2" style={{ color: '#6B6B6B' }}>
                            {MOIS_FR[d.getMonth() + 1]} {d.getFullYear()}
                          </span>
                        </div>
                        <Protect minRole="editor">
                          <button onClick={() => handleDeleteLettrage(l.id)}
                            className="text-xs font-medium" style={{ color: '#B3261E' }}>
                            Délettrer
                          </button>
                        </Protect>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Quittances disponibles */}
            {quittances.length === 0 ? (
              <div className="text-center py-6">
                <p className="text-sm" style={{ color: '#6B6B6B' }}>
                  {lettrages.length > 0
                    ? 'Toutes les quittances émises sont déjà lettrées.'
                    : 'Aucune quittance émise à lettrer pour ce bail.'}
                </p>
                <button onClick={onClose} className="btn-secondary mt-4">
                  Fermer
                </button>
              </div>
            ) : (
              <>
                <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: '#6B6B6B' }}>
                  Quittances à lettrer
                </p>
                <div className="space-y-2 mb-5">
                  {quittances.map(q => {
                    const d = new Date(q.period_start)
                    const checked = selected.includes(q.id)
                    return (
                      <label key={q.id}
                        className="flex items-center justify-between rounded-sm px-3 py-2.5 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: checked ? '#FBF8EC' : '#FFFFFF',
                          border: `1px solid ${checked ? '#AF9500' : '#E5E5E5'}`,
                        }}>
                        <div className="flex items-center gap-3">
                          <input type="checkbox" checked={checked} onChange={() => toggle(q.id)}
                            style={{ accentColor: '#AF9500' }} />
                          <div>
                            <span className="text-sm font-medium" style={{ color: '#111111' }}>
                              {TYPE_LABELS[q.type_document] || q.type_document}
                            </span>
                            <span className="text-xs ml-2" style={{ color: '#6B6B6B' }}>
                              {MOIS_FR[d.getMonth() + 1]} {d.getFullYear()}
                            </span>
                          </div>
                        </div>
                        <span className="text-sm font-semibold tabular-nums" style={{ color: '#111111' }}>
                          {fmtEur(q.total_ttc)}
                        </span>
                      </label>
                    )
                  })}
                </div>
                <div className="flex justify-end gap-3">
                  <button onClick={onClose} className="btn-secondary">
                    Annuler
                  </button>
                  <Protect minRole="editor">
                    <button onClick={handleLettrer} disabled={!selected.length || submitting}
                      className="btn-primary">
                      {submitting ? '…' : `Lettrer (${selected.length})`}
                    </button>
                  </Protect>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ─── Composant principal ──────────────────────────────────────────────────────
export default function EncaissementList({ list, onEdit, onRefresh }: Props) {
  const [deletingId, setDeletingId]   = useState<number | null>(null)
  const [lettrageEnc, setLettrageEnc] = useState<any | null>(null)
  const { paged, page, setPage, total, pageSize } = usePagination(list, PAGE_SIZE)

  const handleDelete = async (id: number) => {
    if (!confirm('Supprimer cet encaissement ?')) return
    setDeletingId(id)
    try {
      await encaissementsAPI.delete(id)
      toast.success('Encaissement supprimé')
      onRefresh()
    } catch {
      toast.error('Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  if (!list.length) {
    return (
      <EmptyState icon={Wallet} title="Aucun encaissement enregistré" hint="Ajoutez un paiement manuellement ou importez via Pennylane" />
    )
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="table-akili">
          <thead>
            <tr>
              {['Date', 'Locataire', 'Bail / Lot', 'Montant', 'Méthode', 'Source', 'Lettrage', 'Actions'].map(h => (
                <th key={h} style={h === 'Montant' ? { textAlign: 'right' } : undefined}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.map((e) => {
              const nom = e.locataire_type === 'entreprise'
                ? e.locataire_company || '—'
                : [e.locataire_first_name, e.locataire_last_name].filter(Boolean).join(' ') || '—'
              const dateStr = e.payment_date
                ? fmtDate(e.payment_date)
                : '—'
              const lettragesCount = Array.isArray(e.lettrages) ? e.lettrages.length : 0
              const isLettre = lettragesCount > 0

              return (
                <tr key={e.id} className="table-row-hover">
                  <td className="px-4 py-3 font-medium tabular-nums whitespace-nowrap" style={{ color: '#111111' }}>{dateStr}</td>
                  <td className="px-4 py-3" style={{ color: '#2B2B2B' }}>{nom}</td>
                  <td className="px-4 py-3">
                    {e.bail_code
                      ? <span className="text-xs font-medium" style={{ color: '#756400' }}>{e.bail_code} · {e.lot_name || e.lot_code}</span>
                      : <span style={{ color: '#6B6B6B' }}>—</span>
                    }
                  </td>
                  <td className="num px-4 py-3 font-semibold" style={{ color: '#111111' }}>
                    {fmtMontant(parseFloat(e.amount))}
                  </td>
                  <td className="px-4 py-3" style={{ color: '#6B6B6B' }}>
                    {METHODE_LABELS[e.payment_method] || e.payment_method || '—'}
                  </td>
                  <td className="px-4 py-3"><SourceBadge source={e.source || 'manuel'} /></td>
                  {/* Colonne lettrage */}
                  <td className="px-4 py-3">
                    {e.bail_id ? (
                      <button onClick={() => setLettrageEnc(e)}
                        className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-sm font-medium transition-colors"
                        style={{
                          backgroundColor: isLettre ? '#E3F1E8' : '#FBEBD6',
                          color: isLettre ? '#2E7D4F' : '#B26A00',
                        }}>
                        {isLettre ? `${lettragesCount} lettrée(s)` : <><Link2 size={12} strokeWidth={1.5} aria-hidden /> Lettrer</>}
                      </button>
                    ) : (
                      <span className="text-xs" style={{ color: '#CFCFCF' }}>—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Protect minRole="editor">
                        <button onClick={() => onEdit(e)} className="text-sm font-medium transition-colors"
                          style={{ color: '#756400' }}>Modifier</button>
                      </Protect>
                      <Protect minRole="admin">
                        <button onClick={() => handleDelete(e.id)}
                          disabled={deletingId === e.id}
                          className="text-sm font-medium transition-colors disabled:opacity-40"
                          style={{ color: '#B3261E' }}>
                          {deletingId === e.id ? '…' : 'Supprimer'}
                        </button>
                      </Protect>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="px-4">
          <Pagination total={total} page={page} pageSize={pageSize} onPage={setPage} />
        </div>
      </div>

      {/* Modal lettrage */}
      {lettrageEnc && (
        <LettrageModal
          encaissement={lettrageEnc}
          onClose={() => setLettrageEnc(null)}
          onSuccess={onRefresh}
        />
      )}
    </>
  )
}
