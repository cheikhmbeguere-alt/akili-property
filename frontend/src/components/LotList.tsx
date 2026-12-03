import { useState } from 'react'
import toast from 'react-hot-toast'
import Protect from './Protect'
import { Building2 } from 'lucide-react'
import { EmptyState, fmtSurface } from './ui'
import Pagination, { usePagination } from './Pagination'

const PAGE_SIZE = 25
const NUM_COLS: string[] = ['Surface']


interface LotListProps {
  lotList: any[]
  onEdit: (lot: any) => void
  onDelete: (id: number) => Promise<void>
  onRefresh: () => void
}

// Libellés des types de lot (accentués), mêmes valeurs que le formulaire du lot
const TYPES_LOT: Record<string, string> = {
  bureau: 'Bureau', entrepot: 'Entrepôt', parking: 'Parking', commerce: 'Commerce',
  appartement: 'Appartement', maison: 'Maison', cave: 'Cave', atelier: 'Atelier', autre: 'Autre',
}

export default function LotList({ lotList, onEdit, onDelete, onRefresh }: LotListProps) {
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const { paged, page, setPage, total, pageSize } = usePagination(lotList, PAGE_SIZE)

  const handleDelete = async (id: number, code: string) => {
    if (!confirm(`Supprimer le lot "${code}" ?`)) return
    setDeletingId(id)
    try {
      await onDelete(id)
      toast.success('Lot supprimé')
      onRefresh()
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  const lotsByImmeuble = paged.reduce((acc: any, lot: any) => {
    const key = lot.immeuble_id
    if (!acc[key]) acc[key] = { immeuble_code: lot.immeuble_code, immeuble_name: lot.immeuble_name, lots: [] }
    acc[key].lots.push(lot)
    return acc
  }, {})

  if (lotList.length === 0) {
    return (
      <EmptyState title="Aucun lot" hint="Commencez par créer votre premier lot." />
    )
  }

  return (
    <div>
      {Object.entries(lotsByImmeuble).map(([immeubleId, data]: any) => (
        <div key={immeubleId}>
          {/* Sous-header immeuble */}
          <div className="px-4 py-2 flex items-center gap-2" style={{ backgroundColor: '#F8F5EC', borderBottom: '1px solid #E5E5E5' }}>
            <Building2 size={14} strokeWidth={1.5} className="text-neutral-700" aria-hidden />
            <span className="text-xs font-semibold font-heading" style={{ color: '#111111' }}>{data.immeuble_name || data.immeuble_code}</span>
            <span className="text-xs" style={{ color: '#6B6B6B' }}>· {data.lots.length} lot{data.lots.length > 1 ? 's' : ''}</span>
          </div>
          <div className="overflow-x-auto">
          <table className="table-akili min-w-full">
            <thead>
              <tr>
                {['Code', 'Nom', 'Surface', 'Étage', 'Type', 'Statut', ''].map((h) => (
                  <th key={h} className={h === '' ? '!text-right' : NUM_COLS.includes(h) ? '!text-right' : ''}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.lots.map((lot: any) => (
                <tr key={lot.id} className="table-row-hover">
                  <td className="px-4 py-3 text-sm font-medium whitespace-nowrap" style={{ color: '#111111' }}>{lot.code}</td>
                  <td className="px-4 py-3 text-sm min-w-[14rem]" style={{ color: '#111111' }}>{lot.name || '–'}</td>
                  <td className="px-4 py-3 text-sm num" style={{ color: '#6B6B6B' }}>{fmtSurface(lot.surface)}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>{lot.floor !== null ? `Ét. ${lot.floor}` : '–'}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>{TYPES_LOT[lot.type] ?? lot.type ?? '–'}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap">
                    {lot.bail_status === 'actif'
                      ? <span className="badge-actif">Loué</span>
                      : <span className="badge-vacant">Vacant</span>}
                  </td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap text-right space-x-3">
                    <Protect minRole="editor">
                      <button onClick={() => onEdit(lot)} className="link-gold text-sm">Modifier</button>
                    </Protect>
                    <Protect minRole="admin">
                      <button onClick={() => handleDelete(lot.id, lot.code)} disabled={deletingId === lot.id} className="btn-danger disabled:opacity-40">
                        {deletingId === lot.id ? '...' : 'Supprimer'}
                      </button>
                    </Protect>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ))}
      <div className="px-4">
        <Pagination total={total} page={page} pageSize={pageSize} onPage={setPage} />
      </div>
    </div>
  )
}
