import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { adminAPI } from '../services/api'
import { useAuth } from '../hooks/useAuth'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PageHeader, EmptyState, Spinner, fmtNombre } from '../components/ui'

// ─── Labels lisibles ──────────────────────────────────────────────────────────
const ACTION_LABELS: Record<string, { label: string; cls: string }> = {
  login:              { label: 'Connexion',           cls: 'badge-termine' },
  login_microsoft:    { label: 'Connexion Microsoft', cls: 'badge-termine' },
  logout:             { label: 'Déconnexion',         cls: 'badge-termine' },
  create:             { label: 'Création',            cls: 'badge-actif' },
  update:             { label: 'Modification',        cls: 'badge-info' },
  delete:             { label: 'Suppression',         cls: 'badge-erreur' },
  generate_pdf:       { label: 'PDF généré',          cls: 'badge-termine' },
  send_email:         { label: 'Email envoyé',        cls: 'badge-termine' },
  encaissement:       { label: 'Encaissement',        cls: 'badge-actif' },
  lettrage:           { label: 'Lettrage',            cls: 'badge-info' },
  indexation:         { label: 'Indexation',          cls: 'badge-info' },
  // Ecritures du connecteur Claude (une action par outil).
  'mcp:creer_immeuble':     { label: 'Immeuble créé via Claude',      cls: 'badge-actif' },
  'mcp:creer_lot':          { label: 'Lot créé via Claude',           cls: 'badge-actif' },
  'mcp:creer_locataire':    { label: 'Locataire créé via Claude',     cls: 'badge-actif' },
  'mcp:creer_bail':         { label: 'Bail créé via Claude',          cls: 'badge-actif' },
  'mcp:completer_lot':      { label: 'Lot complété via Claude',       cls: 'badge-info' },
  'mcp:completer_locataire':{ label: 'Locataire complété via Claude', cls: 'badge-info' },
  'mcp:completer_bail':     { label: 'Bail complété via Claude',      cls: 'badge-info' },
  'mcp:modifier_bail':      { label: 'Bail modifié via Claude',       cls: 'badge-info' },
}

const ENTITY_LABELS: Record<string, string> = {
  user:          'Utilisateur',
  bail:          'Bail',
  lot:           'Lot',
  immeuble:      'Immeuble',
  locataire:     'Locataire',
  quittance:     'Quittance',
  encaissement:  'Encaissement',
  sci:           'SCI',
  indexation:    'Indexation',
  relance:       'Relance',
}

const fmtDate = (d: string) => new Date(d).toLocaleString('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
})

