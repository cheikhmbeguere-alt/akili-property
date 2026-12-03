import { fmtMontant } from './ui'
import type { ImmeubleCarte } from './Patrimoine3D'

// Fiche d'un immeuble au survol (carte et maquette 3D). Charte AKILI.

const TYPES: Record<string, [string, string]> = {
  bureau: ['bureau', 'bureaux'],
  commerce: ['commerce', 'commerces'],
  appartement: ['appartement', 'appartements'],
  maison: ['maison', 'maisons'],
  parking: ['parking', 'parkings'],
  cave: ['cave', 'caves'],
  entrepot: ['entrepôt', 'entrepôts'],
  atelier: ['atelier', 'ateliers'],
  autre: ['autre', 'autres'],
}

export function libelleTypes(types: Record<string, number>): { connus: string; aPreciser: number } {
  const connus = Object.entries(types)
    .filter(([t]) => t !== 'a_preciser')
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${n} ${(TYPES[t] ?? [t, t])[n > 1 ? 1 : 0]}`)
    .join(' · ')
  return { connus, aPreciser: types.a_preciser ?? 0 }
}

export default function FicheImmeuble({ imm, gauche, haut }: { imm: ImmeubleCarte; gauche: number; haut: number }) {
  const { connus, aPreciser } = libelleTypes(imm.types ?? {})
  return (
    <div className="pointer-events-none absolute z-20 w-72 rounded-[2px] border-l-[3px] border-[#AF9500] bg-white px-4 py-3 font-['Inter',sans-serif] text-sm text-[#111111] shadow-xl"
      style={{ left: gauche, top: haut }}>
      <p className="font-['Poppins',sans-serif] font-semibold">{imm.nom}</p>
      <p className="text-xs text-[#6B6B6B]">{[imm.code_postal, imm.ville].filter(Boolean).join(' ')}{imm.scis ? ` · ${imm.scis}` : ''}</p>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <span className="text-[#6B6B6B]">Occupation</span>
        <span className="text-right tabular-nums">{imm.nb_loues} / {imm.nb_lots} lot{imm.nb_lots > 1 ? 's' : ''}</span>
        <span className="text-[#6B6B6B]">Loyer HT / mois</span>
        <span className="text-right tabular-nums">{fmtMontant(imm.loyer_mensuel, 0)}</span>
      </div>
      {(connus || aPreciser > 0) && (
        <p className="mt-2 text-xs">
          {connus && <span className="text-[#111111]">{connus}</span>}
          {connus && aPreciser > 0 && <span className="text-[#6B6B6B]"> · </span>}
          {aPreciser > 0 && <span className="text-[#6B6B6B]">{aPreciser} type{aPreciser > 1 ? 's' : ''} à préciser</span>}
        </p>
      )}
      {(imm.nb_impayes > 0 || imm.nb_fins_proches > 0) && (
        <div className="mt-2 space-y-1 text-xs">
          {imm.nb_impayes > 0 && <p className="rounded-[2px] bg-[#F8E3E1] px-2 py-0.5 text-[#B3261E]">{imm.nb_impayes > 1 ? `${imm.nb_impayes} baux` : '1 bail'} en impayé</p>}
          {imm.nb_fins_proches > 0 && <p className="rounded-[2px] bg-[#FBEBD6] px-2 py-0.5 text-[#B26A00]">{imm.nb_fins_proches} fin{imm.nb_fins_proches > 1 ? 's' : ''} de bail sous 6 mois</p>}
        </div>
      )}
      <p className="mt-2 text-xs font-medium text-[#756400]">Cliquer pour l'état locatif</p>
    </div>
  )
}
