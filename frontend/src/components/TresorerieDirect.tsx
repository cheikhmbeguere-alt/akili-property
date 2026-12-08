import { Fragment, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Card, fmtMontant as fmtBrut } from './ui'

// L'espace fine insécable (U+202F) du format français n'existe pas dans la
// graisse semi-bold de la police : « 48210,55 ». Espace insécable classique.
const fmtMontant = (v: number) => fmtBrut(v).replace(/\u202F/g, '\u00A0')

// Bloc « Trésorerie » de l'accueil, dans l'esprit Pennylane / Qonto :
// un solde total en tête, puis un tableau où chaque société est UNE ligne
// (son solde est son total) et où ses comptes ne s'affichent qu'au dépliage,
// en retrait et en plus discret. Pas de sous-totaux intercalés.

interface Compte { id: number | string; name: string; balance: number; iban: string | null }
interface Flux { month: string; income: number; expenses: number }
export interface SocieteTresorerie {
  sci_id: number
  sci_name: string
  total_balance: number
  accounts: Compte[]
  monthly_flow?: Flux[]
}

const ROUGE = '#B3261E'
const couleur = (v: number) => (v < 0 ? ROUGE : undefined)

function ibanCourt(iban: string | null): string | null {
  if (!iban) return null
  const net = iban.replace(/\s/g, '')
  return `${net.slice(0, 4)} •••• ${net.slice(-4)}`
}

function fluxDuMois(s: SocieteTresorerie, mois: string) {
  const f = (s.monthly_flow || []).find(x => x.month === mois)
  return { entrees: f?.income ?? 0, sorties: f?.expenses ?? 0 }
}

