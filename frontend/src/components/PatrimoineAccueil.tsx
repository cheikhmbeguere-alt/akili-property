import { useMemo, useState } from 'react'
import Patrimoine3D, { villeDe, type ImmeubleCarte } from './Patrimoine3D'
import PatrimoineCarte, { type Ville } from './PatrimoineCarte'

// Accueil : le patrimoine du client, sur une vraie carte (par défaut) ou en
// maquette 3D. Bascule en haut à droite, villes en bas à gauche. Charte AKILI.

type Vue = 'carte' | 'maquette'
const CLE_VUE = 'akili_accueil_vue'

const lireVue = (): Vue => {
  try { return localStorage.getItem(CLE_VUE) === 'maquette' ? 'maquette' : 'carte' } catch { return 'carte' }
}

export default function PatrimoineAccueil({ immeubles }: { immeubles: ImmeubleCarte[] }) {
  const [vue, setVue] = useState<Vue>(lireVue)
  const [ville, setVille] = useState<string | null>(null)

  const places = immeubles.filter(i => i.latitude != null && i.longitude != null)
  const villes: Ville[] = useMemo(() => {
    const m = new Map<string, ImmeubleCarte[]>()
    places.forEach(i => { const v = villeDe(i.ville); m.set(v, [...(m.get(v) ?? []), i]) })
    return [...m.entries()].map(([nom, liste]) => ({ nom, immeubles: liste })).sort((a, b) => b.immeubles.length - a.immeubles.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [immeubles])
  // Par défaut : la ville qui compte le plus d'immeubles (vue de rue plutôt que de pays)
  const villeActive = ville === '' ? null : ville ?? villes[0]?.nom ?? null

  if (places.length === 0) return null

  const choisirVue = (v: Vue) => { setVue(v); try { localStorage.setItem(CLE_VUE, v) } catch { /* sans stockage */ } }
  const sansPosition = immeubles.length - places.length
  const totalLots = places.reduce((s, i) => s + i.nb_lots, 0)
  const totalLoues = places.reduce((s, i) => s + i.nb_loues, 0)
  const bouton = (actif: boolean) =>
    `rounded-[2px] px-3 py-1.5 text-xs font-semibold transition-colors ${actif ? 'bg-[#AF9500] text-black' : 'text-[#CFCFCF] hover:text-white'}`

  return (
    <section className="relative mb-6 h-[480px] overflow-hidden rounded-[4px] bg-black md:h-[540px]" aria-label="Votre patrimoine">
      {vue === 'carte'
        ? <PatrimoineCarte immeubles={places} villes={villes} ville={villeActive} />
        : <Patrimoine3D immeubles={places} />}

      {/* En-tête (voile pour rester lisible sur la carte) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/85 to-transparent" />
      <div className="pointer-events-none absolute left-6 top-5">
        <div className="mb-2 h-[3px] w-12 bg-[#AF9500]" />
        <p className="font-['Poppins',sans-serif] text-[11px] font-semibold uppercase tracking-[0.18em] text-[#AF9500]">Votre patrimoine</p>
        <p className="mt-1 font-['Poppins',sans-serif] text-xl font-semibold text-white">
          {places.length} immeuble{places.length > 1 ? 's' : ''} · {villes.length} ville{villes.length > 1 ? 's' : ''}
        </p>
        <p className="mt-0.5 font-['Inter',sans-serif] text-sm text-[#A3A3A3]">
          {totalLoues} lot{totalLoues > 1 ? 's' : ''} loué{totalLoues > 1 ? 's' : ''} sur {totalLots}
          {sansPosition > 0 && <> · {sansPosition} immeuble{sansPosition > 1 ? 's' : ''} sans adresse localisable</>}
        </p>
      </div>

      {/* Bascule carte / maquette */}
      <div className="absolute right-6 top-5 flex gap-1 rounded-[2px] border border-[#2B2B2B] bg-black/80 p-1 font-['Inter',sans-serif]" role="tablist" aria-label="Affichage">
        <button role="tab" aria-selected={vue === 'carte'} className={bouton(vue === 'carte')} onClick={() => choisirVue('carte')}>Carte</button>
        <button role="tab" aria-selected={vue === 'maquette'} className={bouton(vue === 'maquette')} onClick={() => choisirVue('maquette')}>Maquette 3D</button>
      </div>

      {/* Légende */}
      <div className="pointer-events-none absolute right-6 top-[68px] hidden flex-col items-start gap-1.5 rounded-[2px] bg-black/70 px-3 py-2 font-['Inter',sans-serif] text-xs text-[#CFCFCF] md:flex">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'conic-gradient(#AF9500 240deg, #4A4A4A 0deg)' }} />
          {vue === 'carte' ? 'Part louée (anneau)' : 'Part louée'}
        </span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[1px] bg-[#4A4A4A]" />Vacant</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-[#B3261E]" />Impayé</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-[#B26A00]" />Fin de bail sous 6 mois</span>
      </div>

      {/* Villes (carte) */}
      {vue === 'carte' && villes.length > 0 && (
        // S'arrête avant la mention des sources (en bas à droite) ; défile si les villes sont nombreuses
        <div className="sans-barre absolute bottom-4 left-6 right-[250px] flex gap-1.5 overflow-x-auto whitespace-nowrap pr-8 font-['Inter',sans-serif] [mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]">
          {villes.length > 1 && (
            <button className={`${bouton(villeActive === null)} shrink-0 border border-[#2B2B2B] ${villeActive === null ? '' : 'bg-black/80'}`} onClick={() => setVille('')}>Toutes</button>
          )}
          {villes.map(v => (
            <button key={v.nom} className={`${bouton(villeActive === v.nom)} shrink-0 border border-[#2B2B2B] ${villeActive === v.nom ? '' : 'bg-black/80'}`} onClick={() => setVille(v.nom)}>
              {v.nom} <span className="font-normal opacity-80">{v.immeubles.length}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
