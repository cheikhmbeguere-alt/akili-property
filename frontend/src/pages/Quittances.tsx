import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { quittancesAPI } from '../services/api'
import Protect from '../components/Protect'
import toast from 'react-hot-toast'
import Pagination, { usePagination } from '../components/Pagination'
import { Zap, Download, Check } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, fmtMontant, fmtPourcent } from '../components/ui'

const PAGE_SIZE = 25

// ─── Helpers ──────────────────────────────────────────────────────────────────
const MOIS_FR = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
                 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']

const TYPE_DOC_LABELS: Record<string, string> = {
  facture:     'Facture',
  appel_loyer: 'Appel loyer',
  quittance:   'Quittance',
}

const STATUS_CONFIG: Record<string, { label: string; cls: string }> = {
  emis:   { label: 'Émis',    cls: 'badge-vacant' },
  paye:   { label: 'Payé',    cls: 'badge-actif' },
  annule: { label: 'Annulé',  cls: 'badge-erreur' },
}

function fmt(n: any) {
  return fmtMontant(parseFloat(n || 0))
}

// Le type de document n'est pas un statut : badge neutre.
function TypeBadge({ type }: { type: string }) {
  return <span className="badge-termine">{TYPE_DOC_LABELS[type] || type}</span>
}

function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] || { label: status, cls: 'badge-termine' }
  return <span className={cfg.cls}>{cfg.label}</span>
}

