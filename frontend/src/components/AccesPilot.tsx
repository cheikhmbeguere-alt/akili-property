import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { pilotClientsAPI } from '../services/api'

// Accès d'un client : ses contacts dans akili-pilot deviennent des comptes
// éditeurs. Contact du client = toutes ses SCI ; contact d'une société = cette
// SCI seulement. Charte AKILI, sans emoji.

interface Ligne {
  email: string
  nom: string
  portee: 'client' | 'societes'
  scis: { id: number; code: string; nom: string }[]
  non_importees: string[]
  action: 'creer' | 'mettre_a_jour' | 'a_jour' | 'conflit' | 'sans_sci'
  message: string
}
interface Apercu {
  tenant: { id: number; name: string }
  lignes: Ligne[]
  retires: { id: number; email: string; first_name: string; last_name: string }[]
  nb_contacts: number
}
interface Resultat { email: string; nom: string; statut: string; message: string; mot_de_passe?: string }

const ETATS: Record<string, { libelle: string; texte: string; fond: string }> = {
  creer:         { libelle: 'À créer',       texte: '#1F5FA8', fond: '#E2EBF6' },
  mettre_a_jour: { libelle: 'À aligner',     texte: '#B26A00', fond: '#FBEBD6' },
  a_jour:        { libelle: 'À jour',        texte: '#2E7D4F', fond: '#E3F1E8' },
  conflit:       { libelle: 'Non modifié',   texte: '#B3261E', fond: '#F8E3E1' },
  sans_sci:      { libelle: 'Sans accès',    texte: '#6B6B6B', fond: '#F2F2F2' },
  cree:          { libelle: 'Créé',          texte: '#2E7D4F', fond: '#E3F1E8' },
  mis_a_jour:    { libelle: 'Mis à jour',    texte: '#2E7D4F', fond: '#E3F1E8' },
  desactive:     { libelle: 'Désactivé',     texte: '#B26A00', fond: '#FBEBD6' },
  erreur:        { libelle: 'Erreur',        texte: '#B3261E', fond: '#F8E3E1' },
}

function Pastille({ etat }: { etat: string }) {
  const e = ETATS[etat] ?? ETATS.sans_sci
  return <span className="inline-block whitespace-nowrap rounded-[2px] px-2 py-0.5 text-xs font-medium" style={{ color: e.texte, backgroundColor: e.fond }}>{e.libelle}</span>
}