export default function AuditLog() {
  const { user } = useAuth()
  const [page, setPage]         = useState(1)
  const [filterUser, setFilterUser]   = useState('')
  const [filterAction, setFilterAction] = useState('')
  const [filterEntity, setFilterEntity] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo]     = useState('')

  const limit = 50

  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs', page, filterUser, filterAction, filterEntity, dateFrom, dateTo],
    queryFn: async () => {
      const params: Record<string, string> = { page: String(page), limit: String(limit) }
      if (filterUser)   params.user_id     = filterUser
      if (filterAction) params.action      = filterAction
      if (filterEntity) params.entity_type = filterEntity
      if (dateFrom)     params.date_from   = dateFrom
      if (dateTo)       params.date_to     = dateTo
      const res = await adminAPI.getAuditLogs(params)
      return res.data
    },
  })

  if (user?.role !== 'superadmin') {
    return <EmptyState title="Accès réservé au superadmin." />
  }

  const logs  = data?.logs  || []
  const total = data?.total || 0
  const totalPages = Math.ceil(total / limit)

  const resetFilters = () => {
    setFilterUser(''); setFilterAction(''); setFilterEntity('')
    setDateFrom(''); setDateTo(''); setPage(1)
  }

  return (
    <div>
      <PageHeader
        title="Journal d'audit"
        subtitle={`Toutes les actions effectuées par les utilisateurs, ${fmtNombre(total)} entrées`}
      />

      {/* Filtres */}
      <div className="card p-4 mb-5 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs font-medium mb-1 text-neutral-700">Action</label>
          <select
            value={filterAction}
            onChange={e => { setFilterAction(e.target.value); setPage(1) }}
            className="input-field !w-auto !py-1.5"
          >
            <option value="">Toutes</option>
            {Object.entries(ACTION_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1 text-neutral-700">Type d'objet</label>
          <select
            value={filterEntity}
            onChange={e => { setFilterEntity(e.target.value); setPage(1) }}
            className="input-field !w-auto !py-1.5"
          >
            <option value="">Tous</option>
            {Object.entries(ENTITY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1 text-neutral-700">Du</label>
          <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1) }}
            className="input-field !w-auto !py-1.5" />
        </div>

        <div>
          <label className="block text-xs font-medium mb-1 text-neutral-700">Au</label>
          <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1) }}
            className="input-field !w-auto !py-1.5" />
        </div>

        <button
          onClick={resetFilters}
          className="btn-ghost"
        >
          Réinitialiser
        </button>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-akili">
            <thead>
              <tr>
                {['Date et heure', 'Utilisateur', 'Action', 'Objet', 'ID', 'IP', 'Détails'].map(h => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center">
                    <Spinner />
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState title="Aucune entrée trouvée." />
                  </td>
                </tr>
              ) : logs.map((log: any) => {
                const actionInfo = ACTION_LABELS[log.action] || { label: log.action, cls: 'badge-termine' }
                const entityLabel = ENTITY_LABELS[log.entity_type] || log.entity_type
                const userName = log.user_email
                  ? `${log.user_first_name || ''} ${log.user_last_name || ''}`.trim() || log.user_email
                  : '—'

                return (
                  <tr key={log.id} className="table-row-hover">
                    {/* Date */}
                    <td className="px-4 py-3 whitespace-nowrap text-xs tabular-nums" style={{ color: '#6B6B6B' }}>
                      {fmtDate(log.created_at)}
                    </td>
                    {/* Utilisateur */}
                    <td className="px-4 py-3">
                      <div className="font-medium text-xs" style={{ color: '#111111' }}>{userName}</div>
                      {log.user_email && (
                        <div className="text-xs" style={{ color: '#6B6B6B' }}>{log.user_email}</div>
                      )}
                    </td>
                    {/* Action */}
                    <td className="px-4 py-3">
                      <span className={actionInfo.cls}>
                        {actionInfo.label}
                      </span>
                      {(log.details as any)?.via === 'claude' && (
                        <span className="badge-info ml-1">via Claude</span>
                      )}
                    </td>
                    {/* Objet */}
                    <td className="px-4 py-3 text-xs" style={{ color: '#2B2B2B' }}>
                      {entityLabel}
                    </td>
                    {/* ID */}
                    <td className="px-4 py-3 text-xs font-mono" style={{ color: '#6B6B6B' }}>
                      {log.entity_id || '—'}
                    </td>
                    {/* IP */}
                    <td className="px-4 py-3 text-xs font-mono" style={{ color: '#6B6B6B' }}>
                      {log.ip_address?.replace('::ffff:', '') || '—'}
                    </td>
                    {/* Détails */}
                    <td className="px-4 py-3 text-xs" style={{ color: '#6B6B6B', maxWidth: '200px' }}>
                      {log.details
                        ? <span className="truncate block" title={JSON.stringify(log.details)}>
                            {Object.entries(log.details as Record<string, any>)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(', ')
                              .substring(0, 60)}
                            {JSON.stringify(log.details).length > 60 ? '…' : ''}
                          </span>
                        : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-xs" style={{ color: '#6B6B6B' }}>
              Page {page} / {totalPages}, {fmtNombre(total)} entrées
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="btn-secondary !px-3 !py-1 !text-xs"
              ><ChevronLeft size={14} strokeWidth={1.5} aria-hidden /> Préc.</button>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="btn-secondary !px-3 !py-1 !text-xs"
              >Suiv. <ChevronRight size={14} strokeWidth={1.5} aria-hidden /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
