import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import api, { notificationsAPI } from '../services/api'
import { PageHeader, StatusBadge, Spinner, fmtMontant, fmtDate } from '../components/ui'
import { Calendar, Lock, AlertTriangle, FileText, Mail, type LucideIcon } from 'lucide-react'

const alertesAPI = {
  getAll: () => api.get('/alertes'),
}

function fmt(n: any) {
  return fmtMontant(parseFloat(n || 0))
}

function UrgenceBadge({ jours }: { jours: number }) {
  const statut = jours <= 30 ? 'erreur' : jours <= 60 ? 'attention' : 'na'
  return <StatusBadge statut={statut}>{jours}&nbsp;j</StatusBadge>
}

function RetardBadge({ jours }: { jours: number }) {
  return <StatusBadge statut="erreur">+{jours}&nbsp;j</StatusBadge>
}

function SectionHeader({ icon: Icon, title, count }: { icon: LucideIcon; title: string; count: number }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <Icon size={16} strokeWidth={1.5} className="text-neutral-700 flex-shrink-0" aria-hidden />
      <h2 className="section-title text-sm flex-1">{title}</h2>
      <StatusBadge statut={count > 0 ? 'erreur' : 'succes'}>{count}</StatusBadge>
    </div>
  )
}

function Vide({ children }: { children: React.ReactNode }) {
  return <p className="text-sm py-2 text-neutral-500">{children}</p>
}

