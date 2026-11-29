import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { pilotClientsAPI } from '../services/api'
import AccesPilot from './AccesPilot'

// Import d'un client depuis la base clients du cabinet (akili-pilot), superadmin.
// Charte AKILI : noir, or #AF9500 en accent (#756400 pour du texte sur clair),
// Poppins pour les titres, Inter pour le texte, sans emoji.

interface ClientPilote {
  id: string
  nom: string
  nb_societes: number
  tenant: { id: number; nom: string } | null
}

interface SocietePilote {
  cle: string
  nom: string
  siret: string | null
  forme_juridique: string | null
  adresse: string | null
  pennylane: boolean
  immobilier: boolean
  raisons: string[]
  rattachement: { sci_id: number; sci_code: string; tenant_id: number | null; tenant_nom: string | null } | null
}

interface Resultat {
  pennylane_id: string
  nom?: string
  statut: 'creee' | 'deja_rattachee' | 'autre_client' | 'introuvable' | 'erreur'
  message: string
}

const STATUTS: Record<Resultat['statut'], { libelle: string; texte: string; fond: string }> = {
  creee:          { libelle: 'Créée',         texte: '#2E7D4F', fond: '#E3F1E8' },
  deja_rattachee: { libelle: 'Déjà présente', texte: '#6B6B6B', fond: '#F8F5EC' },
  autre_client:   { libelle: 'Autre client',  texte: '#B26A00', fond: '#FBEBD6' },
  introuvable:    { libelle: 'Introuvable',   texte: '#B3261E', fond: '#F8E3E1' },
  erreur:         { libelle: 'Erreur',        texte: '#B3261E', fond: '#F8E3E1' },
}

function Pastille({ texte, fond, children }: { texte: string; fond: string; children: React.ReactNode }) {
  return (
    <span className="inline-block whitespace-nowrap rounded-[2px] px-2 py-0.5 text-xs font-medium" style={{ color: texte, backgroundColor: fond }}>
      {children}
    </span>
  )
}

const formatSiret = (s: string | null) => (s ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d*)$/, '$1 $2 $3 $4').trim() : '')
const erreurDe = (err: any) => err?.response?.data?.error || 'La base akili-pilot est injoignable pour le moment.'

