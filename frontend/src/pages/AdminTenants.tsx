import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { tenantsAPI, adminAPI, clientLogosAPI, connecteurAPI } from '../services/api'
import { useLogoClient } from '../hooks/useLogoClient'
import { useRole } from '../hooks/useRole'
import PennylaneClients from '../components/PennylaneClients'
import ClientsPilot from '../components/ClientsPilot'
import ConnecteurClaude from '../components/ConnecteurClaude'
import { Landmark, Users, Building2, Lock, Plus, Download } from 'lucide-react'
import { PageHeader, KpiTile, EmptyState, Spinner, fmtNombre } from '../components/ui'

// ─── Types ───────────────────────────────────────────────────────────────────
interface Tenant {
  id: number
  name: string
  slug: string
  is_active: boolean
  nb_users: number
  nb_sci: number
  created_at: string
  logo_present?: boolean
  logo_maj?: string | null
  connecteur_claude?: 'eteint' | 'cabinet' | 'client'
}

// Vignette du logo du client, ou son initiale s'il n'en a pas
function LogoClient({ tenant }: { tenant: Tenant }) {
  const url = useLogoClient(tenant.logo_present ? tenant.id : null, tenant.logo_maj ?? null)
  return url
    ? <img src={url} alt={`Logo ${tenant.name}`} className="h-8 w-8 shrink-0 rounded-sm object-contain" />
    : <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold flex-shrink-0 bg-black font-heading">{tenant.name.charAt(0).toUpperCase()}</div>
}

// Interrupteur du connecteur Claude : éteint, cabinet seul, ou le client aussi.
// Éteindre coupe toutes les connexions déjà établies.
function ChoixConnecteur({ tenant, onDone }: { tenant: Tenant; onDone: () => void }) {
  const change = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const mode = e.target.value as 'eteint' | 'cabinet' | 'client'
    if (mode === 'eteint' && !window.confirm(`Éteindre le connecteur Claude pour ${tenant.name} ? Toutes les connexions existantes seront coupées.`)) return
    try { await connecteurAPI.setMode(tenant.id, mode); toast.success('Connecteur Claude mis à jour'); onDone() }
    catch (err: any) { toast.error(err?.response?.data?.error || 'Modification refusée') }
  }
  return (
    <select value={tenant.connecteur_claude ?? 'eteint'} onChange={change} aria-label={`Connecteur Claude pour ${tenant.name}`}
      className="border border-neutral-300 rounded-sm px-2 py-1 text-sm font-sans bg-white">
      <option value="eteint">Éteint</option>
      <option value="cabinet">Cabinet seul</option>
      <option value="client">Cabinet et client</option>
    </select>
  )
}

// Téléverser (PNG, JPEG, WebP ; 1 Mo au plus) ou retirer le logo d'un client
function ChoixLogo({ tenant, onDone }: { tenant: Tenant; onDone: () => void }) {
  const choisir = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > 1_000_000) { toast.error('Logo trop lourd (1 Mo au plus)'); return }
    const lecteur = new FileReader()
    lecteur.onload = async () => {
      try { await clientLogosAPI.put(tenant.id, String(lecteur.result)); toast.success('Logo enregistré'); onDone() }
      catch (err: any) { toast.error(err?.response?.data?.error || 'Logo refusé') }
    }
    lecteur.readAsDataURL(f)
  }
  return (
    <>
      <label className="link-gold cursor-pointer text-sm font-sans">
        {tenant.logo_present ? 'Changer le logo' : 'Ajouter un logo'}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={choisir} />
      </label>
      {tenant.logo_present && (
        <button className="btn-ghost text-sm font-sans" onClick={async () => { await clientLogosAPI.remove(tenant.id); onDone() }}>Retirer</button>
      )}
    </>
  )
}

interface TenantForm {
  name: string
  slug: string
}

interface AdminForm {
  first_name: string
  last_name: string
  email: string
  password: string
}

const emptyTenantForm: TenantForm = { name: '', slug: '' }
const emptyAdminForm: AdminForm   = { first_name: '', last_name: '', email: '', password: '' }

// ─── Helpers ─────────────────────────────────────────────────────────────────
function slugify(str: string) {
  return str.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={active ? 'badge-actif' : 'badge-termine'}>
      {active ? 'Actif' : 'Inactif'}
    </span>
  )
}