function Tableau({ heads, numCols, children }: { heads: string[]; numCols: number[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto -mx-5">
      <table className="table-akili">
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={h} className={numCols.includes(i) ? 'num' : ''} style={numCols.includes(i) ? { textAlign: 'right' } : undefined}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export default function Alertes() {
  const [sendingAlertes, setSendingAlertes] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['alertes'],
    queryFn: () => alertesAPI.getAll().then((r: any) => r.data),
    staleTime: 5 * 60_000,
  })

  const handleEnvoyerAlertes = async () => {
    setSendingAlertes(true)
    try {
      const res = await notificationsAPI.envoyerAlertesEcheance(90)
      const { nb_envoyes, nb_erreurs } = res.data
      if (nb_envoyes === 0) toast('Aucun bail éligible (email requis + échéance < 90 j)')
      else toast.success(`${nb_envoyes} email(s) envoyé(s)${nb_erreurs > 0 ? ` · ${nb_erreurs} erreur(s)` : ''}`)
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Erreur envoi alertes')
    } finally {
      setSendingAlertes(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner size={28} />
      </div>
    )
  }

  const stats = data?.stats || {}
  const totalAlertes = (stats.bauxExpirant || 0) + (stats.depotsMissing || 0) + (stats.quittancesRetard || 0) + (stats.bauxSansQuittance || 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alertes et échéances"
        subtitle={totalAlertes > 0
          ? <>Surveillance automatique de votre portefeuille · <span style={{ color: '#B3261E' }} className="font-medium">{totalAlertes} alerte{totalAlertes > 1 ? 's' : ''} en attente</span></>
          : 'Surveillance automatique de votre portefeuille'}
        actions={
          <button
            onClick={handleEnvoyerAlertes}
            disabled={sendingAlertes}
            className="btn-secondary"
            title="Envoyer un email aux locataires dont le bail expire dans 90 jours"
          >
            <Mail size={16} strokeWidth={1.5} aria-hidden />
            {sendingAlertes ? 'Envoi…' : 'Envoyer les alertes'}
          </button>
        }
      />

      {/* Indicateurs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Baux expirant',    value: stats.bauxExpirant || 0,      icon: Calendar },
          { label: 'Dépôts manquants', value: stats.depotsMissing || 0,     icon: Lock },
          { label: 'Impayés > 30 j',   value: stats.quittancesRetard || 0,  icon: AlertTriangle },
          { label: 'Sans quittance',   value: stats.bauxSansQuittance || 0, icon: FileText },
        ].map(item => (
          <div key={item.label} className="card p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500 font-heading">{item.label}</p>
              <item.icon size={18} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums font-heading" style={{ color: item.value > 0 ? '#B3261E' : '#111111' }}>{item.value}</p>
          </div>
        ))}
      </div>

      {/* ── Section 1 : Baux expirant ── */}
      <div className="card p-5">
        <SectionHeader icon={Calendar} title="Baux expirant dans les 90 jours" count={data?.bauxExpirant?.length || 0} />
        {data?.bauxExpirant?.length === 0 ? (
          <Vide>Aucun bail n'expire dans les 90 prochains jours</Vide>
        ) : (
          <Tableau heads={['Bail', 'Locataire', 'Immeuble/Lot', 'Fin de bail', 'Loyer HT', 'Délai']} numCols={[4, 5]}>
                {data.bauxExpirant.map((b: any) => (
                  <tr key={b.id} className="table-row-hover">
                    <td className="text-xs font-semibold">{b.code}</td>
                    <td className="text-xs">{b.locataire_nom}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{b.immeuble_name} · {b.lot_code}</td>
                    <td className="text-xs whitespace-nowrap tabular-nums" style={{ color: '#6B6B6B' }}>{fmtDate(b.end_date)}</td>
                    <td className="num text-xs font-medium">{fmt(b.loyer_ht)}</td>
                    <td className="num"><UrgenceBadge jours={parseInt(b.jours_restants)} /></td>
                  </tr>
                ))}
              </Tableau>
        )}
      </div>

      {/* ── Section 2 : Impayés > 30j ── */}
      <div className="card p-5">
        <SectionHeader icon={AlertTriangle} title="Quittances impayées depuis plus de 30 jours" count={data?.quittancesRetard?.length || 0} />
        {data?.quittancesRetard?.length === 0 ? (
          <Vide>Aucune quittance en retard de plus de 30 jours</Vide>
        ) : (
          <Tableau heads={['Quittance', 'Locataire', 'Immeuble', 'Échéance', 'Montant TTC', 'Retard']} numCols={[4, 5]}>
                {data.quittancesRetard.map((q: any) => (
                  <tr key={q.id} className="table-row-hover">
                    <td className="text-xs font-semibold">{q.code}</td>
                    <td className="text-xs">{q.locataire_nom}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{q.immeuble_name}</td>
                    <td className="text-xs whitespace-nowrap tabular-nums" style={{ color: '#6B6B6B' }}>{fmtDate(q.due_date)}</td>
                    <td className="num text-xs font-semibold" style={{ color: '#B3261E' }}>{fmt(q.total_ttc)}</td>
                    <td className="num"><RetardBadge jours={parseInt(q.jours_retard)} /></td>
                  </tr>
                ))}
              </Tableau>
        )}
      </div>

      {/* ── Section 3 : Dépôts manquants ── */}
      <div className="card p-5">
        <SectionHeader icon={Lock} title="Dépôts de garantie non encaissés" count={data?.depotsMissing?.length || 0} />
        {data?.depotsMissing?.length === 0 ? (
          <Vide>Tous les dépôts de garantie ont été encaissés</Vide>
        ) : (
          <Tableau heads={['Bail', 'Locataire', 'Immeuble/Lot', 'Début bail', 'Dépôt dû']} numCols={[4]}>
                {data.depotsMissing.map((b: any) => (
                  <tr key={b.id} className="table-row-hover">
                    <td className="text-xs font-semibold">{b.code}</td>
                    <td className="text-xs">{b.locataire_nom}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{b.immeuble_name} · {b.lot_code}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{fmtDate(b.start_date)}</td>
                    <td className="num text-xs font-semibold">{fmt(b.depot_garantie)}</td>
                  </tr>
                ))}
              </Tableau>
        )}
      </div>

      {/* ── Section 4 : Baux sans quittance ce mois ── */}
      <div className="card p-5">
        <SectionHeader icon={FileText} title={`Baux sans quittance ce mois (${new Date().toLocaleString('fr-FR', { month: 'long', year: 'numeric' })})`} count={data?.bauxSansQuittance?.length || 0} />
        {data?.bauxSansQuittance?.length === 0 ? (
          <Vide>Tous les baux mensuels ont une quittance ce mois-ci</Vide>
        ) : (
          <Tableau heads={['Bail', 'Locataire', 'SCI', 'Immeuble/Lot', 'Loyer HT']} numCols={[4]}>
                {data.bauxSansQuittance.map((b: any) => (
                  <tr key={b.id} className="table-row-hover">
                    <td className="text-xs font-semibold">{b.code}</td>
                    <td className="text-xs">{b.locataire_nom}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{b.sci_name}</td>
                    <td className="text-xs" style={{ color: '#6B6B6B' }}>{b.immeuble_name} · {b.lot_code}</td>
                    <td className="num text-xs font-medium">{fmt(b.loyer_ht)}</td>
                  </tr>
                ))}
              </Tableau>
        )}
      </div>
    </div>
  )
}
