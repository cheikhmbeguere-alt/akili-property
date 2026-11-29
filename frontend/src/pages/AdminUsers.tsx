import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { adminAPI } from '../services/api'
import { useRole } from '../hooks/useRole'
import { useAuth } from '../hooks/useAuth'
import { Lock, Plus } from 'lucide-react'
import { PageHeader, Spinner } from '../components/ui'

type Role = 'viewer' | 'editor' | 'admin'

const ROLE_CONFIG: Record<Role, { label: string; desc: string }> = {
  viewer: { label: 'Lecteur',        desc: 'Lecture seule, aucune action' },
  editor: { label: 'Éditeur',        desc: 'Créer et modifier, pas de suppression' },
  admin:  { label: 'Administrateur', desc: 'Accès complet et gestion des utilisateurs' },
}

function RoleBadge({ role }: { role: Role | 'superadmin' }) {
  // superadmin AKILI : hors des rôles attribuables, mais affiché tel quel
  const c = role === 'superadmin' ? { label: 'Super Admin' } : (ROLE_CONFIG[role] ?? ROLE_CONFIG.viewer)
  return (
    <span className="badge-termine">{c.label}</span>
  )
}

interface UserFormData {
  first_name: string; last_name: string; email: string
  password: string; role: Role
}

const emptyForm: UserFormData = {
  first_name: '', last_name: '', email: '', password: '', role: 'viewer'
}

