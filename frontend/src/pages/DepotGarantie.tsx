import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { depotGarantieAPI } from '../services/api'
import Protect from '../components/Protect'
import SortieLocataireModal from '../components/SortieLocataireModal'
import { LogOut, Lock } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, StatusBadge, fmtMontant, fmtNombre, type Statut } from '../components/ui'

const fmt = (n: any) => fmtMontant(parseFloat(n || 0))

const fmtDate = (d: string) =>
  d ? new Date(d).toLocaleDateString('fr-FR') : '–'

function StatutBadge({ statut }: { statut: string }) {
  const cfg: Record<string, { label: string; statut: Statut }> = {
    en_attente:         { label: 'En attente', statut: 'attention' },
    recu:               { label: 'Reçu',       statut: 'succes' },
    restitue_ou_retenu: { label: 'Clôturé',    statut: 'na' },
    non_applicable:     { label: 'Sans DG',    statut: 'na' },
  }
  const c = cfg[statut] || cfg.en_attente
  return <StatusBadge statut={c.statut}>{c.label}</StatusBadge>
}

export default function DepotGarantie() {
  const [sortieModal, setSortieModal] = useState<number | null>(null) // bail_id
  const [filter, setFilter] = useState<'tous' | 'actifs' | 'termines'>('actifs')
  const queryClient = useQueryClient()

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['depot-garantie'],
    queryFn: () => depotGarantieAPI.getAll().then(r => r.data),
    staleTime: 2 * 60_000,
  })

  const filtered = rows.filter((r: any) => {
    if (filter === 'actifs')   return r.bail_status === 'actif'
    if (filter === 'termines') return r.bail_status === 'terminé'
    return true
  })

  // KPIs
  const totalEncaisse = rows
    .filter((r: any) => r.depot_garantie_received_date && r.bail_status === 'actif')
    .reduce((s: number, r: any) => s + parseFloat(r.depot_garantie || 0), 0)

  const enAttente = rows.filter((r: any) =>
    r.dg_statut === 'en_attente' && r.bail_status === 'actif'
  ).length

  const aRestituer = rows.filter((r: any) =>
    r.dg_statut === 'recu' && r.bail_status === 'actif'
  ).length

  return (
    <div className="space-y-6">
      <PageHeader title="Dépôts de garantie" subtitle="Suivi des dépôts de garantie et sorties de locataires" />

      {/* Indicateurs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiTile label="DG encaissés (baux actifs)" value={fmt(totalEncaisse)} />
        <KpiTile label="Dossiers sans DG reçu" value={fmtNombre(enAttente)} />
        <KpiTile label="Baux actifs avec DG" value={fmtNombre(aRestituer)} />
      </div>

      {/* Filtres */}
      <div className="flex gap-2">
        {(['actifs', 'termines', 'tous'] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm border transition-colors ${
              filter === f ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-400'}`}>
            {{ actifs: 'Baux actifs', termines: 'Baux terminés', tous: 'Tous' }[f]}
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
          <EmptyState icon={Lock} title="Aucun dossier" />
        ) : (
          <>
            {/* Desktop */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="table-akili">
                <thead>
                  <tr>
                    {['Locataire', 'Immeuble / Lot', 'SCI', 'Début bail', 'Montant DG', 'Date réception', 'Statut', 'Action'].map(h => (
                      <th key={h} className={h === 'Montant DG' ? 'num' : ''}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r: any) => (
                    <tr key={r.bail_id} className="table-row-hover">
                      <td className="px-4 py-3">
                        <p className="text-xs font-semibold" style={{ color: '#111111' }}>{r.locataire_nom}</p>
                        <p className="text-xs" style={{ color: '#6B6B6B' }}>{r.locataire_email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>
                        {r.immeuble_name} · <span style={{ color: '#756400' }}>{r.lot_code}</span>
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B' }}>{r.sci_name || '—'}</td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                        {fmtDate(r.start_date)}
                      </td>
                      <td className="num px-4 py-3 text-xs font-semibold" style={{ color: '#111111' }}>
                        {r.depot_garantie ? fmt(r.depot_garantie) : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                        {fmtDate(r.depot_garantie_received_date)}
                      </td>
                      <td className="px-4 py-3">
                        <StatutBadge statut={r.dg_statut} />
                      </td>
                      <td className="px-4 py-3">
                        {r.bail_status === 'actif' && (
                          <Protect minRole="editor">
                            <button
                              onClick={() => setSortieModal(r.bail_id)}
                              className="btn-secondary !px-3 !py-1 text-xs whitespace-nowrap">
                              <LogOut size={14} strokeWidth={1.5} aria-hidden /> Sortie
                            </button>
                          </Protect>
                        )}
                        {r.bail_status === 'terminé' && r.sortie_id && (
                          <div className="text-xs" style={{ color: '#6B6B6B' }}>
                            <p>Sortie le {fmtDate(r.date_sortie)}</p>
                            {parseFloat(r.montant_restitue) > 0 && (
                              <p className="font-medium" style={{ color: '#2E7D4F' }}>
                                Restitué : {fmt(r.montant_restitue)}
                              </p>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="sm:hidden divide-y divide-neutral-200">
              {filtered.map((r: any) => (
                <div key={r.bail_id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold" style={{ color: '#111111' }}>{r.locataire_nom}</p>
                      <p className="text-xs" style={{ color: '#6B6B6B' }}>
                        {r.immeuble_name} · {r.lot_code}
                      </p>
                    </div>
                    <StatutBadge statut={r.dg_statut} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs" style={{ color: '#6B6B6B' }}>DG</span>
                    <span className="text-sm font-bold" style={{ color: '#111111' }}>
                      {r.depot_garantie ? fmt(r.depot_garantie) : '—'}
                    </span>
                  </div>
                  {r.depot_garantie_received_date && (
                    <p className="text-xs" style={{ color: '#6B6B6B' }}>
                      Reçu le {fmtDate(r.depot_garantie_received_date)}
                    </p>
                  )}
                  {r.bail_status === 'actif' && (
                    <button
                      onClick={() => setSortieModal(r.bail_id)}
                      className="btn-secondary w-full text-xs">
                      <LogOut size={14} strokeWidth={1.5} aria-hidden /> Enregistrer la sortie
                    </button>
                  )}
                  {r.bail_status === 'terminé' && r.sortie_id && (
                    <p className="text-xs" style={{ color: '#6B6B6B' }}>
                      Sortie le {fmtDate(r.date_sortie)} · Restitué : {fmt(r.montant_restitue)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Modal sortie */}
      {sortieModal !== null && (
        <SortieLocataireModal
          bailId={sortieModal}
          onClose={() => setSortieModal(null)}
          onSuccess={() => queryClient.invalidateQueries({ queryKey: ['depot-garantie'] })}
        />
      )}
    </div>
  )
}
