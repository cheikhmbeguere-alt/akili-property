import { useEffect, useState } from 'react'
import { pennylaneAPI } from '../services/api'

// Relier chaque bail actif de la SCI au client Pennylane du locataire. Les
// encaissements affectés à ce client, ou dont le libellé nomme ce client, sont
// ensuite rattachés au bail automatiquement. Charte AKILI, sans emoji.

interface Client { id: string; name: string }
interface BailLien {
  bail_id: number; bail_code: string; lot_code: string; locataire_nom: string
  pennylane_customer_id: string | null; pennylane_customer_nom: string | null
  propose: Client | null
}

export default function LiensPennylane({ sciId, sciNom, onClose, onSaved }: {
  sciId: number; sciNom: string; onClose: () => void; onSaved: () => void
}) {
  const [donnees, setDonnees] = useState<{ clients: Client[]; baux: BailLien[] } | null>(null)
  const [choix, setChoix] = useState<Record<number, string>>({})
  const [erreur, setErreur] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)

  useEffect(() => {
    pennylaneAPI.getLiens(sciId).then(r => {
      setDonnees(r.data)
      // Pré-remplissage : lien existant, sinon proposition
      setChoix(Object.fromEntries(r.data.baux.map((b: BailLien) => [b.bail_id, b.pennylane_customer_id ?? b.propose?.id ?? ''])))
    }).catch(e => setErreur(e?.response?.data?.error || 'Lecture des clients Pennylane impossible.'))
  }, [sciId])

  useEffect(() => {
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape' && !enCours) onClose() }
    window.addEventListener('keydown', echap)
    return () => window.removeEventListener('keydown', echap)
  }, [enCours, onClose])

  const modifies = donnees?.baux.filter(b => (choix[b.bail_id] || '') !== (b.pennylane_customer_id || '')) ?? []

  const enregistrer = async () => {
    setEnCours(true); setErreur(null)
    try {
      await pennylaneAPI.saveLiens(sciId, modifies.map(b => ({ bail_id: b.bail_id, customer_id: choix[b.bail_id] || null })))
      onSaved()
    } catch (e: any) {
      setErreur(e?.response?.data?.error || 'Enregistrement impossible.')
    } finally {
      setEnCours(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !enCours && onClose()}>
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-[4px] bg-white font-['Inter',sans-serif] text-[#111111] shadow-xl"
        onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="liens-titre">
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E5E5] px-6 py-4">
          <div>
            <h2 id="liens-titre" className="font-['Poppins',sans-serif] text-lg font-semibold text-[#000]">Baux et clients Pennylane</h2>
            <p className="mt-0.5 text-sm text-[#6B6B6B]">
              {sciNom} : chaque bail relié à son client Pennylane voit ses encaissements rattachés automatiquement.
            </p>
          </div>
          <button onClick={onClose} disabled={enCours} className="shrink-0 rounded-[2px] px-2 py-1 text-sm text-[#6B6B6B] hover:text-[#111111]">Fermer</button>
        </div>

        <div className="flex-1 overflow-auto">
          {erreur && <p className="m-6 text-sm text-[#B3261E]">{erreur}</p>}
          {!donnees && !erreur && <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Lecture des clients Pennylane…</p>}
          {donnees && donnees.baux.length === 0 && <p className="px-6 py-16 text-center text-sm text-[#6B6B6B]">Aucun bail actif pour cette SCI.</p>}
          {donnees && donnees.baux.length > 0 && (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-[#E5E5E5] text-left text-xs uppercase tracking-wide text-[#6B6B6B]">
                  <th className="px-6 py-2 font-semibold">Bail</th>
                  <th className="px-3 py-2 font-semibold">Client Pennylane</th>
                </tr>
              </thead>
              <tbody>
                {donnees.baux.map(b => {
                  const propose = !b.pennylane_customer_id && b.propose && choix[b.bail_id] === b.propose.id
                  return (
                    <tr key={b.bail_id} className="border-b border-[#E5E5E5]">
                      <td className="px-6 py-2.5">
                        <p className="font-medium">{b.locataire_nom}</p>
                        <p className="text-xs text-[#6B6B6B]">{b.bail_code} · {b.lot_code}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <select value={choix[b.bail_id] ?? ''} onChange={e => setChoix(c => ({ ...c, [b.bail_id]: e.target.value }))}
                            className="input-field min-w-[260px]" aria-label={`Client Pennylane de ${b.locataire_nom}`}>
                            <option value="">— Aucun —</option>
                            {donnees.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                          {propose && <span className="whitespace-nowrap rounded-[2px] bg-[#E2EBF6] px-2 py-0.5 text-xs font-medium text-[#1F5FA8]">Proposé</span>}
                          {b.pennylane_customer_id && choix[b.bail_id] === b.pennylane_customer_id && <span className="whitespace-nowrap rounded-[2px] bg-[#E3F1E8] px-2 py-0.5 text-xs font-medium text-[#2E7D4F]">Relié</span>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {donnees && donnees.baux.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E5E5] px-6 py-4">
            <span className="text-sm text-[#6B6B6B]">{modifies.length ? `${modifies.length} lien(s) à enregistrer` : 'Aucune modification'}</span>
            <button onClick={enregistrer} disabled={enCours || modifies.length === 0}
              className="ml-auto rounded-[2px] bg-[#AF9500] px-4 py-2 text-sm font-semibold text-[#000] hover:bg-[#947E00] disabled:cursor-not-allowed disabled:opacity-40">
              {enCours ? 'Enregistrement…' : 'Enregistrer les liens'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
