import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { quittancesAPI } from '../services/api'
import { Download } from 'lucide-react'
import { fmtMontant, Spinner } from './ui'

const TYPE_DOC_LABELS: Record<string, string> = {
  quittance:   'Quittance',
  facture:     'Facture',
  appel_loyer: 'Appel de loyer',
}

const formatEur = (val: any) => fmtMontant(parseFloat(val || 0))

interface Props {
  bailId: number
  colSpan?: number
}

export default function QuittancesEnAttente({ bailId, colSpan = 9 }: Props) {
  const { data, isLoading } = useQuery({
    queryKey: ['quittances-emises', bailId],
    queryFn: async () => {
      const res = await quittancesAPI.getAll({ bail_id: bailId, status: 'emis' })
      return res.data?.quittances || res.data || []
    },
  })

  const handlePdf = async (id: number, code: string) => {
    try {
      const res = await quittancesAPI.getPDF(id)
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }))
      const a   = document.createElement('a')
      a.href     = url
      a.download = `${code}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Erreur lors du téléchargement du PDF')
    }
  }

  if (isLoading) return (
    <tr>
      <td colSpan={colSpan} className="px-8 py-3">
        <div className="flex items-center gap-2 text-xs" style={{ color: '#6B6B6B' }}>
          <Spinner size={12} />
          Chargement des factures…
        </div>
      </td>
    </tr>
  )

  const quittances: any[] = Array.isArray(data) ? data : []

  if (quittances.length === 0) return (
    <tr>
      <td colSpan={colSpan} className="px-8 py-3">
        <p className="text-xs italic" style={{ color: '#6B6B6B' }}>Aucune facture en attente.</p>
      </td>
    </tr>
  )

  return (
    <tr>
      <td colSpan={colSpan} className="px-0 pt-0 pb-0">
        <div className="mx-4 mb-3 rounded-sm overflow-hidden border border-neutral-200">
          {/* Titre */}
          <div className="px-4 py-2 bg-akili-ivory border-b border-neutral-200">
            <p className="text-[11px] font-semibold uppercase tracking-wide font-heading text-neutral-500">
              Factures / Quittances en attente ({quittances.length})
            </p>
          </div>
          {/* Table */}
          <table className="table-akili text-xs">
            <thead>
              <tr>
                {['N° Document', 'Type', 'Période', 'Échéance', 'Montant TTC', 'PDF'].map(h => (
                  <th key={h} className={h === 'Montant TTC' ? '!text-right' : ''}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quittances.map((q: any) => {
                const debut      = q.period_start
                  ? new Date(q.period_start).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' })
                  : '—'
                const echeance   = q.due_date
                  ? new Date(q.due_date).toLocaleDateString('fr-FR')
                  : '—'
                return (
                  <tr key={q.id}>
                    <td className="px-4 py-2 font-medium" style={{ color: '#111111' }}>
                      {q.code || `#${q.id}`}
                    </td>
                    <td className="px-4 py-2">
                      <span className="badge-termine">
                        {TYPE_DOC_LABELS[q.type_document] || q.type_document}
                      </span>
                    </td>
                    <td className="px-4 py-2" style={{ color: '#6B6B6B' }}>{debut}</td>
                    <td className="px-4 py-2" style={{ color: '#6B6B6B' }}>{echeance}</td>
                    <td className="px-4 py-2 font-semibold num">
                      {formatEur(q.total_ttc)}
                    </td>
                    <td className="px-4 py-2">
                      <button
                        onClick={() => handlePdf(q.id, q.code || `quittance-${q.id}`)}
                        className="btn-ghost text-xs"
                        title="Télécharger le PDF"
                      >
                        <Download size={14} strokeWidth={1.5} aria-hidden /> PDF
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </td>
    </tr>
  )
}
