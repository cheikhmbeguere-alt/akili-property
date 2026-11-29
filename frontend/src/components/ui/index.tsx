import type { ReactNode, ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'

export * from './format'

/** En-tête de page uniforme : filet or, titre, sous-titre, action à droite. */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        <span className="filet-or mb-3" aria-hidden />
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  )
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: LucideIcon }
export function Button({ variant = 'secondary', icon: Icon, className = '', children, ...rest }: BtnProps) {
  const cls = { primary: 'btn-primary', secondary: 'btn-secondary', ghost: 'btn-ghost', danger: 'btn-danger' }[variant]
  return (
    <button className={`${cls} ${className}`} {...rest}>
      {Icon && <Icon size={16} strokeWidth={1.5} aria-hidden />}
      {children}
    </button>
  )
}

export function Card({ title, actions, children, className = '', padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          {title && <h2 className="section-title">{title}</h2>}
          {actions}
        </div>
      )}
      <div className={padded ? 'px-5 pb-5' : ''}>{children}</div>
    </section>
  )
}

export type Statut = 'succes' | 'info' | 'attention' | 'erreur' | 'na'
const STATUT_CLS: Record<Statut, string> = {
  succes: 'badge-actif', info: 'badge-info', attention: 'badge-vacant', erreur: 'badge-erreur', na: 'badge-termine',
}
export function StatusBadge({ statut, children }: { statut: Statut; children: ReactNode }) {
  return <span className={STATUT_CLS[statut]}>{children}</span>
}

/** Tuile indicateur : fond blanc, bordure fine, chiffre noir. */
export function KpiTile({ label, value, hint, icon: Icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500 font-heading">{label}</p>
        {Icon && <Icon size={18} strokeWidth={1.5} className="text-neutral-700 shrink-0" aria-hidden />}
      </div>
      <p className="mt-2 text-2xl font-semibold text-neutral-900 tabular-nums font-heading whitespace-nowrap">{value}</p>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
  )
}

export function EmptyState({ title, hint, icon: Icon }: { title: ReactNode; hint?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="py-10 text-center">
      {Icon && <Icon size={24} strokeWidth={1.5} className="mx-auto mb-3 text-neutral-400" aria-hidden />}
      <p className="text-sm font-medium text-neutral-700">{title}</p>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
  )
}

export function Spinner({ size = 24 }: { size?: number }) {
  return (
    <span className="inline-block animate-spin rounded-full border-2 border-neutral-200"
      style={{ width: size, height: size, borderTopColor: '#AF9500' }} aria-label="Chargement" />
  )
}