// ─── Page principale ─────────────────────────────────────────────────────────
export default function AdminTenants() {
  const { isSuperAdmin } = useRole()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [showForm, setShowForm]         = useState(false)
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null)
  const [form, setForm]                 = useState<TenantForm>(emptyTenantForm)
  const [adminForm, setAdminForm]       = useState<AdminForm>(emptyAdminForm)
  const [withAdmin, setWithAdmin]       = useState(true)
  const [loading, setLoading]           = useState(false)
  const [showPennylane, setShowPennylane] = useState(false)
  const [showPilot, setShowPilot] = useState(false)

  const { data: tenants = [], isLoading } = useQuery<Tenant[]>({
    queryKey: ['tenants'],
    queryFn:  async () => (await tenantsAPI.getAll()).data,
    enabled:  isSuperAdmin,
  })

  if (!isSuperAdmin) {
    return (
      <EmptyState icon={Lock} title="Accès réservé au Super Admin" />
    )
  }

  const setF = (field: keyof TenantForm, val: string) =>
    setForm(prev => ({ ...prev, [field]: val }))

  const setA = (field: keyof AdminForm, val: string) =>
    setAdminForm(prev => ({ ...prev, [field]: val }))

  const openCreate = () => {
    setEditingTenant(null)
    setForm(emptyTenantForm)
    setAdminForm(emptyAdminForm)
    setWithAdmin(true)
    setShowForm(true)
  }

  const openEdit = (t: Tenant) => {
    setEditingTenant(t)
    setForm({ name: t.name, slug: t.slug })
    setWithAdmin(false)
    setShowForm(true)
  }

  const handleNameChange = (val: string) => {
    setForm(prev => ({
      name: val,
      slug: editingTenant ? prev.slug : slugify(val),
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.slug.trim()) {
      toast.error('Nom et identifiant requis')
      return
    }
    setLoading(true)
    try {
      if (editingTenant) {
        await tenantsAPI.update(editingTenant.id, { name: form.name, is_active: editingTenant.is_active })
        toast.success('Client mis à jour')
      } else {
        // 1. Créer le tenant
        const tenantRes = await tenantsAPI.create({ name: form.name, slug: form.slug })
        const newTenantId = tenantRes.data.id
        toast.success(`Client "${form.name}" créé`)

        // 2. Optionnel : créer l'admin du tenant
        if (withAdmin && adminForm.email && adminForm.password) {
          await adminAPI.createUser({
            ...adminForm,
            role: 'admin',
            tenant_id: newTenantId,
          })
          toast.success(`Admin ${adminForm.email} créé`)
        }
      }
      queryClient.invalidateQueries({ queryKey: ['tenants'] })
      setShowForm(false)
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  const toggleActive = async (t: Tenant) => {
    try {
      await tenantsAPI.update(t.id, { is_active: !t.is_active })
      toast.success(t.is_active ? 'Client désactivé' : 'Client activé')
      queryClient.invalidateQueries({ queryKey: ['tenants'] })
    } catch {
      toast.error('Erreur')
    }
  }

  const inputCls = 'input-field'
  const labelCls = 'block text-xs font-medium mb-1 text-neutral-700'

  const totalUsers = tenants.reduce((s, t) => s + Number(t.nb_users), 0)
  const totalScis  = tenants.reduce((s, t) => s + Number(t.nb_sci), 0)

  return (
    <div>
      <PageHeader
        title="Gestion des clients"
        subtitle={`${fmtNombre(tenants.length)} client(s), isolation multi-client`}
        actions={<>
          <button onClick={() => setShowPilot(true)} className="btn-secondary">
            <Download size={16} strokeWidth={1.5} aria-hidden /> Importer un client du cabinet
          </button>
          <button onClick={() => setShowPennylane(true)} className="btn-secondary">
            <Download size={16} strokeWidth={1.5} aria-hidden /> Importer depuis Pennylane
          </button>
          <button onClick={openCreate} className="btn-primary">
            <Plus size={16} strokeWidth={1.5} aria-hidden /> Nouveau client
          </button>
        </>}
      />

      {/* Indicateurs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <KpiTile label="Clients" value={fmtNombre(tenants.length)} icon={Landmark} />
        <KpiTile label="Utilisateurs" value={fmtNombre(totalUsers)} icon={Users} />
        <KpiTile label="Sociétés (SCI)" value={fmtNombre(totalScis)} icon={Building2} />
      </div>

      {/* Tableau */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-16"><Spinner size={28} /></div>
        ) : tenants.length === 0 ? (
          <EmptyState title="Aucun client" hint="Créez le premier avec « Nouveau client »." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-akili">
              <thead>
                <tr>
                  {['Client', 'Identifiant', 'Utilisateurs', 'Sociétés', 'Statut', 'Connecteur Claude', 'Actions'].map(h => (
                    <th key={h} className={h === 'Utilisateurs' || h === 'Sociétés' ? 'num' : ''}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tenants.map(t => (
                  <tr key={t.id} className="table-row-hover">
                    <td>
                      <div className="flex items-center gap-2">
                        <LogoClient tenant={t} />
                        <span className="font-medium text-neutral-900">{t.name}</span>
                      </div>
                    </td>
                    <td>
                      <code className="text-xs px-1.5 py-0.5 rounded-sm bg-neutral-100 text-neutral-600">{t.slug}</code>
                    </td>
                    <td className="num">
                      <button
                        onClick={() => navigate('/admin/utilisateurs', { state: { filterTenant: t.id } })}
                        className="link-gold text-sm font-sans">
                        {fmtNombre(t.nb_users)} utilisateur{Number(t.nb_users) !== 1 ? 's' : ''}
                      </button>
                    </td>
                    <td className="num text-neutral-500">
                      {fmtNombre(t.nb_sci)} société{Number(t.nb_sci) !== 1 ? 's' : ''}
                    </td>
                    <td><StatusBadge active={t.is_active} /></td>
                    <td>
                      <div className="flex flex-col items-start gap-1">
                        <ChoixConnecteur tenant={t} onDone={() => queryClient.invalidateQueries()} />
                        <ConnecteurClaude tenantId={t.id} />
                      </div>
                    </td>
                    <td>
                      <div className="flex items-center gap-3">
                        <button onClick={() => openEdit(t)} className="link-gold text-sm font-sans">Modifier</button>
                        <ChoixLogo tenant={t} onDone={() => queryClient.invalidateQueries()} />
                        {t.is_active
                          ? <button onClick={() => toggleActive(t)} className="btn-danger font-sans">Désactiver</button>
                          : <button onClick={() => toggleActive(t)} className="btn-ghost font-sans">Activer</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ClientsPilot open={showPilot} onClose={() => setShowPilot(false)} />
      <PennylaneClients open={showPennylane} onClose={() => setShowPennylane(false)} tenants={tenants} />

      {/* Modal create / edit */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
          onClick={() => setShowForm(false)}>
          <div className="bg-white rounded border border-neutral-200 shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}>

            <h2 className="section-title mb-5">
              {editingTenant ? `Modifier "${editingTenant.name}"` : 'Nouveau client'}
            </h2>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Nom */}
              <div>
                <label className={labelCls}>Nom du client *</label>
                <input
                  required
                  value={form.name}
                  onChange={e => handleNameChange(e.target.value)}
                  className={inputCls}
                  placeholder="Société de Gestion XYZ" />
              </div>

              {/* Slug (uniquement à la création) */}
              {!editingTenant && (
                <div>
                  <label className={labelCls}>Identifiant unique *</label>
                  <input
                    required
                    value={form.slug}
                    onChange={e => setF('slug', slugify(e.target.value))}
                    className={inputCls}
                    placeholder="client-xyz" />
                  <p className="text-xs mt-1 text-neutral-500">
                    Généré automatiquement, ne peut pas être modifié après création
                  </p>
                </div>
              )}

              {/* Compte admin (création uniquement) */}
              {!editingTenant && (
                <div className="rounded border border-neutral-200 bg-akili-ivory p-4">
                  <label className="flex items-center gap-2 cursor-pointer mb-3">
                    <input type="checkbox" checked={withAdmin} onChange={e => setWithAdmin(e.target.checked)} />
                    <span className="text-xs font-semibold uppercase tracking-wide font-heading text-neutral-500">
                      Créer un administrateur pour ce client
                    </span>
                  </label>

                  {withAdmin && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelCls}>Prénom</label>
                          <input value={adminForm.first_name} onChange={e => setA('first_name', e.target.value)}
                            className={inputCls} placeholder="Marie" />
                        </div>
                        <div>
                          <label className={labelCls}>Nom</label>
                          <input value={adminForm.last_name} onChange={e => setA('last_name', e.target.value)}
                            className={inputCls} placeholder="Martin" />
                        </div>
                      </div>
                      <div>
                        <label className={labelCls}>Email admin</label>
                        <input type="email" value={adminForm.email} onChange={e => setA('email', e.target.value)}
                          className={inputCls} placeholder="admin@client.fr" />
                      </div>
                      <div>
                        <label className={labelCls}>Mot de passe (min. 8 car.)</label>
                        <input type="password" value={adminForm.password} onChange={e => setA('password', e.target.value)}
                          className={inputCls} placeholder="••••••••" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)}
                  className="btn-secondary">
                  Annuler
                </button>
                <button type="submit" disabled={loading}
                  className="btn-primary">
                  {loading ? '…' : editingTenant ? 'Mettre à jour' : 'Créer le client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
