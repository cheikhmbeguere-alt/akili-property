import { useState } from 'react'
import toast from 'react-hot-toast'
import { format } from 'date-fns'
import { LogOut } from 'lucide-react'
import Protect from './Protect'
import { EmptyState, fmtMontant } from './ui'
import Pagination, { usePagination } from './Pagination'

const PAGE_SIZE = 20
const NUM_COLS: string[] = ['Loyer HT']


interface BailListProps {
  bailList: any[]
  onEdit: (bail: any) => void
  onDelete: (id: number) => Promise<void>
  onRefresh: () => void
  onSortie?: (bailId: number) => void
}

export default function BailList({ bailList, onEdit, onDelete, onRefresh, onSortie }: BailListProps) {
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const { paged, page, setPage, total, pageSize } = usePagination(bailList, PAGE_SIZE)

  const handleDelete = async (id: number, code: string) => {
    if (!confirm(`Supprimer le bail "${code}" ?`)) return
    setDeletingId(id)
    try {
      await onDelete(id)
      toast.success('Bail supprimé')
      onRefresh()
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  if (bailList.length === 0) {
    return (
      <EmptyState title="Aucun bail" hint="Commencez par créer votre premier bail." />
    )
  }

  const frequencyLabel: Record<string, string> = {
    mensuel: 'Mens.',
    trimestriel: 'Trim.',
    annuel: 'Ann.',
  }

  return (
    <div className="overflow-x-auto">
      <table className="table-akili min-w-full">
        <thead>
          <tr>
            {['Code', 'Lot', 'Locataire', 'Loyer HT', 'Fréq.', 'Début', 'Fin', 'Statut', ''].map((h) => (
              <th key={h} className={h === '' ? '!text-right' : NUM_COLS.includes(h) ? '!text-right' : ''}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {paged.map((bail) => (
            <tr key={bail.id} className="table-row-hover">
              <td className="px-4 py-3 text-sm font-medium whitespace-nowrap" style={{ color: '#111111' }}>{bail.code}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#111111' }}>
                <span className="font-medium">{bail.lot_code}</span>
                <span className="ml-1 text-xs" style={{ color: '#6B6B6B' }}>{bail.immeuble_code}</span>
              </td>
              <td className="px-4 py-3 text-sm" style={{ color: '#111111' }}>
                {bail.locataire_type === 'entreprise' ? bail.locataire_company_name : `${bail.locataire_first_name} ${bail.locataire_last_name}`}
              </td>
              <td className="px-4 py-3 text-sm num font-medium" style={{ color: '#111111' }}>
                {fmtMontant(bail.loyer_ht)}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                {frequencyLabel[bail.quittancement_frequency] || bail.quittancement_frequency}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                {format(new Date(bail.start_date), 'dd/MM/yyyy')}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>
                {bail.end_date ? format(new Date(bail.end_date), 'dd/MM/yyyy') : '–'}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap">
                {bail.status === 'actif'
                  ? <span className="badge-actif">Actif</span>
                  : bail.status === 'terminé'
                  ? <span className="badge-termine">Terminé</span>
                  : <span className="badge-vacant">{bail.status}</span>}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap text-right space-x-3">
                <Protect minRole="editor">
                  <button onClick={() => onEdit(bail)} className="link-gold text-sm">Modifier</button>
                </Protect>
                {onSortie && bail.status === 'actif' && (
                  <Protect minRole="editor">
                    <button
                      onClick={() => onSortie(bail.id)}
                      className="btn-secondary !px-2.5 !py-1 !text-xs">
                      <LogOut size={14} strokeWidth={1.5} aria-hidden /> Sortir
                    </button>
                  </Protect>
                )}
                <Protect minRole="admin">
                  <button onClick={() => handleDelete(bail.id, bail.code)} disabled={deletingId === bail.id} className="btn-danger disabled:opacity-40">
                    {deletingId === bail.id ? '...' : 'Supprimer'}
                  </button>
                </Protect>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="px-4">
        <Pagination total={total} page={page} pageSize={pageSize} onPage={setPage} />
      </div>
    </div>
  )
}
