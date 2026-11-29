import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { pennylaneCabinetAPI } from '../services/api'

// Import des clients depuis le portefeuille Pennylane du cabinet (superadmin).
// Charte AKILI : noir, or #AF9500 en accent seulement (#756400 pour du texte
// sur fond clair), Poppins pour les titres, Inter pour le texte, sans emoji.

interface SocieteCabinet {
  pennylane_id: string
  nom: string
  siren: string | null
  siret: string | null
  adresse: string | null
  code_naf: string | null
  immobilier: boolean
  raisons: string[]
  balance_analysee: boolean
  rattachement: { sci_id: number; sci_code: string; sci_nom: string; tenant_id: number | null; tenant_nom: string | null } | null
}

interface ResultatRattachement {
  pennylane_id: string
  nom?: string
  statut: 'creee' | 'deja_rattachee' | 'autre_client' | 'introuvable' | 'erreur'
  sci_code?: string
  message: string
}

interface Props {
  open: boolean
  onClose: () => void
  tenants: { id: number; name: string }[]
}

const NOUVEAU = 'nouveau'
const LOT_ANALYSE = 8
const nombre = (n: number) => new Intl.NumberFormat('fr-FR').format(n)
const formatSiren = (s: string | null) => (s ? s.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3') : '')

const STATUTS: Record<ResultatRattachement['statut'], { libelle: string; texte: string; fond: string }> = {
  creee:          { libelle: 'Créée',         texte: '#2E7D4F', fond: '#E3F1E8' },
  deja_rattachee: { libelle: 'Déjà présente', texte: '#6B6B6B', fond: '#F8F5EC' },
  autre_client:   { libelle: 'Autre client',  texte: '#B26A00', fond: '#FBEBD6' },
  introuvable:    { libelle: 'Introuvable',   texte: '#B3261E', fond: '#F8E3E1' },
  erreur:         { libelle: 'Erreur',        texte: '#B3261E', fond: '#F8E3E1' },
}

function Pastille({ texte, fond, children }: { texte: string; fond: string; children: React.ReactNode }) {
  return (
    <span className="inline-block whitespace-nowrap rounded-[2px] px-2 py-0.5 text-xs font-medium"
      style={{ color: texte, backgroundColor: fond }}>
      {children}
    </span>
  )
}

function messageErreur(err: any): { message: string; jetonAbsent: boolean } {
  const data = err?.response?.data
  return {
    message: data?.error || 'Pennylane est injoignable pour le moment.',
    jetonAbsent: data?.code === 'JETON_ABSENT',
  }
}

export default function PennylaneClients({ open, onClose, tenants }: Props) {
  const queryClient = useQueryClient()
  const [recherche, setRecherche] = useState('')
  const [immoSeulement, setImmoSeulement] = useState(true)
  const [nonRattacheesSeulement, setNonRattacheesSeulement] = useState(false)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [cible, setCible] = useState<string>(NOUVEAU)
  const [nouveauNom, setNouveauNom] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [analyse, setAnalyse] = useState<{ fait: number; total: number } | null>(null)
  const [erreurAnalyse, setErreurAnalyse] = useState<string | null>(null)
  const [resultat, setResultat] = useState<{ client: string; cree: boolean; lignes: ResultatRattachement[] } | null>(null)
  const [erreurRattachement, setErreurRattachement] = useState<string | null>(null)

  const { data: societes = [], isLoading, error, refetch, isFetching } = useQuery<SocieteCabinet[]>({
    queryKey: ['pennylane-cabinet-societes'],
    queryFn: async () => (await pennylaneCabinetAPI.getSocietes()).data,
    enabled: open,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    const qChiffres = q.replace(/\s/g, '')
    return societes.filter(s => {
      if (immoSeulement && !s.immobilier) return false
      if (nonRattacheesSeulement && s.rattachement) return false
      if (!q) return true
      return s.nom.toLowerCase().includes(q)
        || (!!qChiffres && /^\d+$/.test(qChiffres) && (s.siren ?? '').includes(qChiffres))
        || (s.adresse ?? '').toLowerCase().includes(q)
    })
  }, [societes, recherche, immoSeulement, nonRattacheesSeulement])

  const aAnalyser = useMemo(
    () => societes.filter(s => !s.immobilier && !s.balance_analysee && !s.rattachement).map(s => s.pennylane_id),
    [societes],
  )

  if (!open) return null

  const nbImmo = societes.filter(s => s.immobilier).length
  const selectionnables = visibles.filter(s => !s.rattachement)
  const toutCoche = selectionnables.length > 0 && selectionnables.every(s => selection.has(s.pennylane_id))

  const basculer = (id: string) => setSelection(prev => {
    const n = new Set(prev)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })
  const basculerTout = () => setSelection(prev => {
    const n = new Set(prev)
    if (toutCoche) selectionnables.forEach(s => n.delete(s.pennylane_id))
    else selectionnables.forEach(s => n.add(s.pennylane_id))
    return n
  })

  // Lecture des balances par petits lots : chaque appel reste court, et une
  // société en échec n'arrête pas les autres.
  const analyserBalances = async () => {
    setErreurAnalyse(null)
    const ids = [...aAnalyser]
    setAnalyse({ fait: 0, total: ids.length })
    const echecs: string[] = []
    try {
      for (let i = 0; i < ids.length; i += LOT_ANALYSE) {
        const lot = ids.slice(i, i + LOT_ANALYSE)
        const r = await pennylaneCabinetAPI.analyser(lot)
        const parId = new Map<string, any>(r.data.map((x: any) => [x.pennylane_id, x]))
        queryClient.setQueryData<SocieteCabinet[]>(['pennylane-cabinet-societes'], old => (old ?? []).map(s => {
          const x = parId.get(s.pennylane_id)
          if (!x) return s
          if (x.erreur) { echecs.push(s.nom); return s }
          return { ...s, balance_analysee: true, immobilier: s.immobilier || x.immobilier, raisons: [...s.raisons, ...x.raisons] }
        }))
        setAnalyse({ fait: Math.min(i + lot.length, ids.length), total: ids.length })
      }
      if (echecs.length) setErreurAnalyse(`Balance illisible pour ${nombre(echecs.length)} société(s) : ${echecs.slice(0, 5).join(', ')}${echecs.length > 5 ? '…' : ''}`)
    } catch (err) {
      setErreurAnalyse(messageErreur(err).message)
    } finally {
      setAnalyse(null)
    }
  }

  const rattacher = async () => {
    setErreurRattachement(null)
    if (selection.size === 0) return
    if (cible === NOUVEAU && !nouveauNom.trim()) {
      setErreurRattachement('Saisissez le nom du nouveau client.')
      return
    }
    setEnCours(true)
    try {
      const r = await pennylaneCabinetAPI.rattacher({
        ...(cible === NOUVEAU ? { nouveauClientNom: nouveauNom.trim() } : { tenantId: Number(cible) }),
        societes: [...selection],
      })
      setResultat({ client: r.data.tenant.name, cree: r.data.tenant.cree, lignes: r.data.resultats })
      setSelection(new Set())
      if (cible === NOUVEAU) { setCible(String(r.data.tenant.id)); setNouveauNom('') }
      queryClient.invalidateQueries({ queryKey: ['tenants'] })
      refetch()
    } catch (err) {
      setErreurRattachement(messageErreur(err).message)
    } finally {
      setEnCours(false)
    }
  }

  const fermer = () => { setResultat(null); setErreurRattachement(null); onClose() }
  const erreurListe = error ? messageErreur(error) : null

  const champ = 'rounded-[2px] border border-[#E5E5E5] bg-white px-3 py-2 text-sm text-[#111111] outline-none focus:border-[#AF9500]'
  const boutonSecondaire = 'rounded-[2px] border border-[#111111] bg-white px-3 py-2 text-sm font-medium text-[#111111] hover:bg-[#F8F5EC] disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={fermer}>
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col rounded-[4px] bg-white font-['Inter',sans-serif] text-[#111111] shadow-xl"
        onClick={e => e.stopPropagation()}>

        {/* En-tête */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E5E5] px-6 py-4">
          <div>
            <h2 className="font-['Poppins',sans-serif] text-lg font-semibold text-[#000]">Importer depuis Pennylane</h2>
            <p className="mt-0.5 text-sm text-[#6B6B6B]">
              Sociétés du portefeuille du cabinet. Rattachez-les à un client : une SCI est créée pour chacune, le client complète ensuite immeubles, lots et baux.
            </p>
          </div>
          <button onClick={fermer} className="shrink-0 rounded-[2px] px-2 py-1 text-sm text-[#6B6B6B] hover:text-[#111111]" aria-label="Fermer">
            Fermer
          </button>
        </div>

        {erreurListe ? (
          <div className="m-6 rounded-[2px] border-l-4 px-4 py-3 text-sm"
            style={erreurListe.jetonAbsent
              ? { borderColor: '#B26A00', backgroundColor: '#FBEBD6', color: '#111111' }
              : { borderColor: '#B3261E', backgroundColor: '#F8E3E1', color: '#111111' }}>
            <p className="font-semibold" style={{ color: erreurListe.jetonAbsent ? '#B26A00' : '#B3261E' }}>
              {erreurListe.jetonAbsent ? 'Connexion Pennylane cabinet non configurée' : 'Pennylane a refusé la lecture du portefeuille'}
            </p>
            <p className="mt-1">{erreurListe.message}</p>
            <button onClick={() => refetch()} className={`${boutonSecondaire} mt-3`}>Réessayer</button>
          </div>
        ) : (
          <>
            {/* Filtres */}
            <div className="flex flex-wrap items-center gap-3 border-b border-[#E5E5E5] bg-[#F8F5EC] px-6 py-3">
              <input value={recherche} onChange={e => setRecherche(e.target.value)}
                placeholder="Rechercher un nom, un SIREN, une ville" className={`${champ} w-72`} />
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={immoSeulement} onChange={e => setImmoSeulement(e.target.checked)} className="accent-[#AF9500]" />
                Immobilier seulement
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={nonRattacheesSeulement} onChange={e => setNonRattacheesSeulement(e.target.checked)} className="accent-[#AF9500]" />
                Non rattachées seulement
              </label>
              <div className="ml-auto flex items-center gap-2">
                <button onClick={analyserBalances} disabled={!!analyse || aAnalyser.length === 0 || isLoading} className={boutonSecondaire}
                  title="Lit la balance Pennylane des sociétés non détectées (comptes 211, 213, 214, loyers)">
                  {analyse
                    ? `Analyse ${nombre(analyse.fait)} / ${nombre(analyse.total)}`
                    : `Analyser les balances (${nombre(aAnalyser.length)})`}
                </button>
                <button onClick={() => pennylaneCabinetAPI.getSocietes(true).then(r => queryClient.setQueryData(['pennylane-cabinet-societes'], r.data)).catch(() => refetch())}
                  disabled={isFetching} className={boutonSecondaire}>
                  Actualiser
                </button>
              </div>
            </div>

            {erreurAnalyse && (
              <p className="border-b border-[#E5E5E5] bg-[#FBEBD6] px-6 py-2 text-sm text-[#B26A00]">{erreurAnalyse}</p>
            )}

            {/* Liste */}
            <div className="min-h-[200px] flex-1 overflow-auto">
              {isLoading ? (
                <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Lecture du portefeuille Pennylane…</p>
              ) : visibles.length === 0 ? (
                <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">
                  Aucune société ne correspond{immoSeulement ? ' (décochez « Immobilier seulement » ou analysez les balances)' : ''}.
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white">
                    <tr className="border-b border-[#E5E5E5] text-left text-xs uppercase tracking-wide text-[#6B6B6B]">
                      <th className="w-10 px-4 py-2">
                        <input type="checkbox" checked={toutCoche} onChange={basculerTout} disabled={selectionnables.length === 0}
                          className="accent-[#AF9500]" aria-label="Tout sélectionner" />
                      </th>
                      <th className="px-3 py-2 font-semibold">Société</th>
                      <th className="px-3 py-2 font-semibold">Adresse</th>
                      <th className="px-3 py-2 font-semibold">Immobilier</th>
                      <th className="px-3 py-2 font-semibold">Rattachement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibles.map(s => {
                      const coche = selection.has(s.pennylane_id)
                      return (
                        <tr key={s.pennylane_id}
                          className={`border-b border-[#E5E5E5] align-top ${s.rattachement ? 'text-[#6B6B6B]' : 'cursor-pointer hover:bg-[#F8F5EC]'} ${coche ? 'bg-[#F8F5EC]' : ''}`}
                          onClick={() => !s.rattachement && basculer(s.pennylane_id)}>
                          <td className="px-4 py-2.5">
                            <input type="checkbox" checked={coche} disabled={!!s.rattachement} readOnly
                              className="accent-[#AF9500]" aria-label={`Sélectionner ${s.nom}`} />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-[#111111]">{s.nom}</p>
                            <p className="text-xs text-[#6B6B6B]">
                              {s.siren ? `SIREN ${formatSiren(s.siren)}` : 'SIREN inconnu'}
                              {s.code_naf ? ` · NAF ${s.code_naf}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-[#6B6B6B]">{s.adresse ?? ''}</td>
                          <td className="px-3 py-2.5">
                            {s.immobilier
                              ? <Pastille texte="#2E7D4F" fond="#E3F1E8">Oui</Pastille>
                              : <Pastille texte="#6B6B6B" fond="#F2F2F2">{s.balance_analysee ? 'Non' : 'Non détecté'}</Pastille>}
                            {s.raisons.length > 0 && (
                              <ul className="mt-1 space-y-0.5 text-xs text-[#6B6B6B]">
                                {s.raisons.map(r => <li key={r}>{r}</li>)}
                              </ul>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            {s.rattachement ? (
                              <>
                                <p className="text-[#111111]">{s.rattachement.tenant_nom ?? 'Sans client'}</p>
                                <p className="text-xs text-[#6B6B6B]">SCI {s.rattachement.sci_code}</p>
                              </>
                            ) : (
                              <span className="text-xs text-[#6B6B6B]">Non rattachée</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Résultat du dernier rattachement */}
            {resultat && (
              <div className="max-h-48 overflow-auto border-t border-[#E5E5E5] bg-[#F8F5EC] px-6 py-3">
                <p className="mb-2 text-sm font-semibold">
                  {resultat.cree ? `Client « ${resultat.client} » créé. ` : `Client « ${resultat.client} ». `}
                  {nombre(resultat.lignes.filter(l => l.statut === 'creee').length)} SCI créée(s) sur {nombre(resultat.lignes.length)} société(s).
                </p>
                <ul className="space-y-1">
                  {resultat.lignes.map(l => (
                    <li key={l.pennylane_id} className="flex items-center gap-2 text-sm">
                      <Pastille texte={STATUTS[l.statut].texte} fond={STATUTS[l.statut].fond}>{STATUTS[l.statut].libelle}</Pastille>
                      <span className="font-medium">{l.nom ?? l.pennylane_id}</span>
                      <span className="text-[#6B6B6B]">{l.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Pied : client cible et action */}
            <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E5E5] px-6 py-4">
              <span className="text-sm text-[#6B6B6B]">
                {nombre(societes.length)} société(s), dont {nombre(nbImmo)} avec de l'immobilier · <span className="font-semibold text-[#111111]">{nombre(selection.size)} sélectionnée(s)</span>
              </span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <label className="text-sm font-medium" htmlFor="pl-cible">Rattacher au client</label>
                <select id="pl-cible" value={cible} onChange={e => setCible(e.target.value)} className={champ}>
                  <option value={NOUVEAU}>Nouveau client…</option>
                  {tenants.map(t => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
                </select>
                {cible === NOUVEAU && (
                  <input value={nouveauNom} onChange={e => setNouveauNom(e.target.value)} placeholder="Nom du client, ex. Groupe Slama"
                    className={`${champ} w-60`} />
                )}
                <button onClick={rattacher} disabled={enCours || selection.size === 0}
                  className="rounded-[2px] bg-[#AF9500] px-4 py-2 text-sm font-semibold text-[#000] hover:bg-[#947E00] disabled:cursor-not-allowed disabled:opacity-40">
                  {enCours ? 'Rattachement…' : `Rattacher (${nombre(selection.size)})`}
                </button>
              </div>
              {erreurRattachement && <p className="w-full text-right text-sm text-[#B3261E]">{erreurRattachement}</p>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
