import { useState } from 'react'
import toast from 'react-hot-toast'
import Protect from './Protect'
import { EmptyState, fmtNombre, fmtSurface } from './ui'
import Pagination, { usePagination } from './Pagination'

const PAGE_SIZE = 20
const NUM_COLS: string[] = ['Surface']


interface ImmeubleListProps {
  immeubleList: any[]
  onEdit: (immeuble: any) => void
  onDelete: (id: number) => Promise<void>
  onRefresh: () => void
}

export default function ImmeubleList({ immeubleList, onEdit, onDelete, onRefresh }: ImmeubleListProps) {
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const { paged, page, setPage, total, pageSize } = usePagination(immeubleList, PAGE_SIZE)

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`Supprimer l'immeuble "${name}" ?`)) return
    setDeletingId(id)
    try {
      await onDelete(id)
      toast.success('Immeuble supprimé')
      onRefresh()
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  if (immeubleList.length === 0) {
    return (
      <EmptyState title="Aucun immeuble" hint="Commencez par créer votre premier immeuble." />
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="table-akili min-w-full">
        <thead>
          <tr>
            {['Code', 'Nom', 'Adresse', 'Surface', 'SCI Propriétaires', ''].map((h) => (
              <th key={h} className={h === '' ? '!text-right' : NUM_COLS.includes(h) ? '!text-right' : ''}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {paged.map((immeuble) => (
            <tr key={immeuble.id} className="table-row-hover">
              <td className="px-4 py-3 text-sm font-medium whitespace-nowrap" style={{ color: '#111111' }}>{immeuble.code}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#111111' }}>{immeuble.name}</td>
              <td className="px-4 py-3 text-sm max-w-xs truncate" style={{ color: '#6B6B6B' }}>
                {immeuble.city ? [immeuble.city, immeuble.postal_code].filter(Boolean).join(' ') : immeuble.address || '–'}
              </td>
              <td className="px-4 py-3 text-sm num" style={{ color: '#6B6B6B' }}>
                {immeuble.total_surface ? fmtSurface(immeuble.total_surface) : '–'}
              </td>
              <td className="px-4 py-3 text-sm" style={{ color: '#6B6B6B' }}>
                {immeuble.sci_links?.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {immeuble.sci_links.map((link: any, idx: number) => (
                      <span key={idx} className="badge-termine">
                        {link.sci_code}{link.ownership_percentage ? ` ${fmtNombre(link.ownership_percentage, Number(link.ownership_percentage) % 1 ? 2 : 0)}\u00A0%` : ''}
                      </span>
                    ))}
                  </div>
                ) : <span style={{ color: '#A3A3A3' }}>–</span>}
              </td>
              <td className="px-4 py-3 text-sm whitespace-nowrap text-right space-x-3">
                <Protect minRole="editor">
                  <button onClick={() => onEdit(immeuble)} className="link-gold text-sm">Modifier</button>
                </Protect>
                <Protect minRole="admin">
                  <button onClick={() => handleDelete(immeuble.id, immeuble.name)} disabled={deletingId === immeuble.id} className="btn-danger disabled:opacity-40">
                    {deletingId === immeuble.id ? '...' : 'Supprimer'}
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