export default function ClientsPilot({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [recherche, setRecherche] = useState('')
  const [clientId, setClientId] = useState<string | null>(null)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [enCours, setEnCours] = useState(false)
  const [resultat, setResultat] = useState<{ client: string; cree: boolean; lignes: Resultat[] } | null>(null)
  const [erreurImport, setErreurImport] = useState<string | null>(null)
  const [onglet, setOnglet] = useState<'societes' | 'acces'>('societes')

  const clients = useQuery<ClientPilote[]>({
    queryKey: ['pilot-clients'],
    queryFn: () => pilotClientsAPI.getClients().then(r => r.data),
    enabled: open,
    retry: false,
  })
  const societes = useQuery<SocietePilote[]>({
    queryKey: ['pilot-clients', clientId, 'societes'],
    queryFn: () => pilotClientsAPI.getSocietes(clientId!).then(r => r.data),
    enabled: open && !!clientId,
    retry: false,
  })

  // À l'ouverture d'un client : sociétés immobilières non rattachées pré-cochées
  useEffect(() => {
    if (!societes.data) return
    setSelection(new Set(societes.data.filter(s => s.immobilier && !s.rattachement).map(s => s.cle)))
  }, [societes.data])

  const clientsVisibles = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    return (clients.data ?? []).filter(c => !q || c.nom.toLowerCase().includes(q))
  }, [clients.data, recherche])

  if (!open) return null
  const client = clients.data?.find(c => c.id === clientId) ?? null
  const liste = societes.data ?? []
  const selectionnables = liste.filter(s => !s.rattachement)
  const toutCoche = selectionnables.length > 0 && selectionnables.every(s => selection.has(s.cle))

  const basculer = (cle: string) => setSelection(prev => {
    const n = new Set(prev)
    if (n.has(cle)) n.delete(cle); else n.add(cle)
    return n
  })
  const basculerTout = () => setSelection(toutCoche ? new Set() : new Set(selectionnables.map(s => s.cle)))

  const importer = async () => {
    if (!clientId || selection.size === 0) return
    setErreurImport(null)
    setEnCours(true)
    try {
      const r = await pilotClientsAPI.importer(clientId, [...selection])
      setResultat({ client: r.data.tenant.name, cree: r.data.tenant.cree, lignes: r.data.resultats })
      queryClient.invalidateQueries({ queryKey: ['tenants'] })
      queryClient.invalidateQueries({ queryKey: ['pilot-clients'] })
    } catch (err) {
      setErreurImport(erreurDe(err))
    } finally {
      setEnCours(false)
    }
  }

  const choisir = (id: string) => { setClientId(id); setResultat(null); setErreurImport(null); setOnglet('societes') }
  const fermer = () => { setClientId(null); setResultat(null); setErreurImport(null); onClose() }

  const champ = 'rounded-[2px] border border-[#E5E5E5] bg-white px-3 py-2 text-sm text-[#111111] outline-none focus:border-[#AF9500]'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={fermer}>
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col rounded-[4px] bg-white font-['Inter',sans-serif] text-[#111111] shadow-xl"
        onClick={e => e.stopPropagation()}>

        <div className="flex items-start justify-between gap-4 border-b border-[#E5E5E5] px-6 py-4">
          <div>
            <h2 className="font-['Poppins',sans-serif] text-lg font-semibold text-[#000]">Importer un client du cabinet</h2>
            <p className="mt-0.5 text-sm text-[#6B6B6B]">
              Clients et sociétés d'akili-pilot. Chaque société importée devient une SCI du client ; le client complète ensuite immeubles, lots et baux.
            </p>
          </div>
          <button onClick={fermer} className="shrink-0 rounded-[2px] px-2 py-1 text-sm text-[#6B6B6B] hover:text-[#111111]">Fermer</button>
        </div>

        {clients.error ? (
          <div className="m-6 rounded-[2px] border-l-4 border-[#B3261E] bg-[#F8E3E1] px-4 py-3 text-sm">
            <p className="font-semibold text-[#B3261E]">Lecture d'akili-pilot impossible</p>
            <p className="mt-1">{erreurDe(clients.error)}</p>
          </div>
        ) : (
          <div className="flex min-h-[420px] flex-1 overflow-hidden">
            {/* Clients */}
            <div className="flex w-72 shrink-0 flex-col border-r border-[#E5E5E5]">
              <div className="border-b border-[#E5E5E5] bg-[#F8F5EC] p-3">
                <input value={recherche} onChange={e => setRecherche(e.target.value)} placeholder="Rechercher un client" className={`${champ} w-full`} />
              </div>
              <ul className="flex-1 overflow-auto">
                {clients.isLoading && <li className="px-4 py-8 text-center text-sm text-[#6B6B6B]">Lecture des clients…</li>}
                {clientsVisibles.map(c => (
                  <li key={c.id}>
                    <button onClick={() => choisir(c.id)}
                      className={`w-full border-b border-[#E5E5E5] px-4 py-2.5 text-left hover:bg-[#F8F5EC] ${c.id === clientId ? 'border-l-[3px] border-l-[#AF9500] bg-[#FBF8EC]' : ''}`}>
                      <span className="block font-medium">{c.nom}</span>
                      <span className="block text-xs text-[#6B6B6B]">
                        {c.nb_societes} société(s){c.tenant ? ` · importé (${c.tenant.nom})` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Sociétés du client */}
            <div className="flex flex-1 flex-col overflow-hidden">
              {clientId && (
                <div className="flex gap-6 border-b border-[#E5E5E5] px-6">
                  {([['societes', 'Sociétés'], ['acces', 'Accès du client']] as const).map(([k, l]) => (
                    <button key={k} onClick={() => setOnglet(k)}
                      className={`-mb-px border-b-2 py-3 text-sm font-medium ${onglet === k ? 'border-[#AF9500] text-[#111111]' : 'border-transparent text-[#6B6B6B] hover:text-[#111111]'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              )}
              {!clientId ? (
                <p className="m-auto px-6 text-sm text-[#6B6B6B]">Choisissez un client à gauche.</p>
              ) : onglet === 'acces' ? (
                <AccesPilot clientId={clientId} importe={!!client?.tenant} />
              ) : societes.error ? (
                <p className="m-6 text-sm text-[#B3261E]">{erreurDe(societes.error)}</p>
              ) : (
                <>
                  <div className="flex-1 overflow-auto">
                    {societes.isLoading ? (
                      <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Lecture des sociétés…</p>
                    ) : liste.length === 0 ? (
                      <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Ce client n'a aucune société active dans akili-pilot.</p>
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
                            <th className="px-3 py-2 font-semibold">Dans akiliproperty</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liste.map(s => {
                            const coche = selection.has(s.cle)
                            return (
                              <tr key={s.cle}
                                className={`border-b border-[#E5E5E5] align-top ${s.rattachement ? 'text-[#6B6B6B]' : 'cursor-pointer hover:bg-[#F8F5EC]'} ${coche ? 'bg-[#F8F5EC]' : ''}`}
                                onClick={() => !s.rattachement && basculer(s.cle)}>
                                <td className="px-4 py-2.5">
                                  <input type="checkbox" checked={coche} disabled={!!s.rattachement} readOnly className="accent-[#AF9500]" aria-label={`Sélectionner ${s.nom}`} />
                                </td>
                                <td className="px-3 py-2.5">
                                  <p className="font-medium text-[#111111]">{s.nom}</p>
                                  <p className="text-xs text-[#6B6B6B]">
                                    {[s.forme_juridique, s.siret ? `SIRET ${formatSiret(s.siret)}` : null, s.pennylane ? null : 'hors Pennylane'].filter(Boolean).join(' · ')}
                                  </p>
                                </td>
                                <td className="px-3 py-2.5 text-[#6B6B6B]">{s.adresse ?? ''}</td>
                                <td className="px-3 py-2.5">
                                  {s.immobilier
                                    ? <Pastille texte="#2E7D4F" fond="#E3F1E8">Probable</Pastille>
                                    : <Pastille texte="#6B6B6B" fond="#F2F2F2">Non détecté</Pastille>}
                                  {s.raisons.length > 0 && <p className="mt-1 text-xs text-[#6B6B6B]">{s.raisons.join(', ')}</p>}
                                </td>
                                <td className="px-3 py-2.5">
                                  {s.rattachement
                                    ? <><p className="text-[#111111]">{s.rattachement.tenant_nom ?? 'Sans client'}</p><p className="text-xs text-[#6B6B6B]">SCI {s.rattachement.sci_code}</p></>
                                    : <span className="text-xs text-[#6B6B6B]">Pas encore</span>}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {resultat && (
                    <div className="max-h-44 overflow-auto border-t border-[#E5E5E5] bg-[#F8F5EC] px-6 py-3">
                      <p className="mb-2 text-sm font-semibold">
                        {resultat.cree ? `Client « ${resultat.client} » créé. ` : `Client « ${resultat.client} ». `}
                        {resultat.lignes.filter(l => l.statut === 'creee').length} SCI créée(s) sur {resultat.lignes.length} société(s).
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

                  <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E5E5] px-6 py-4">
                    <span className="text-sm text-[#6B6B6B]">
                      {liste.length} société(s) · <span className="font-semibold text-[#111111]">{selection.size} sélectionnée(s)</span>
                    </span>
                    <button onClick={importer} disabled={enCours || selection.size === 0}
                      className="ml-auto rounded-[2px] bg-[#AF9500] px-4 py-2 text-sm font-semibold text-[#000] hover:bg-[#947E00] disabled:cursor-not-allowed disabled:opacity-40">
                      {enCours ? 'Import…' : `Importer dans ${client?.tenant ? `« ${client.tenant.nom} »` : `« ${client?.nom ?? ''} »`} (${selection.size})`}
                    </button>
                    {erreurImport && <p className="w-full text-right text-sm text-[#B3261E]">{erreurImport}</p>}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
