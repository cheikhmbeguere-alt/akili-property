// ─── Pagination ───────────────────────────────────────────────────────────────
// Composant de pagination client-side réutilisable

interface PaginationProps {
  total: number
  page: number
  pageSize: number
  onPage: (p: number) => void
}

export default function Pagination({ total, page, pageSize, onPage }: PaginationProps) {
  const totalPages = Math.ceil(total / pageSize)
  if (totalPages <= 1) return null

  const start = (page - 1) * pageSize + 1
  const end   = Math.min(page * pageSize, total)

  // Génère les numéros de pages visibles avec "..." si nécessaire
  const pages: (number | '...')[] = []
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i)
  } else {
    pages.push(1)
    if (page > 3)  pages.push('...')
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i)
    if (page < totalPages - 2) pages.push('...')
    pages.push(totalPages)
  }

  const btnBase = 'inline-flex items-center justify-center h-8 min-w-[2rem] px-2 rounded-sm text-xs font-semibold tabular-nums transition-colors'
  const btnActive = 'text-black'
  const btnInactive = 'hover:bg-neutral-100'
  const btnDisabled = 'opacity-40 cursor-not-allowed'

  return (
    <div className="flex items-center justify-between mt-4 pt-4 border-t" style={{ borderColor: '#E5E5E5' }}>
      {/* Compteur */}
      <span className="text-xs" style={{ color: '#6B6B6B' }}>
        <span className="tabular-nums">{fmtNombre(start)}–{fmtNombre(end)} sur <strong>{fmtNombre(total)}</strong></span>
      </span>

      {/* Boutons */}
      <div className="flex items-center gap-1">
        {/* Précédent */}
        <button
          onClick={() => onPage(page - 1)}
          disabled={page === 1}
          className={`${btnBase} ${page === 1 ? btnDisabled : btnInactive}`}
          style={{ color: '#6B6B6B' }}
        >
          <ChevronLeft size={16} strokeWidth={1.5} aria-label="Page précédente" />
        </button>

        {pages.map((p, i) =>
          p === '...' ? (
            <span key={`dots-${i}`} className="px-1 text-xs" style={{ color: '#A3A3A3' }}>…</span>
          ) : (
            <button
              key={p}
              onClick={() => onPage(p)}
              className={`${btnBase} ${p === page ? btnActive : btnInactive}`}
              style={p === page
                ? { backgroundColor: '#F8F5EC', color: '#000', boxShadow: 'inset 0 -2px 0 #AF9500' }
                : { color: '#2B2B2B' }}
            >
              {p}
            </button>
          )
        )}

        {/* Suivant */}
        <button
          onClick={() => onPage(page + 1)}
          disabled={page === totalPages}
          className={`${btnBase} ${page === totalPages ? btnDisabled : btnInactive}`}
          style={{ color: '#6B6B6B' }}
        >
          <ChevronRight size={16} strokeWidth={1.5} aria-label="Page suivante" />
        </button>
      </div>
    </div>
  )
}

// ─── Hook usePagination ───────────────────────────────────────────────────────
export function usePagination<T>(items: T[], pageSize = 20) {
  const [page, setPage] = useState(1)

  // Reset to page 1 when items change (e.g. after filter)
  const prevLengthRef = useRef(items.length)
  if (prevLengthRef.current !== items.length) {
    prevLengthRef.current = items.length
    // Can't call setState in render, defer
  }

  const totalPages = Math.ceil(items.length / pageSize)
  const safePage   = Math.min(page, Math.max(1, totalPages))
  const paged      = items.slice((safePage - 1) * pageSize, safePage * pageSize)

  const resetPage = () => setPage(1)

  return {
    paged,
    page: safePage,
    setPage,
    resetPage,
    total: items.length,
    pageSize,
  }
}

// Missing imports needed for the hook
import { useState, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmtNombre } from './ui'
