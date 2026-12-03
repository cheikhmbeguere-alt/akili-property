import { Fragment, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { cadastreAPI } from '../services/api'

// Biens d'une SCI proposés depuis le cadastre (fichier DGFiP des locaux des
// personnes morales) : un immeuble par adresse, un lot par local. Surface et
// type restent à compléter. Charte AKILI, sans emoji.

interface Lot { ref: string; code: string; nom: string; etage: number | null; existant: boolean }
interface Immeuble {
  ref: string
  nom: string
  adresse: string
  parcelles: string[]
  lots: Lot[]
  existant: { id: number; code: string; lie: boolean } | null
  a_creer: number
}
interface Propositions {
  sci: { id: number; code: string; nom: string }
  siren: string | null
  millesime: number | null
  immeubles: Immeuble[]
  message: string | null
}

function Pastille({ texte, fond, children }: { texte: string; fond: string; children: React.ReactNode }) {
  return <span className="inline-block whitespace-nowrap rounded-[2px] px-2 py-0.5 text-xs font-medium" style={{ color: texte, backgroundColor: fond }}>{children}</span>
}

function etatImmeuble(i: Immeuble) {
  if (i.a_creer === 0) return <Pastille texte="#6B6B6B" fond="#F2F2F2">Déjà créé</Pastille>
  if (!i.existant) return <Pastille texte="#1F5FA8" fond="#E2EBF6">À créer</Pastille>
  return <Pastille texte="#B26A00" fond="#FBEBD6">À compléter</Pastille>
}

export default function CadastreBiens({ sciList, sciInitiale, onClose }: {
  sciList: any[]
  sciInitiale: number | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const scis = useMemo(() => [...sciList].sort((a, b) => String(a.name).localeCompare(String(b.name), 'fr')), [sciList])
  const [sciId, setSciId] = useState<number | null>(sciInitiale ?? scis[0]?.id ?? null)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [ouverts, setOuverts] = useState<Set<string>>(new Set())
  const [enCours, setEnCours] = useState(false)
  const [bilan, setBilan] = useState<string | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)

  const props = useQuery<Propositions>({
    queryKey: ['cadastre', sciId],
    queryFn: () => cadastreAPI.propositions(sciId!).then(r => r.data),
    enabled: sciId != null,
    retry: false,
  })

  // Par défaut : tout ce qui reste à créer est coché.
  useEffect(() => {
    setSelection(new Set((props.data?.immeubles ?? []).filter(i => i.a_creer > 0).map(i => i.ref)))
  }, [props.data])

  useEffect(() => {
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape' && !enCours) onClose() }
    window.addEventListener('keydown', echap)
    return () => window.removeEventListener('keydown', echap)
  }, [enCours, onClose])

  const immeubles = props.data?.immeubles ?? []
  const choisis = immeubles.filter(i => selection.has(i.ref))
  const nbImmeubles = choisis.filter(i => !i.existant).length
  const nbLots = choisis.reduce((n, i) => n + i.lots.filter(l => !l.existant).length, 0)
  const selectionnables = immeubles.filter(i => i.a_creer > 0)
  const toutCoche = selectionnables.length > 0 && selectionnables.every(i => selection.has(i.ref))

  const basculer = (ref: string) => setSelection(s => { const n = new Set(s); n.has(ref) ? n.delete(ref) : n.add(ref); return n })
  const deplier = (ref: string) => setOuverts(s => { const n = new Set(s); n.has(ref) ? n.delete(ref) : n.add(ref); return n })

  const creer = async () => {
    if (!sciId || choisis.length === 0) return
    setErreur(null); setBilan(null); setEnCours(true)
    try {
      const r = await cadastreAPI.creer(sciId, choisis.map(i => i.ref))
      const b = r.data
      setBilan(`${b.immeubles_crees} immeuble(s) créé(s)${b.immeubles_lies ? `, ${b.immeubles_lies} rattaché(s)` : ''}, ${b.lots_crees} lot(s) créé(s). Complétez maintenant leurs surfaces et types.`)
      queryClient.invalidateQueries({ queryKey: ['cadastre', sciId] })
      queryClient.invalidateQueries({ queryKey: ['immeubles'] })
      queryClient.invalidateQueries({ queryKey: ['lots'] })
    } catch (e: any) {
      setErreur(e?.response?.data?.error || 'La création a échoué.')
    } finally {
      setEnCours(false)
    }
  }

  const champ = 'rounded-[2px] border border-[#E5E5E5] bg-white px-3 py-2 text-sm text-[#111111] outline-none focus:border-[#AF9500]'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !enCours && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-[4px] bg-white font-['Inter',sans-serif] text-[#111111] shadow-xl"
        onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="cadastre-titre">

        <div className="flex items-start justify-between gap-4 border-b border-[#E5E5E5] px-6 py-4">
          <div>
            <h2 id="cadastre-titre" className="font-['Poppins',sans-serif] text-lg font-semibold text-[#000]">Biens depuis le cadastre</h2>
            <p className="mt-0.5 text-sm text-[#6B6B6B]">
              Locaux dont la société est propriétaire selon la DGFiP{props.data?.millesime ? ` (fichier ${props.data.millesime})` : ''} : un immeuble par adresse, un lot par local. Surfaces et types restent à compléter.
            </p>
          </div>
          <button onClick={onClose} disabled={enCours} className="shrink-0 rounded-[2px] px-2 py-1 text-sm text-[#6B6B6B] hover:text-[#111111]">Fermer</button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-[#E5E5E5] bg-[#F8F5EC] px-6 py-3">
          <label htmlFor="cadastre-sci" className="text-sm font-medium">SCI</label>
          <select id="cadastre-sci" value={sciId ?? ''} onChange={e => { setSciId(Number(e.target.value)); setBilan(null); setErreur(null) }} className={`${champ} min-w-[280px]`}>
            {scis.map(s => <option key={s.id} value={s.id}>{s.name}{s.siret ? '' : ' (sans SIRET)'}</option>)}
          </select>
          {props.data?.siren && <span className="text-xs text-[#6B6B6B]">SIREN {props.data.siren.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3')}</span>}
        </div>

        <div className="flex-1 overflow-auto">
          {bilan && (
            <div className="m-4 rounded-[2px] border-l-4 border-[#2E7D4F] bg-[#E3F1E8] px-4 py-3 text-sm">{bilan}</div>
          )}
          {props.isLoading ? (
            <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Lecture du cadastre…</p>
          ) : props.error ? (
            <p className="m-6 text-sm text-[#B3261E]">{(props.error as any)?.response?.data?.error || 'Lecture du cadastre impossible.'}</p>
          ) : immeubles.length === 0 ? (
            <p className="mx-auto max-w-md px-6 py-16 text-center text-sm text-[#6B6B6B]">{props.data?.message || 'Aucun local trouvé.'}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-[#E5E5E5] text-left text-xs uppercase tracking-wide text-[#6B6B6B]">
                  <th className="w-10 px-4 py-2">
                    <input type="checkbox" checked={toutCoche} disabled={selectionnables.length === 0} className="accent-[#AF9500]" aria-label="Tout sélectionner"
                      onChange={() => setSelection(toutCoche ? new Set() : new Set(selectionnables.map(i => i.ref)))} />
                  </th>
                  <th className="px-3 py-2 font-semibold">Immeuble</th>
                  <th className="px-3 py-2 font-semibold">Parcelle</th>
                  <th className="px-3 py-2 text-right font-semibold">Lots</th>
                  <th className="px-3 py-2 font-semibold">État</th>
                </tr>
              </thead>
              <tbody>
                {immeubles.map(i => {
                  const nouveaux = i.lots.filter(l => !l.existant).length
                  const ouvert = ouverts.has(i.ref)
                  return (
                    <Fragment key={i.ref}>
                      <tr className="border-b border-[#E5E5E5] align-top hover:bg-[#FBF8EC]">
                        <td className="px-4 py-2.5">
                          <input type="checkbox" checked={selection.has(i.ref)} disabled={i.a_creer === 0} onChange={() => basculer(i.ref)}
                            className="accent-[#AF9500]" aria-label={`Sélectionner ${i.nom}`} />
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium">{i.nom}</p>
                          <p className="text-xs text-[#6B6B6B]">{i.adresse}{i.existant ? ` · ${i.existant.code}` : ''}</p>
                        </td>
                        <td className="px-3 py-2.5 text-[#6B6B6B]">{i.parcelles.join(', ')}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          <button onClick={() => deplier(i.ref)} className="text-[#756400] underline underline-offset-2" aria-expanded={ouvert}>
                            {i.lots.length}{nouveaux && nouveaux < i.lots.length ? ` (${nouveaux} nouveaux)` : ''}
                          </button>
                        </td>
                        <td className="px-3 py-2.5">{etatImmeuble(i)}</td>
                      </tr>
                      {ouvert && (
                        <tr className="border-b border-[#E5E5E5] bg-[#F8F5EC]">
                          <td />
                          <td colSpan={4} className="px-3 py-2">
                            <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                              {i.lots.map(l => (
                                <li key={l.ref} className={`text-xs ${l.existant ? 'text-[#A3A3A3]' : 'text-[#111111]'}`}>
                                  <span className="font-mono">{l.code}</span> · {l.nom}{l.existant ? ' (déjà créé)' : ''}
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {immeubles.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E5E5] px-6 py-4">
          <span className="text-sm text-[#6B6B6B]">
            {choisis.length === 0 ? 'Aucun immeuble sélectionné' : <>
              <span className="font-semibold text-[#111111]">{nbImmeubles} immeuble(s) et {nbLots} lot(s)</span> à créer
            </>}
          </span>
          <button onClick={creer} disabled={enCours || choisis.length === 0}
            className="ml-auto rounded-[2px] bg-[#AF9500] px-4 py-2 text-sm font-semibold text-[#000] hover:bg-[#947E00] disabled:cursor-not-allowed disabled:opacity-40">
            {enCours ? 'Création…' : 'Créer les biens'}
          </button>
          {erreur && <p className="w-full text-right text-sm text-[#B3261E]">{erreur}</p>}
        </div>
        )}
      </div>
    </div>
  )
}