export default function AccesPilot({ clientId, importe }: { clientId: string; importe: boolean }) {
  const queryClient = useQueryClient()
  const [enCours, setEnCours] = useState(false)
  const [resultats, setResultats] = useState<Resultat[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)

  const apercu = useQuery<Apercu>({
    queryKey: ['pilot-clients', clientId, 'acces'],
    queryFn: () => pilotClientsAPI.getAcces(clientId).then(r => r.data),
    enabled: importe,
    retry: false,
  })

  if (!importe) {
    return <p className="m-auto max-w-md px-6 text-center text-sm text-[#6B6B6B]">Importez d'abord les sociétés de ce client (onglet Sociétés) : les accès portent sur ses SCI.</p>
  }
  if (apercu.isLoading) return <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Lecture des contacts…</p>
  if (apercu.error || !apercu.data) {
    return <p className="m-6 text-sm text-[#B3261E]">{(apercu.error as any)?.response?.data?.error || 'Lecture des contacts impossible.'}</p>
  }

  const { lignes, retires, tenant } = apercu.data
  const aFaire = lignes.filter(l => l.action === 'creer' || l.action === 'mettre_a_jour').length + retires.length

  const synchroniser = async () => {
    setErreur(null)
    setEnCours(true)
    try {
      const r = await pilotClientsAPI.synchroniser(clientId)
      setResultats(r.data.resultats)
      queryClient.invalidateQueries({ queryKey: ['pilot-clients', clientId, 'acces'] })
      queryClient.invalidateQueries({ queryKey: ['users'] })
    } catch (e: any) {
      setErreur(e?.response?.data?.error || 'La synchronisation a échoué.')
    } finally {
      setEnCours(false)
    }
  }

  const avecMotDePasse = resultats?.filter(r => r.mot_de_passe) ?? []

  return (
    <>
      <div className="flex-1 overflow-auto">
        {avecMotDePasse.length > 0 && (
          <div className="m-4 rounded-[2px] border-l-4 border-[#AF9500] bg-[#FBF8EC] px-4 py-3 text-sm">
            <p className="font-semibold">Mots de passe provisoires : affichés une seule fois</p>
            <p className="mt-0.5 text-[#6B6B6B]">Transmettez-les à chaque personne ; elle pourra le changer depuis son profil.</p>
            <table className="mt-2 text-sm">
              <tbody>
                {avecMotDePasse.map(r => (
                  <tr key={r.email}>
                    <td className="py-1 pr-4">{r.nom}</td>
                    <td className="py-1 pr-4 text-[#6B6B6B]">{r.email}</td>
                    <td className="py-1 pr-3 font-mono tabular-nums">{r.mot_de_passe}</td>
                    <td className="py-1">
                      <button onClick={() => navigator.clipboard?.writeText(`${r.email}\t${r.mot_de_passe}`)}
                        className="text-xs font-medium text-[#756400] underline">Copier</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {lignes.length === 0 && retires.length === 0 ? (
          <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">
            Aucun contact avec e-mail pour ce client dans akili-pilot. Ajoutez-les sur la fiche du client (accès à toutes ses sociétés) ou sur la fiche d'une société (accès à celle-ci seulement).
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-[#E5E5E5] text-left text-xs uppercase tracking-wide text-[#6B6B6B]">
                <th className="px-6 py-2 font-semibold">Personne</th>
                <th className="px-3 py-2 font-semibold">Accès</th>
                <th className="px-3 py-2 font-semibold">État</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map(l => (
                <tr key={l.email} className="border-b border-[#E5E5E5] align-top">
                  <td className="px-6 py-2.5">
                    <p className="font-medium">{l.nom}</p>
                    <p className="text-xs text-[#6B6B6B]">{l.email}</p>
                  </td>
                  <td className="px-3 py-2.5">
                    <p>{l.portee === 'client' ? `Tout le client (${l.scis.length} SCI)` : l.scis.map(s => s.nom).join(', ') || 'Aucune SCI'}</p>
                    {l.non_importees.length > 0 && <p className="text-xs text-[#6B6B6B]">Non importée(s) : {l.non_importees.join(', ')}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Pastille etat={l.action} />
                    {l.action !== 'a_jour' && <p className="mt-1 text-xs text-[#6B6B6B]">{l.message}</p>}
                  </td>
                </tr>
              ))}
              {retires.map(r => (
                <tr key={r.id} className="border-b border-[#E5E5E5] align-top text-[#6B6B6B]">
                  <td className="px-6 py-2.5"><p className="font-medium">{r.first_name} {r.last_name}</p><p className="text-xs">{r.email}</p></td>
                  <td className="px-3 py-2.5">Plus de contact dans akili-pilot</td>
                  <td className="px-3 py-2.5"><Pastille etat="desactive" /><p className="mt-1 text-xs">Sera désactivé</p></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E5E5] px-6 py-4">
        <span className="text-sm text-[#6B6B6B]">
          Client « {tenant.name} » · <span className="font-semibold text-[#111111]">{aFaire} changement(s) à appliquer</span>
        </span>
        <button onClick={synchroniser} disabled={enCours || aFaire === 0}
          className="ml-auto rounded-[2px] bg-[#AF9500] px-4 py-2 text-sm font-semibold text-[#000] hover:bg-[#947E00] disabled:cursor-not-allowed disabled:opacity-40">
          {enCours ? 'Synchronisation…' : 'Synchroniser les accès'}
        </button>
        {erreur && <p className="w-full text-right text-sm text-[#B3261E]">{erreur}</p>}
      </div>
    </>
  )
}
