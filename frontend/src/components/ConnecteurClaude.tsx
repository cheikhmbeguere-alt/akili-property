import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { connecteurAPI } from '../services/api'

// Superadmin : connexions Claude actives d'un client, avec coupure globale.
export default function ConnecteurClaude({ tenantId }: { tenantId: number }) {
  const queryClient = useQueryClient()
  const { data } = useQuery<{ famille: string; email: string | null; dernier_usage: string | null }[]>({
    queryKey: ['connecteur-client', tenantId],
    queryFn: async () => (await connecteurAPI.connexionsClient(tenantId)).data,
  })
  const n = data?.length ?? 0
  const couper = async () => {
    if (!window.confirm('Couper toutes les connexions Claude de ce client ?')) return
    try {
      await connecteurAPI.couperClient(tenantId)
      toast.success('Connexions coupées')
      queryClient.invalidateQueries({ queryKey: ['connecteur-client', tenantId] })
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Coupure refusée')
    }
  }
  return (
    <span className="inline-flex items-center gap-2 text-sm font-sans text-neutral-500">
      {n} connexion{n !== 1 ? 's' : ''} Claude
      {n > 0 && <button onClick={couper} className="btn-danger font-sans">Tout couper</button>}
    </span>
  )
}
