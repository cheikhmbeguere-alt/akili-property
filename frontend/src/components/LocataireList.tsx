import { useState } from 'react'
import toast from 'react-hot-toast'
import Protect from './Protect'
import { EmptyState } from './ui'
import Pagination, { usePagination } from './Pagination'

const NUM_COLS: string[] = ['Baux']
const PAGE_SIZE = 20

interface LocataireListProps {
  locataireList: any[]
  onEdit: (locataire: any) => void
  onDelete: (id: number) => Promise<void>
  onRefresh: () => void
}

export default function LocataireList({ locataireList, onEdit, onDelete, onRefresh }: LocataireListProps) {
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [searchTerm, setSearchTerm] = useState('')

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`Supprimer le locataire "${name}" ?`)) return
    setDeletingId(id)
    try {
      await onDelete(id)
      toast.success('Locataire supprimé')
      onRefresh()
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  const filteredList = locataireList.filter((loc) => {
    if (!searchTerm) return true
    const s = searchTerm.toLowerCase()
    return (
      loc.code.toLowerCase().includes(s) ||
      (loc.company_name && loc.company_name.toLowerCase().includes(s)) ||
      (loc.first_name && loc.first_name.toLowerCase().includes(s)) ||
      (loc.last_name && loc.last_name.toLowerCase().includes(s)) ||
      (loc.email && loc.email.toLowerCase().includes(s))
    )
  })

  const { paged, page, setPage, total, pageSize } = usePagination(filteredList, PAGE_SIZE)

  if (locataireList.length === 0) {
    return (
      <EmptyState title="Aucun locataire" hint="Commencez par créer votre premier locataire." />
    )
  }

  return (
    <div>
      {/* Barre de recherche */}
      <div className="px-4 py-3" style={{ borderBottom: '1px solid #E5E5E5' }}>
        <input
          type="text"
          placeholder="Rechercher par code, nom, email..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="input-field w-full md:w-80"
        />
      </div>

      <div className="overflow-x-auto">
        <table className="table-akili min-w-full">
          <thead>
            <tr>
              {['Code', 'Nom', 'Type', 'Contact', 'Ville', 'Baux', ''].map((h) => (
                <th key={h} className={h === '' ? '!text-right' : NUM_COLS.includes(h) ? '!text-right' : ''}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.map((loc) => {
              const name = loc.type === 'entreprise' ? loc.company_name : `${loc.first_name} ${loc.last_name}`
              return (
                <tr key={loc.id} className="table-row-hover">
                  <td className="px-4 py-3 text-sm font-medium whitespace-nowrap" style={{ color: '#111111' }}>{loc.code}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#111111' }}>{name}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap">
                    <span className="badge-termine capitalize">
                      {loc.type}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm" style={{ color: '#6B6B6B' }}>{loc.email || loc.phone || '–'}</td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>{loc.city || '–'}</td>
                  <td className="px-4 py-3 text-sm num">
                    {(loc.active_baux_count || 0) > 0
                      ? <span className="badge-actif">{loc.active_baux_count}</span>
                      : <span style={{ color: '#6B6B6B' }}>0</span>}
                  </td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap text-right space-x-3">
                    <Protect minRole="editor">
                      <button onClick={() => onEdit(loc)} className="link-gold text-sm">Modifier</button>
                    </Protect>
                    <Protect minRole="admin">
                      <button onClick={() => handleDelete(loc.id, name)} disabled={deletingId === loc.id} className="btn-danger disabled:opacity-40">
                        {deletingId === loc.id ? '...' : 'Supprimer'}
                      </button>
                    </Protect>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {filteredList.length === 0 && searchTerm && (
          <EmptyState title={`Aucun résultat pour « ${searchTerm} »`} />
        )}
      </div>
      <div className="px-4">
        <Pagination total={total} page={page} pageSize={pageSize} onPage={setPage} />
      </div>
    </div>
  )
}