// ─── Modal génération ─────────────────────────────────────────────────────────
function GenerateModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const now = new Date()
  const [mois, setMois]           = useState(now.getMonth() + 1)
  const [annee, setAnnee]         = useState(now.getFullYear())
  const [touteAnnee, setTouteAnnee] = useState(false)
  const [loading, setLoading]     = useState(false)

  const handleGenerate = async () => {
    setLoading(true)
    try {
      const payload = touteAnnee
        ? { annee, toute_annee: true }
        : { mois, annee }
      const res = await quittancesAPI.generate(payload)
      const { created_count, skipped_count } = res.data
      toast.success(`${created_count} document(s) généré(s) — ${skipped_count} ignoré(s)`)
      onSuccess()
      onClose()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur lors de la génération')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }} onClick={onClose}>
      <div className="bg-white rounded border border-neutral-200 shadow-xl w-full max-w-sm p-6"
        onClick={e => e.stopPropagation()}>
        <h2 className="text-base font-bold mb-1" style={{ color: '#111111' }}>
          Générer les documents
        </h2>
        <p className="text-sm mb-5" style={{ color: '#6B6B6B' }}>
          Génère quittances, appels de loyer et factures pour tous les baux actifs de la période.
        </p>

        {/* Toggle mois / toute l'année */}
        <div className="flex rounded-sm overflow-hidden border border-neutral-300 mb-5">
          <button
            onClick={() => setTouteAnnee(false)}
            className="flex-1 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: !touteAnnee ? '#111111' : 'white',
              color: !touteAnnee ? 'white' : '#6B6B6B',
            }}>
            Par mois
          </button>
          <button
            onClick={() => setTouteAnnee(true)}
            className="flex-1 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: touteAnnee ? '#111111' : 'white',
              color: touteAnnee ? 'white' : '#6B6B6B',
            }}>
            Toute l'année
          </button>
        </div>

        <div className={`grid gap-4 mb-6 ${touteAnnee ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {!touteAnnee && (
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Mois</label>
              <select value={mois} onChange={e => setMois(parseInt(e.target.value))}
                className="input-field">
                {MOIS_FR.slice(1).map((m, i) => (
                  <option key={i + 1} value={i + 1}>{m}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année</label>
            <input type="number" value={annee} onChange={e => setAnnee(parseInt(e.target.value))}
              min={2020} max={2035}
              className="input-field" />
          </div>
        </div>

        <div className="rounded-sm p-3 mb-5 text-xs bg-akili-ivory border-l-[3px] border-akili-gold text-neutral-700">
          <strong>Type de document généré automatiquement :</strong><br />
          Bail habitation → Quittance · Commercial/Pro sans TVA → Appel de loyer · Avec TVA → Facture
        </div>

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="btn-secondary">
            Annuler
          </button>
          <button onClick={handleGenerate} disabled={loading}
            className="btn-primary">
            {loading ? 'Génération…' : touteAnnee ? `Générer ${annee} (12 mois)` : `Générer ${MOIS_FR[mois]} ${annee}`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Page principale ──────────────────────────────────────────────────────────
export default function Quittances() {
  const qc = useQueryClient()
  const now = new Date()

  const [filterMois,   setFilterMois]   = useState(now.getMonth() + 1)
  const [filterAnnee,  setFilterAnnee]  = useState(now.getFullYear())
  const [filterStatus, setFilterStatus] = useState('')
  const [filterType,   setFilterType]   = useState('')
  const [showGenModal, setShowGenModal] = useState(false)

  const { data: quittancesAll = [], isLoading } = useQuery({
    queryKey: ['quittances', filterMois, filterAnnee, filterStatus, filterType],
    queryFn: async () => {
      const params: any = { mois: filterMois, annee: filterAnnee }
      if (filterStatus) params.status = filterStatus
      if (filterType)   params.type_document = filterType
      const res = await quittancesAPI.getAll(params)
      return res.data
    },
  })

  const markPaidMutation = useMutation({
    mutationFn: (id: number) => quittancesAPI.markPaid(id),
    onSuccess: () => {
      toast.success('Marqué comme payé')
      qc.invalidateQueries({ queryKey: ['quittances'] })
    },
    onError: () => toast.error('Erreur'),
  })

  const cancelMutation = useMutation({
    mutationFn: (id: number) => quittancesAPI.cancel(id),
    onSuccess: () => {
      toast.success('Document annulé')
      qc.invalidateQueries({ queryKey: ['quittances'] })
    },
    onError: () => toast.error('Erreur'),
  })

  const downloadPDF = async (id: number, code: string) => {
    try {
      const res = await quittancesAPI.getPDF(id)
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url; a.download = `${code}.pdf`; a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Erreur lors du téléchargement PDF')
    }
  }

  // ── KPIs ── (les annulés sont exclus des montants)
  const quittances = quittancesAll
  const actifs   = quittancesAll.filter((q: any) => q.status !== 'annule')
  const annules  = quittancesAll.filter((q: any) => q.status === 'annule').length
  const { paged: quittancesPaged, page: qPage, setPage: setQPage, total: qTotal, pageSize: qPageSize } = usePagination(quittancesAll, PAGE_SIZE)
  const total    = actifs.length
  const emis     = actifs.filter((q: any) => q.status === 'emis').length
  const payes    = actifs.filter((q: any) => q.status === 'paye').length
  const montantTotal = actifs.reduce((s: number, q: any) => s + parseFloat(q.total_ttc || 0), 0)
  const montantEncaisse = actifs
    .filter((q: any) => q.status === 'paye')
    .reduce((s: number, q: any) => s + parseFloat(q.total_ttc || 0), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quittances & Factures"
        subtitle="Génération et suivi des documents locatifs"
        actions={
          <Protect minRole="editor">
            <button onClick={() => setShowGenModal(true)}
              className="btn-primary whitespace-nowrap">
              <Zap size={16} strokeWidth={1.5} aria-hidden /> Générer la période
            </button>
          </Protect>
        }
      />

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiTile label="Documents actifs" value={total}
          hint={annules ? `${annules} annulé${annules > 1 ? 's' : ''} exclu${annules > 1 ? 's' : ''}` : `${MOIS_FR[filterMois]} ${filterAnnee}`} />
        <KpiTile label="En attente" value={emis} hint="à encaisser" />
        <KpiTile label="Payés" value={payes} hint={`${fmtPourcent(total ? Math.round(payes / total * 100) : 0, 0)} du total`} />
        <KpiTile label="Montant TTC" value={fmt(montantTotal)} hint={`${fmt(montantEncaisse)} encaissé`} />
      </div>

      {/* ── Filtres ── */}
      <div className="card p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Mois</label>
          <select value={filterMois} onChange={e => setFilterMois(parseInt(e.target.value))}
            className="input-field !w-auto !py-1.5">
            {MOIS_FR.slice(1).map((m, i) => (
              <option key={i + 1} value={i + 1}>{m}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Année</label>
          <input type="number" value={filterAnnee}
            onChange={e => setFilterAnnee(parseInt(e.target.value))}
            min={2020} max={2035}
            className="input-field !w-24 !py-1.5" />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Statut</label>
          <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
            className="input-field !w-auto !py-1.5">
            <option value="">Tous</option>
            <option value="emis">Émis</option>
            <option value="paye">Payé</option>
            <option value="annule">Annulé</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: '#2B2B2B' }}>Type</label>
          <select value={filterType} onChange={e => setFilterType(e.target.value)}
            className="input-field !w-auto !py-1.5">
            <option value="">Tous</option>
            <option value="facture">Factures</option>
            <option value="appel_loyer">Appels de loyer</option>
            <option value="quittance">Quittances</option>
          </select>
        </div>
      </div>

      {/* ── Liste ── */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <div className="text-sm" style={{ color: '#6B6B6B' }}>Chargement…</div>
          </div>
        ) : quittances.length === 0 ? (
          <div className="flex flex-col items-center pb-8">
            <EmptyState title={`Aucun document pour ${MOIS_FR[filterMois]} ${filterAnnee}`} />
            <Protect minRole="editor">
              <button onClick={() => setShowGenModal(true)} className="btn-secondary text-sm">
                <Zap size={16} strokeWidth={1.5} aria-hidden /> Générer maintenant
              </button>
            </Protect>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['N° Document', 'Locataire / Lot', 'Type', 'Montant TTC', 'Échéance', 'Statut', 'Actions'].map(h => (
                    <th key={h} className={h === 'Montant TTC' ? '!text-right' : ''}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {quittancesPaged.map((q: any) => {
                  const locName = q.locataire_type === 'entreprise'
                    ? q.company_name
                    : `${q.first_name} ${q.last_name}`
                  const isProrata = q.is_prorata

                  return (
                    <tr key={q.id} className="table-row-hover">
                      <td className="px-4 py-3">
                        <div className="text-sm font-semibold" style={{ color: '#111111' }}>{q.code}</div>
                        <div className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                          Émis le {new Date(q.emission_date).toLocaleDateString('fr-FR')}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium" style={{ color: '#111111' }}>{locName}</div>
                        <div className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                          {q.immeuble_code} · Lot {q.lot_code}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <TypeBadge type={q.type_document} />
                        {isProrata && (
                          <div className="text-xs mt-1 text-neutral-500">
                            Prorata {q.prorata_jours}j/{q.prorata_total}j
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 num">
                        <div className="text-sm font-semibold" style={{ color: '#111111' }}>
                          {fmt(q.total_ttc)}
                        </div>
                        {parseFloat(q.tva_loyer) + parseFloat(q.tva_charges || 0) > 0 && (
                          <div className="text-xs mt-0.5" style={{ color: '#6B6B6B' }}>
                            dont TVA {fmt(parseFloat(q.tva_loyer) + parseFloat(q.tva_charges || 0))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-sm" style={{ color: '#2B2B2B' }}>
                          {new Date(q.due_date).toLocaleDateString('fr-FR')}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={q.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {/* PDF */}
                          <button
                            onClick={() => downloadPDF(q.id, q.code)}
                            title="Télécharger PDF"
                            className="btn-ghost text-xs">
                            <Download size={14} strokeWidth={1.5} aria-hidden /> PDF
                          </button>

                          {/* Marquer payé */}
                          <Protect minRole="editor">
                            {q.status === 'emis' && (
                              <button
                                onClick={() => {
                                  if (confirm('Marquer ce document comme payé ?'))
                                    markPaidMutation.mutate(q.id)
                                }}
                                className="btn-ghost text-xs">
                                <Check size={14} strokeWidth={1.5} aria-hidden /> Payé
                              </button>
                            )}
                          </Protect>

                          {/* Annuler / Avoir */}
                          <Protect minRole="editor">
                            {q.status !== 'annule' && (
                              <button
                                onClick={() => {
                                  if (confirm('Annuler ce document et émettre un avoir ? Un avoir sera généré pour contrebalancer cette facture.'))
                                    cancelMutation.mutate(q.id)
                                }}
                                title="Annuler / Émettre un avoir"
                                className="btn-danger text-xs px-2 py-1">
                                Annuler
                              </button>
                            )}
                          </Protect>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="px-4">
              <Pagination total={qTotal} page={qPage} pageSize={qPageSize} onPage={setQPage} />
            </div>
          </div>
        )}
      </div>

      {/* ── Modal génération ── */}
      {showGenModal && (
        <GenerateModal
          onClose={() => setShowGenModal(false)}
          onSuccess={() => qc.invalidateQueries({ queryKey: ['quittances'] })}
        />
      )}
    </div>
  )
}
