// Formats français (charte AKILI) : virgule décimale, espace insécable fine,
// montants « 3 150,00 € », pourcentages « 6,4 % », dates « jj/mm/aaaa ».
const nb = (min: number, max: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: min, maximumFractionDigits: max })

export function fmtNombre(v: number | string | null | undefined, decimales = 0): string {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return '–'
  return nb(decimales, decimales).format(n)
}

export function fmtMontant(v: number | string | null | undefined, decimales = 2): string {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return '–'
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(n)
}

export function fmtPourcent(v: number | string | null | undefined, decimales = 1): string {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return '–'
  return `${nb(decimales, decimales).format(n)} %`
}

export function fmtSurface(v: number | string | null | undefined): string {
  return `${fmtNombre(v, 0)} m²`
}

export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return '–'
  const d = typeof v === 'string' ? new Date(v) : v
  if (Number.isNaN(d.getTime())) return '–'
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Graduations d'axes recharts : « 16 000 » sans couper la ligne. */
export const fmtAxe = (v: number) => nb(0, 0).format(v)