export default function AdminUsers() {
  const { isAdmin } = useRole()
  const { user: me } = useAuth()
  const queryClient = useQueryClient()

  const [showForm, setShowForm]       = useState(false)
  const [editingUser, setEditingUser] = useState<any>(null)
  const [form, setForm]               = useState<UserFormData>(emptyForm)
  const [loading, setLoading]         = useState(false)

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: async () => (await adminAPI.getUsers()).data,
    enabled: isAdmin,
  })

  if (!isAdmin) {
    return (
      <div className="p-8 flex flex-col items-center justify-center gap-3 py-20">
        <Lock size={24} strokeWidth={1.5} className="text-neutral-400" aria-hidden />
        <p className="text-sm font-medium text-neutral-700">Accès réservé aux administrateurs</p>
      </div>
    )
  }

  const set = (field: keyof UserFormData, val: string) =>
    setForm(prev => ({ ...prev, [field]: val }))

  const openCreate = () => {
    setEditingUser(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const openEdit = (u: any) => {
    setEditingUser(u)
    setForm({ first_name: u.first_name, last_name: u.last_name, email: u.email, password: '', role: u.role })
    setShowForm(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      if (editingUser) {
        const payload: any = { first_name: form.first_name, last_name: form.last_name, role: form.role }
        if (form.password) payload.password = form.password
        await adminAPI.updateUser(editingUser.id, payload)
        toast.success('Utilisateur mis à jour')
      } else {
        await adminAPI.createUser(form)
        toast.success('Utilisateur créé')
      }
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
      setShowForm(false)
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  const toggleActive = async (u: any) => {
    if (u.id === me?.id) {
      toast.error('Vous ne pouvez pas désactiver votre propre compte')
      return
    }
    try {
      await adminAPI.updateUser(u.id, { is_active: !u.is_active })
      toast.success(u.is_active ? 'Compte désactivé' : 'Compte activé')
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    } catch {
      toast.error('Erreur')
    }
  }

  const inputCls = 'input-field'
  const labelCls = 'block text-xs font-medium mb-1 font-sans'

  return (
    <div>
      <PageHeader
        title="Gestion des utilisateurs"
        subtitle={`${users.length} compte(s), accès et rôles`}
        actions={
          <button onClick={openCreate} className="btn-primary">
            <Plus size={16} strokeWidth={1.5} aria-hidden /> Nouvel utilisateur
          </button>
        }
      />

      {/* Légende des rôles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        {(Object.entries(ROLE_CONFIG) as [Role, typeof ROLE_CONFIG[Role]][]).map(([role, c]) => (
          <div key={role} className="card p-3 flex items-start gap-3"
           >
            <RoleBadge role={role} />
            <p className="text-xs leading-relaxed" style={{ color: '#6B6B6B' }}>{c.desc}</p>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner size={28} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['Utilisateur', 'Email', 'Rôle', 'Statut', 'Actions'].map(h => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.map((u: any) => (
                  <tr key={u.id} className="table-row-hover">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="rounded-full flex items-center justify-center text-white bg-black text-xs font-semibold flex-shrink-0"
                          style={{ width: '28px', height: '28px' }}>
                          {u.first_name?.charAt(0)?.toUpperCase() || '?'}
                        </div>
                        <span className="font-medium" style={{ color: '#111111' }}>
                          {u.first_name} {u.last_name}
                          {u.id === me?.id && (
                            <span className="ml-1 text-xs" style={{ color: '#6B6B6B' }}>(vous)</span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3" style={{ color: '#6B6B6B' }}>{u.email}</td>
                    <td className="px-4 py-3"><RoleBadge role={u.role} /></td>
                    <td className="px-4 py-3">
                      <span className={u.is_active ? 'badge-actif' : 'badge-termine'}>
                        {u.is_active ? 'Actif' : 'Inactif'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <button onClick={() => openEdit(u)}
                          className="text-sm font-medium" style={{ color: '#756400' }}>
                          Modifier
                        </button>
                        {u.id !== me?.id && (
                          <button onClick={() => toggleActive(u)}
                            className={u.is_active ? 'btn-danger' : 'btn-ghost'}>
                            {u.is_active ? 'Désactiver' : 'Activer'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Form modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
          onClick={() => setShowForm(false)}>
          <div className="bg-white rounded shadow-xl w-full max-w-md p-6"
            onClick={e => e.stopPropagation()}>
            <h2 className="section-title mb-5">
              {editingUser ? 'Modifier l\'utilisateur' : 'Nouvel utilisateur'}
            </h2>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls} style={{ color: '#2B2B2B' }}>Prénom *</label>
                  <input required value={form.first_name} onChange={e => set('first_name', e.target.value)}
                    className={inputCls} placeholder="Jean" />
                </div>
                <div>
                  <label className={labelCls} style={{ color: '#2B2B2B' }}>Nom *</label>
                  <input required value={form.last_name} onChange={e => set('last_name', e.target.value)}
                    className={inputCls} placeholder="Dupont" />
                </div>
              </div>
              {!editingUser && (
                <div>
                  <label className={labelCls} style={{ color: '#2B2B2B' }}>Email *</label>
                  <input required type="email" value={form.email} onChange={e => set('email', e.target.value)}
                    className={inputCls} placeholder="jean@exemple.com" />
                </div>
              )}
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>
                  Mot de passe {editingUser ? '(laisser vide = inchangé)' : '*'}
                </label>
                <input type="password" required={!editingUser} value={form.password}
                  onChange={e => set('password', e.target.value)}
                  className={inputCls}
                  placeholder={editingUser ? '••••••••' : 'Min. 8 caractères'} />
              </div>
              <div>
                <label className={labelCls} style={{ color: '#2B2B2B' }}>Rôle *</label>
                <select value={form.role} onChange={e => set('role', e.target.value as Role)}
                  disabled={editingUser?.id === me?.id}
                  className={inputCls}>
                  {(Object.entries(ROLE_CONFIG) as [Role, typeof ROLE_CONFIG[Role]][]).map(([role, c]) => (
                    <option key={role} value={role}>{c.label} — {c.desc}</option>
                  ))}
                </select>
                {editingUser?.id === me?.id && (
                  <p className="text-xs mt-1" style={{ color: '#6B6B6B' }}>
                    Vous ne pouvez pas modifier votre propre rôle
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)}
                  className="btn-secondary">
                  Annuler
                </button>
                <button type="submit" disabled={loading}
                  className="btn-primary">
                  {loading ? '…' : editingUser ? 'Mettre à jour' : 'Créer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
