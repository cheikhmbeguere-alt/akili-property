import { useState, useRef, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useRole } from '../hooks/useRole'
import { authAPI, tenantsAPI } from '../services/api'
import { useQuery } from '@tanstack/react-query'
import { useSci } from '../context/SciContext'
import { useLogoClient } from '../hooks/useLogoClient'
import toast from 'react-hot-toast'
import {
  LayoutDashboard, Building2, CreditCard, Lock, Scale, AlertTriangle, TrendingUp, Bell,
  FileText, Receipt, Download, Users, Landmark, History, KeyRound, LogOut, MoreHorizontal, Menu, Plug,
  type LucideIcon,
} from 'lucide-react'

// ─── Logo officiel (charte AKILI, fichier non recomposé) ─────────────────────
// Logo AKILI PROPERTY (fichier fourni, recadré sans retouche) : fond clair uniquement
function AkiliLogo({ height = 28 }: { height?: number }) {
  return <img src="/brand/akili-property-logo.png" alt="AKILI Property" style={{ height, width: 'auto', maxWidth: '100%' }} />
}

// ─── Modal changement de mot de passe ─────────────────────────────────────────
function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext]       = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)

  const inputCls = 'input-field'
  const labelCls = 'block text-xs font-semibold mb-1'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (next !== confirm) { toast.error('Les mots de passe ne correspondent pas'); return }
    if (next.length < 8)  { toast.error('Minimum 8 caractères'); return }
    setLoading(true)
    try {
      await authAPI.changePassword(current, next)
      toast.success('Mot de passe modifié')
      onClose()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Erreur')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }} onClick={onClose}>
      <div className="bg-white rounded shadow-xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
        <h2 className="text-base font-bold mb-5" style={{ color: '#111111' }}>Changer le mot de passe</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          {[
            { label: 'Mot de passe actuel', val: current, set: setCurrent },
            { label: 'Nouveau mot de passe', val: next, set: setNext, hint: 'Min. 8 caractères' },
            { label: 'Confirmer le nouveau', val: confirm, set: setConfirm },
          ].map(({ label, val, set, hint }) => (
            <div key={label}>
              <label className={labelCls} style={{ color: '#2B2B2B' }}>{label} *</label>
              <input type="password" required value={val} onChange={e => set(e.target.value)}
                className={inputCls} placeholder={hint || '••••••••'} />
            </div>
          ))}
          {confirm && next !== confirm && (
            <p className="text-xs" style={{ color: '#B3261E' }}>Les mots de passe ne correspondent pas</p>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose}
              className="btn-secondary">Annuler</button>
            <button type="submit" disabled={loading}
              className="btn-primary">
              {loading ? '…' : 'Modifier'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ─── Structure navigation ──────────────────────────────────────────────────────
const NAV_GROUPS: { label: string; items: { path: string; label: string; icon: LucideIcon }[] }[] = [
  {
    label: 'Principal',
    items: [
      { path: '/',              label: 'Tableau de bord', icon: LayoutDashboard },
      { path: '/etat-locatif', label: 'État Locatif',    icon: Building2 },
    ],
  },
  {
    label: 'Finances',
    items: [
      { path: '/encaissements',     label: 'Encaissements',   icon: CreditCard },
      { path: '/depot-garantie',           label: 'Dépôts Garantie',    icon: Lock },
      { path: '/regularisation-charges',   label: 'Régul. Charges',     icon: Scale },
      { path: '/impayes',           label: 'Impayés',         icon: AlertTriangle },
      { path: '/indexations',       label: 'Indexation',      icon: TrendingUp },
      { path: '/alertes',           label: 'Alertes',         icon: Bell },
    ],
  },
  {
    label: 'Rapports',
    items: [
      { path: '/quittances',            label: 'Documents',     icon: FileText },
      { path: '/compte-rendu-gestion',  label: 'Compte Rendu',  icon: Receipt },
    ],
  },
]

const ADMIN_ITEMS: { path: string; label: string; icon: LucideIcon; superadminOnly?: boolean }[] = [
  { path: '/import-global',      label: 'Import données', icon: Download },
  { path: '/admin/utilisateurs', label: 'Utilisateurs',   icon: Users },
  { path: '/admin/cabinets',     label: 'Clients',        icon: Landmark, superadminOnly: true },
  { path: '/admin/audit',        label: 'Journal d\'audit', icon: History, superadminOnly: true },
]

// ─── Layout ────────────────────────────────────────────────────────────────────
export default function Layout({ children }: { children: React.ReactNode }) {
  const location = useLocation()
  const { user, logout } = useAuth()
  const { isAdmin, isSuperAdmin, role } = useRole()

  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen]   = useState(false)
  const [showPwModal, setShowPwModal]   = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const { sciList, selectedSciId, setSelectedSciId, selectedClientId, setSelectedClientId } = useSci()
  // Filtre « Client » : superadmin seulement (les autres rôles n'ont qu'un client)
  const { data: clients = [] } = useQuery<any[]>({
    queryKey: ['tenants-filtre'],
    queryFn: () => tenantsAPI.getAll().then(r => r.data),
    enabled: isSuperAdmin,
    staleTime: 5 * 60_000,
  })
  // Logo du client affiché : celui choisi dans le filtre (superadmin), sinon le sien
  const clientAffiche = isSuperAdmin ? selectedClientId : (user?.tenantId ?? null)
  const clientInfo = clients.find((c: any) => c.id === clientAffiche)
  const logoClient = useLogoClient(clientAffiche, clientInfo?.logo_maj ?? null)

  const isActive = (path: string) => location.pathname === path

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node))
        setUserMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Fermer sidebar mobile sur navigation
  useEffect(() => { setSidebarOpen(false) }, [location.pathname])

  const ROLE_LABEL: Record<string, string> = {
    viewer: 'Lecteur', editor: 'Éditeur', admin: 'Administrateur', superadmin: 'Super Admin',
  }

  const initials = [user?.firstName, user?.lastName]
    .filter(Boolean).map(s => s!.charAt(0).toUpperCase()).join('') || 'U'

  const NavItem = ({ path, label, icon: Icon }: { path: string; label: string; icon: LucideIcon }) => {
    const active = isActive(path)
    return (
      <Link
        to={path}
        className={`relative flex items-center gap-3 mx-2 px-3 py-2 text-sm no-underline transition-colors rounded-sm ${
          active ? 'bg-akili-ivory text-black font-semibold' : 'text-neutral-600 font-medium hover:bg-neutral-100 hover:text-black'}`}>
        {active && <span className="absolute left-0 top-1 bottom-1 w-[3px] bg-akili-gold" aria-hidden />}
        <Icon size={18} strokeWidth={1.5} className={active ? 'text-akili-gold' : 'text-neutral-700'} aria-hidden />
        <span>{label}</span>
      </Link>
    )
  }

  const GroupLabel = ({ children }: { children: React.ReactNode }) => (
    <p className="px-5 pt-3 pb-1 text-[10px] font-semibold uppercase font-heading text-neutral-500"
      style={{ letterSpacing: '0.18em' }}>{children}</p>
  )

  // ── Contenu sidebar ──
  const SidebarContent = () => (
    <>
      {/* Logo */}
      <div className="flex flex-col px-5 pt-5 pb-4 border-b border-neutral-200">
        <Link to="/" className="flex flex-col gap-1.5 no-underline" onClick={() => setSidebarOpen(false)}>
          <AkiliLogo height={28} />
        </Link>
        {/* Logo du client : se tait s'il n'y en a pas */}
        {logoClient && (
          <div className="mt-3 flex items-center gap-2 border-t border-neutral-100 pt-3">
            <img src={logoClient} alt={clientInfo?.name ? `Logo ${clientInfo.name}` : 'Logo du client'}
              className="max-h-10 max-w-[140px] object-contain" />
          </div>
        )}

        {/* Sélecteur de client (superadmin) */}
        {isSuperAdmin && clients.filter((c: any) => Number(c.nb_sci) > 0).length > 1 && (
          <div className="mt-4">
            <label htmlFor="filtre-client" className="block text-[10px] font-semibold uppercase font-heading text-neutral-500 mb-1" style={{ letterSpacing: '0.12em' }}>
              Client
            </label>
            <select id="filtre-client"
              value={selectedClientId ?? ''}
              onChange={e => setSelectedClientId(e.target.value ? Number(e.target.value) : null)}
              className="w-full text-xs font-medium border border-neutral-300 rounded-sm px-2 py-1.5 outline-none bg-white text-neutral-900 focus:border-akili-gold">
              <option value="">Tous les clients</option>
              {clients.filter((c: any) => Number(c.nb_sci) > 0).sort((a: any, b: any) => String(a.name).localeCompare(String(b.name), 'fr')).map((c: any) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        {/* Sélecteur de société */}
        {sciList.length > 0 && (
          <div className="mt-4">
            <label className="block text-[10px] font-semibold uppercase font-heading text-neutral-500 mb-1" style={{ letterSpacing: '0.12em' }}>
              Société
            </label>
            {sciList.length === 1 ? (
              <div className="px-2.5 py-1.5 text-xs font-medium text-neutral-900 border border-neutral-200 rounded-sm truncate">
                {sciList[0].name}
              </div>
            ) : (
              <select
                value={selectedSciId ?? ''}
                onChange={e => setSelectedSciId(e.target.value ? Number(e.target.value) : null)}
                className="w-full text-xs font-medium border border-neutral-300 rounded-sm px-2 py-1.5 outline-none bg-white text-neutral-900 focus:border-akili-gold">
                <option value="">Toutes les sociétés</option>
                {isSuperAdmin && !selectedClientId
                  // Tous les clients : sociétés regroupées par client
                  ? Object.entries(sciList.reduce((g: Record<string, typeof sciList>, s) => {
                      const k = s.tenant_name || 'Sans client'; (g[k] ||= []).push(s); return g
                    }, {})).sort(([a], [b]) => a.localeCompare(b, 'fr')).map(([client, liste]) => (
                      <optgroup key={client} label={client}>
                        {liste.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </optgroup>
                    ))
                  : sciList.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Groupes de navigation */}
      <nav className="flex-1 overflow-y-auto py-2">
        {NAV_GROUPS.map(group => (
          <div key={group.label} className="mb-1">
            <GroupLabel>{group.label}</GroupLabel>
            {group.items.map(item => <NavItem key={item.path} {...item} />)}
          </div>
        ))}

        {isAdmin && (
          <div className="mb-1">
            <GroupLabel>Administration</GroupLabel>
            {ADMIN_ITEMS.filter(item => !item.superadminOnly || isSuperAdmin).map(item => (
              <NavItem key={item.path} path={item.path} label={item.label} icon={item.icon} />
            ))}
          </div>
        )}
      </nav>

      {/* Utilisateur */}
      <div className="border-t border-neutral-200" ref={userMenuRef}>
        <button
          onClick={() => setUserMenuOpen(o => !o)}
          className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-neutral-100 transition-colors"
          style={{ outline: 'none' }}>
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold bg-black flex-shrink-0 font-heading">
            {initials}
          </div>
          <div className="flex-1 text-left min-w-0">
            <p className="text-xs font-semibold truncate text-neutral-900">
              {user?.firstName} {user?.lastName}
            </p>
            <p className="text-xs truncate text-neutral-500 font-sans font-normal">{ROLE_LABEL[role] ?? role}</p>
          </div>
          <MoreHorizontal size={16} strokeWidth={1.5} className="text-neutral-500" aria-hidden />
        </button>

        {userMenuOpen && (
          <div className="mx-3 mb-3 border border-neutral-200 bg-white rounded-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200">
              <p className="text-xs font-medium text-neutral-900 break-all">{user?.email}</p>
              <span className="badge-termine mt-1">{ROLE_LABEL[role] ?? role}</span>
            </div>
            <button onClick={() => { setUserMenuOpen(false); setShowPwModal(true) }}
              className="w-full flex items-center gap-2 text-left px-4 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 transition-colors">
              <KeyRound size={14} strokeWidth={1.5} aria-hidden /> Changer le mot de passe
            </button>
            <Link to="/applications-connectees" onClick={() => { setUserMenuOpen(false); setSidebarOpen(false) }}
              className="w-full flex items-center gap-2 text-left px-4 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 transition-colors no-underline">
              <Plug size={14} strokeWidth={1.5} aria-hidden /> Applications connectées
            </Link>
            <div className="border-t border-neutral-200" />
            <button onClick={() => { setUserMenuOpen(false); logout() }}
              className="w-full flex items-center gap-2 text-left px-4 py-2.5 text-xs font-medium hover:bg-neutral-100 transition-colors"
              style={{ color: '#B3261E' }}>
              <LogOut size={14} strokeWidth={1.5} aria-hidden /> Déconnexion
            </button>
          </div>
        )}
      </div>
    </>
  )

  return (
    <div className="min-h-screen flex bg-white">

      {/* ── Barre latérale (bureau) ── */}
      <aside className="hidden sm:flex flex-col fixed left-0 top-0 h-full bg-white border-r border-neutral-200 z-40"
        style={{ width: '232px' }}>
        <SidebarContent />
      </aside>

      {/* ── Barre latérale (mobile) ── */}
      {sidebarOpen && (
        <>
          <div className="sm:hidden fixed inset-0 z-40" style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
            onClick={() => setSidebarOpen(false)} />
          <aside className="sm:hidden fixed left-0 top-0 h-full bg-white border-r border-neutral-200 z-50 flex flex-col"
            style={{ width: '232px' }}>
            <SidebarContent />
          </aside>
        </>
      )}

      {/* ── Contenu principal ── */}
      <div className="sm:ml-[232px] flex flex-col flex-1 min-w-0 min-h-screen">

        {/* Barre du haut (mobile) */}
        <header className="sm:hidden sticky top-0 z-30 bg-white border-b border-neutral-200 flex items-center justify-between px-4 h-12">
          <button onClick={() => setSidebarOpen(true)} className="p-2 text-neutral-700" aria-label="Menu">
            <Menu size={20} strokeWidth={1.5} />
          </button>
          <Link to="/" className="no-underline"><AkiliLogo height={18} /></Link>
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold bg-black">
            {initials}
          </div>
        </header>

        {/* Conteneur unique de toutes les pages : même largeur, mêmes marges */}
        <main className="flex-1 w-full px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto w-full max-w-page">
            {children}
          </div>
        </main>
      </div>

      {/* ── Modal mot de passe ── */}
      {showPwModal && <ChangePasswordModal onClose={() => setShowPwModal(false)} />}

    </div>
  )
}