export default function TresorerieDirect({ societes }: { societes: SocieteTresorerie[] }) {
  const mois = new Date().toISOString().slice(0, 7)
  const libelleMois = new Date().toLocaleDateString('fr-FR', { month: 'long' })
  const [ouvertes, setOuvertes] = useState<Set<number>>(
    () => new Set(societes.length === 1 ? [societes[0].sci_id] : []),
  )

  const lignes = [...societes].sort((a, b) => a.sci_name.localeCompare(b.sci_name, 'fr'))
  const total = lignes.reduce((s, x) => s + (x.total_balance || 0), 0)
  const nbComptes = lignes.reduce((s, x) => s + (x.accounts?.length || 0), 0)
  const decouverts = lignes.flatMap(x => x.accounts || []).filter(c => c.balance < 0).length
  const flux = lignes.map(x => fluxDuMois(x, mois))
  const entrees = flux.reduce((s, f) => s + f.entrees, 0)
  const sorties = flux.reduce((s, f) => s + f.sorties, 0)

  const basculer = (id: number) => setOuvertes(prev => {
    const n = new Set(prev)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })
  const toutOuvert = ouvertes.size === lignes.length
  const basculerTout = () => setOuvertes(toutOuvert ? new Set() : new Set(lignes.map(x => x.sci_id)))

  return (
    <Card className="mb-6" padded={false} title="Trésorerie"
      actions={<span className="text-xs text-neutral-500">Soldes bancaires Pennylane, en direct</span>}>

      {/* En-tête : le chiffre qui compte, puis le mois en cours */}
      <div className="px-5 pb-5 flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="text-[11px] font-semibold uppercase text-neutral-500" style={{ letterSpacing: '0.08em' }}>Solde total</div>
          <div className="text-3xl font-semibold font-heading tabular-nums mt-1" style={{ color: couleur(total) ?? '#111111' }}>
            {fmtMontant(total)}
          </div>
          <div className="text-xs text-neutral-500 mt-1">
            {lignes.length} société{lignes.length > 1 ? 's' : ''} · {nbComptes} compte{nbComptes > 1 ? 's' : ''}
            {decouverts > 0 && (
              <span style={{ color: ROUGE }}> · {decouverts} compte{decouverts > 1 ? 's' : ''} à découvert</span>
            )}
          </div>
        </div>
        <div className="flex gap-8">
          <div>
            <div className="text-[11px] uppercase text-neutral-500" style={{ letterSpacing: '0.08em' }}>Entrées en {libelleMois}</div>
            <div className="text-base font-semibold tabular-nums mt-1">+{fmtMontant(entrees)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-neutral-500" style={{ letterSpacing: '0.08em' }}>Sorties en {libelleMois}</div>
            <div className="text-base font-semibold tabular-nums mt-1">−{fmtMontant(sorties)}</div>
          </div>
        </div>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="border-y border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-500" style={{ letterSpacing: '0.06em' }}>
            <th className="text-left font-medium px-5 py-2">
              <button type="button" onClick={basculerTout} className="uppercase hover:text-neutral-900">
                Société {lignes.length > 1 && <span className="normal-case text-neutral-400 ml-1">({toutOuvert ? 'tout replier' : 'tout déplier'})</span>}
              </button>
            </th>
            <th className="text-right font-medium px-3 py-2 hidden md:table-cell">Entrées du mois</th>
            <th className="text-right font-medium px-3 py-2 hidden md:table-cell">Sorties du mois</th>
            <th className="text-right font-medium px-5 py-2">Solde</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((s, i) => {
            const ouverte = ouvertes.has(s.sci_id)
            const f = flux[i]
            const comptes = s.accounts || []
            return (
              <Fragment key={s.sci_id}>
                <tr onClick={() => basculer(s.sci_id)}
                  className="border-b border-neutral-200 cursor-pointer hover:bg-neutral-50 transition-colors">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <ChevronRight size={14} className="text-neutral-400 transition-transform shrink-0"
                        style={{ transform: ouverte ? 'rotate(90deg)' : undefined }} />
                      <span className="font-medium text-neutral-900">{s.sci_name}</span>
                      <span className="text-xs text-neutral-400">{comptes.length} compte{comptes.length > 1 ? 's' : ''}</span>
                      {s.total_balance < 0 && (
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-sm"
                          style={{ color: ROUGE, background: '#FBEAE9', letterSpacing: '0.04em' }}>Découvert</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-neutral-600 hidden md:table-cell">
                    {f.entrees ? `+${fmtMontant(f.entrees)}` : '—'}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-neutral-600 hidden md:table-cell">
                    {f.sorties ? `−${fmtMontant(f.sorties)}` : '—'}
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums font-semibold" style={{ color: couleur(s.total_balance) ?? '#111111' }}>
                    {fmtMontant(s.total_balance || 0)}
                  </td>
                </tr>
                {ouverte && comptes.map(c => (
                  <tr key={c.id} className="border-b border-neutral-100 bg-neutral-50/60">
                    <td className="py-2 pr-5" style={{ paddingLeft: '3.25rem' }}>
                      <div className="text-[13px] text-neutral-700">{c.name}</div>
                      {ibanCourt(c.iban) && <div className="text-[11px] text-neutral-400 font-mono">{ibanCourt(c.iban)}</div>}
                    </td>
                    <td className="hidden md:table-cell" />
                    <td className="hidden md:table-cell" />
                    <td className="px-5 py-2 text-right tabular-nums text-[13px]" style={{ color: couleur(c.balance) ?? '#2B2B2B' }}>
                      {fmtMontant(c.balance)}
                    </td>
                  </tr>
                ))}
              </Fragment>
            )
          })}
        </tbody>
        {lignes.length > 1 && (
          <tfoot>
            <tr className="border-t-2 border-neutral-900">
              <td className="px-5 py-3 font-semibold text-neutral-900">Total</td>
              <td className="px-3 py-3 text-right tabular-nums font-medium hidden md:table-cell">{entrees ? `+${fmtMontant(entrees)}` : '—'}</td>
              <td className="px-3 py-3 text-right tabular-nums font-medium hidden md:table-cell">{sorties ? `−${fmtMontant(sorties)}` : '—'}</td>
              <td className="px-5 py-3 text-right tabular-nums font-semibold" style={{ color: couleur(total) ?? '#111111' }}>{fmtMontant(total)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </Card>
  )
}
