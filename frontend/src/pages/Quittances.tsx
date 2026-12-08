import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { quittancesAPI } from '../services/api'
import Protect from '../components/Protect'
import toast from 'react-hot-toast'
import Pagination, { usePagination } from '../components/Pagination'
import { Zap, Download, Check, RefreshCw } from 'lucide-react'
import { useSci } from '../context/SciContext'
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
  brouillon: { label: 'Brouillon', cls: 'badge-termine' },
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

// ─── Préparation des factures dans Pennylane ─────────────────────────────────
// Aperçu d'abord (rien n'est écrit), puis envoi en brouillon dans le dossier
// Pennylane de la société : on y corrige et valide, Pennylane numérote.
type LignePrep = {
  bail_id: number; bail_code: string; locataire: string; lot: string; periode?: string
  etat: 'a_envoyer' | 'envoye' | 'ignore' | 'erreur'; raison?: string
  ht?: number; tva?: number; ttc?: number; echeance?: string; client_pennylane?: string
}

function PennylaneModal({ sciId, sciNom, onClose, onSuccess }: { sciId: number; sciNom: string; onClose: () => void; onSuccess: () => void }) {
  const now = new Date()
  const [mois, setMois]   = useState(now.getMonth() + 1)
  const [annee, setAnnee] = useState(now.getFullYear())
  const [lignes, setLignes] = useState<LignePrep[] | null>(null)
  const [envoye, setEnvoye] = useState(false)
  const [loading, setLoading] = useState(false)

  const appeler = async (envoyer: boolean) => {
    setLoading(true)
    try {
      const res = await quittancesAPI.preparerPennylane({ sci_id: sciId, mois, annee, envoyer })
      setLignes(res.data.lignes)
      setEnvoye(envoyer)
      if (envoyer) {
        const n = res.data.lignes.filter((l: LignePrep) => l.etat === 'envoye').length
        const e = res.data.lignes.filter((l: LignePrep) => l.etat === 'erreur').length
        if (n) toast.success(`${n} brouillon${n > 1 ? 's' : ''} créé${n > 1 ? 's' : ''} dans Pennylane`)
        if (e) toast.error(`${e} facture${e > 1 ? 's' : ''} non envoyée${e > 1 ? 's' : ''}`)
        onSuccess()
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  const aEnvoyer = (lignes ?? []).filter(l => l.etat === 'a_envoyer')
  const total = aEnvoyer.reduce((s, l) => s + (l.ttc || 0), 0)
  const ETATS: Record<LignePrep['etat'], { label: string; couleur: string }> = {
    a_envoyer: { label: 'À envoyer', couleur: '#111111' },
    envoye:    { label: 'Brouillon créé', couleur: '#2E7D32' },
    ignore:    { label: 'Ignoré', couleur: '#9E9E9E' },
    erreur:    { label: 'Erreur', couleur: '#B3261E' },
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }} onClick={onClose}>
      <div className="bg-white rounded border border-neutral-200 shadow-xl w-full max-w-4xl p-6 max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <h2 className="text-base font-bold mb-1 text-neutral-900">Préparer les factures de {sciNom}</h2>
        <p className="text-sm mb-5 text-neutral-500">
          Les factures partent en <strong>brouillon</strong> dans le dossier Pennylane de la société.
          Vous les corrigez et les validez dans Pennylane, qui les numérote ; « Synchroniser » rapporte ensuite numéros et montants ici.
        </p>

        <div className="flex flex-wrap items-end gap-3 mb-5">
          <div>
            <label className="block text-xs font-semibold mb-1 text-neutral-700">Mois</label>
            <select value={mois} onChange={e => { setMois(parseInt(e.target.value)); setLignes(null) }} className="input-field !w-auto">
              {MOIS_FR.slice(1).map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 text-neutral-700">Année</label>
            <input type="number" value={annee} min={2020} max={2035}
              onChange={e => { setAnnee(parseInt(e.target.value)); setLignes(null) }} className="input-field !w-24" />
          </div>
          <button onClick={() => appeler(false)} disabled={loading} className="btn-secondary">
            {loading && !envoye ? 'Calcul…' : 'Voir l’aperçu'}
          </button>
          <p className="text-xs text-neutral-500 basis-full">
            Baux trimestriels facturés en janvier, avril, juillet et octobre ; annuels en janvier. Terme à échoir.
          </p>
        </div>

        {lignes && (
          lignes.length === 0 ? <p className="text-sm text-neutral-500 mb-5">Aucun bail actif pour cette société.</p> : (
          <div className="overflow-x-auto mb-5 border border-neutral-200 rounded-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-neutral-50 text-[11px] uppercase text-neutral-500 border-b border-neutral-200" style={{ letterSpacing: '0.06em' }}>
                  <th className="text-left font-medium px-3 py-2">Locataire / lot</th>
                  <th className="text-left font-medium px-3 py-2">Période</th>
                  <th className="text-right font-medium px-3 py-2">HT</th>
                  <th className="text-right font-medium px-3 py-2">TTC</th>
                  <th className="text-left font-medium px-3 py-2">État</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map(l => (
                  <tr key={l.bail_id} className="border-b border-neutral-100">
                    <td className="px-3 py-2">
                      <div className="text-neutral-900">{l.locataire}</div>
                      <div className="text-xs text-neutral-500">{l.lot} · {l.bail_code}</div>
                    </td>
                    <td className="px-3 py-2 text-neutral-700">{l.periode ?? ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.ht != null ? fmt(l.ht) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">{l.ttc != null ? fmt(l.ttc) : ''}</td>
                    <td className="px-3 py-2">
                      <div className="text-xs font-medium" style={{ color: ETATS[l.etat].couleur }}>{ETATS[l.etat].label}</div>
                      {l.raison && <div className="text-xs text-neutral-500">{l.raison}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="btn-secondary">Fermer</button>
          {lignes && !envoye && aEnvoyer.length > 0 && (
            <button onClick={() => appeler(true)} disabled={loading} className="btn-primary">
              {loading ? 'Envoi…' : `Envoyer ${aEnvoyer.length} brouillon${aEnvoyer.length > 1 ? 's' : ''} dans Pennylane (${fmt(total)} TTC)`}
            </button>
          )}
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
  const { selectedSciId, sciList } = useSci()
  const sciChoisie = sciList.find((x: any) => x.id === selectedSciId)
  const [synchro, setSynchro] = useState(false)
  const ouvrirPreparation = () => {
    if (!selectedSciId) { toast.error('Choisissez d\u2019abord une société dans le menu de gauche.'); return }
    setShowGenModal(true)
  }
  const synchroniser = async () => {
    if (!selectedSciId) { toast.error('Choisissez d\u2019abord une société dans le menu de gauche.'); return }
    setSynchro(true)
    try {
      const { data } = await quittancesAPI.synchroniserPennylane(selectedSciId)
      toast.success(`Pennylane : ${data.valides} validée(s), ${data.payes} payée(s), ${data.brouillons} encore en brouillon, ${data.supprimes} supprimée(s)`)
      if (data.erreurs?.length) toast.error(data.erreurs[0])
      qc.invalidateQueries({ queryKey: ['quittances'] })
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur de synchronisation')
    } finally {
      setSynchro(false)
    }
  }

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
  // Les brouillons (à valider dans Pennylane) n'entrent pas dans les montants
  const actifs   = quittancesAll.filter((q: any) => q.status !== 'annule' && q.status !== 'brouillon')
  const brouillons = quittancesAll.filter((q: any) => q.status === 'brouillon').length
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
        subtitle="Factures préparées en brouillon dans Pennylane, validées et numérotées par chaque société"
        actions={
          <Protect minRole="editor">
            <div className="flex gap-2">
              <button onClick={synchroniser} disabled={synchro} className="btn-secondary whitespace-nowrap">
                <RefreshCw size={16} strokeWidth={1.5} aria-hidden /> {synchro ? 'Synchronisation…' : 'Synchroniser avec Pennylane'}
              </button>
              <button onClick={ouvrirPreparation} className="btn-primary whitespace-nowrap">
                <Zap size={16} strokeWidth={1.5} aria-hidden /> Préparer les factures
              </button>
            </div>
          </Protect>
        }
      />

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiTile label="Documents actifs" value={total}
          hint={brouillons ? `${brouillons} brouillon${brouillons > 1 ? 's' : ''} à valider dans Pennylane` : annules ? `${annules} annulé${annules > 1 ? 's' : ''} exclu${annules > 1 ? 's' : ''}` : `${MOIS_FR[filterMois]} ${filterAnnee}`} />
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
            <option value="brouillon">Brouillon</option>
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
              <button onClick={ouvrirPreparation} className="btn-secondary text-sm">
                <Zap size={16} strokeWidth={1.5} aria-hidden /> Préparer les factures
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
                          {q.status === 'brouillon'
                            ? 'Brouillon dans Pennylane, à valider'
                            : `Émis le ${new Date(q.emission_date).toLocaleDateString('fr-FR')}`}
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
                            {q.status !== 'annule' && q.status !== 'brouillon' && (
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
      {showGenModal && selectedSciId && (
        <PennylaneModal
          sciId={selectedSciId}
          sciNom={sciChoisie?.name ?? 'la société'}
          onClose={() => setShowGenModal(false)}
          onSuccess={() => qc.invalidateQueries({ queryKey: ['quittances'] })}
        />
      )}
    </div>
  )
}
