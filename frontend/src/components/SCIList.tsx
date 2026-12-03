import { useState } from 'react'
import toast from 'react-hot-toast'
import Protect from './Protect'
import { EmptyState } from './ui'


const NUM_COLS: string[] = []

interface SCIListProps {
  sciList: any[]
  onEdit: (sci: any) => void
  onDelete: (id: number) => Promise<void>
  onRefresh: () => void
}

export default function SCIList({ sciList, onEdit, onDelete, onRefresh }: SCIListProps) {
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`Supprimer la SCI "${name}" ?`)) return
    setDeletingId(id)
    try {
      await onDelete(id)
      toast.success('SCI supprimée')
      onRefresh()
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur lors de la suppression')
    } finally {
      setDeletingId(null)
    }
  }

  if (sciList.length === 0) {
    return (
      <EmptyState title="Aucune SCI" hint="Commencez par créer votre première SCI." />
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="table-akili min-w-full">
        <thead>
          <tr>
            {['Code', 'Nom', 'SIRET', 'Adresse', 'N° TVA', ''].map((h) => (
              <th key={h} className={h === '' ? '!text-right' : NUM_COLS.includes(h) ? '!text-right' : ''}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sciList.map((sci) => (
            <tr key={sci.id} className="table-row-hover">
              <td className="px-4 py-3 text-sm font-medium whitespace-nowrap" style={{ color: '#111111' }}>{sci.code}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#111111' }}>{sci.name}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>{sci.siret || '–'}</td>
              <td className="px-4 py-3 text-sm max-w-xs truncate" style={{ color: '#6B6B6B' }}>{sci.address || '–'}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap" style={{ color: '#6B6B6B' }}>{sci.tva_number || '–'}</td>
              <td className="px-4 py-3 text-sm whitespace-nowrap text-right space-x-3">
                <Protect minRole="editor">
                  <button onClick={() => onEdit(sci)} className="link-gold text-sm">Modifier</button>
                </Protect>
                <Protect minRole="admin">
                  <button onClick={() => handleDelete(sci.id, sci.name)} disabled={deletingId === sci.id} className="btn-danger disabled:opacity-40">
                    {deletingId === sci.id ? '...' : 'Supprimer'}
                  </button>
                </Protect>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
