import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Plug } from 'lucide-react'
import { connecteurAPI } from '../services/api'
import { PageHeader, EmptyState, Spinner } from '../components/ui'

interface Connexion {
  famille: string
  client: string | null
  tenant: string | null
  /** Connexion « Tous les clients » d'un superadmin (tenant NULL, spec § 14). */
  tous_clients?: boolean
  cree_le: string
  dernier_usage: string | null
}

const fmtDate = (d: string) => new Date(d).toLocaleString('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

// Les applications (Claude) autorisées à agir avec mon compte : je peux les couper.
export default function ApplicationsConnectees() {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery<Connexion[]>({
    queryKey: ['mes-connexions'],
    queryFn: async () => (await connecteurAPI.mesConnexions()).data,
  })

  const couper = async (c: Connexion) => {
    if (!window.confirm(`Couper la connexion de ${c.client || 'Claude'} ? L'application ne pourra plus agir avec votre compte.`)) return
    try {
      await connecteurAPI.couper(c.famille)
      toast.success('Connexion coupée')
      queryClient.invalidateQueries({ queryKey: ['mes-connexions'] })
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Coupure refusée')
    }
  }

  return (
    <div>
      <PageHeader
        title="Applications connectées"
        subtitle="Les applications autorisées à agir avec votre compte. Vous pouvez les couper à tout moment."
      />
      {isLoading ? (
        <div className="flex justify-center py-12"><Spinner /></div>
      ) : !data || data.length === 0 ? (
        <EmptyState title="Aucune application connectée" hint="Quand vous autorisez Claude à accéder à votre compte, la connexion apparaît ici." icon={Plug} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="table-akili">
            <thead>
              <tr>{['Application', 'Client', 'Connectée le', 'Dernier usage', ''].map(h => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {data.map(c => (
                <tr key={c.famille} className="table-row-hover">
                  <td className="font-medium text-neutral-900">{c.client || 'Claude'}</td>
                  <td>{c.tous_clients ? 'Tous les clients' : (c.tenant ?? 'Non précisé')}</td>
                  <td className="tabular-nums">{fmtDate(c.cree_le)}</td>
                  <td className="tabular-nums">{c.dernier_usage ? fmtDate(c.dernier_usage) : 'Jamais'}</td>
                  <td><button onClick={() => couper(c)} className="btn-danger font-sans">Couper</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
