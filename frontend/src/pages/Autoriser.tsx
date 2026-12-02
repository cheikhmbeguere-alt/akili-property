import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Ban, Check, Loader2, ShieldCheck } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { memoriserRetourApresConnexion, oublierRetourApresConnexion } from '../contexts/AuthContext'

// Page de consentement du connecteur Claude. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.
//
// Claude ouvre /oauth/authorize (serveur), qui verifie l'application et
// l'adresse de retour puis renvoie ici avec les memes parametres. Sans session,
// on passe par la connexion habituelle et on revient. « Autoriser » envoie la
// demande telle quelle au serveur, qui la REVALIDE entierement : rien de ce que
// porte l'adresse de cette page n'est cru.

const PARAMETRES = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'resource', 'state', 'scope']

// Les routes OAuth sont a la racine du serveur, a cote de /api.
const RACINE = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/api\/?$/, '')

type Contexte = { client: string; utilisateur: string; tousClients?: boolean; clients: { id: number; nom: string }[] }

/** Valeur envoyee au serveur pour l'option « Tous les clients » (superadmin seulement, spec § 14). */
const TOUS = 'tous' as const
type Choix = number | typeof TOUS

const POURRA = [
  'Lire vos SCI, immeubles, lots, locataires et baux, l’état locatif, les impayés, les encaissements et les indexations à venir.',
  'Créer des immeubles, des lots, des locataires et des baux.',
  'Compléter les informations manquantes : surface et type d’un lot, date de dernière indexation, budget de charges, taxe foncière, coordonnées d’un locataire.',
  'Corriger un bail existant : loyer, charges, dates, durée, préavis, dépôt de garantie.',
]

const JAMAIS = [
  'Faire bouger de l’argent : encaissements, quittances, application des indexations, solde de reprise, restitution du dépôt de garantie.',
  'Écrire à un locataire : relances, envois.',
  'Supprimer quoi que ce soit.',
  'Toucher aux comptes, aux droits, aux clés Pennylane ou aux réglages des clients.',
]

export default function Autoriser() {
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const demande = useMemo(() => {
    const q = new URLSearchParams(location.search)
    const d: Record<string, string> = {}
    for (const k of PARAMETRES) {
      const v = q.get(k)
      if (v !== null) d[k] = v
    }
    return d
  }, [location.search])

  const [contexte, setContexte] = useState<Contexte | null>(null)
  const [tenantId, setTenantId] = useState<Choix | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState<'autoriser' | 'refuser' | null>(null)

  /** Session absente ou expiree : connexion, puis retour ici avec la meme demande. */
  const versConnexion = () => {
    memoriserRetourApresConnexion(`/autoriser${location.search}`)
    localStorage.removeItem('token')
    window.location.assign('/login')
  }

  useEffect(() => {
    if (!user) {
      memoriserRetourApresConnexion(`/autoriser${location.search}`)
      navigate('/login', { replace: true })
      return
    }
    if (!demande.client_id) {
      setErreur('La demande de Claude est incomplète. Relancez la connexion depuis Claude.')
      return
    }
    let annule = false
    fetch(`${RACINE}/oauth/autoriser/contexte?client_id=${encodeURIComponent(demande.client_id)}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` },
    })
      .then(async (r) => {
        if (annule) return
        if (r.status === 401) return versConnexion()
        const corps = await r.json().catch(() => ({}))
        if (!r.ok) return setErreur(corps.error || 'La demande de Claude n’a pas pu être lue.')
        setContexte(corps)
        // Superadmin : « Tous les clients » choisi d'office ; sinon le client unique.
        if (corps.tousClients) setTenantId(TOUS)
        else if (corps.clients?.length === 1) setTenantId(corps.clients[0].id)
      })
      .catch(() => !annule && setErreur('Le serveur ne répond pas. Réessayez dans un instant.'))
    return () => { annule = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, demande])

  const decider = async (accepte: boolean) => {
    setEnvoi(accepte ? 'autoriser' : 'refuser')
    setErreur(null)
    try {
      const r = await fetch(`${RACINE}/oauth/autoriser/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` },
        body: JSON.stringify({ ...demande, tenant_id: tenantId ?? undefined, accepte }),
      })
      if (r.status === 401) return versConnexion()
      const corps = await r.json().catch(() => ({}))
      if (!r.ok || typeof corps.redirection !== 'string') {
        setErreur(corps.error || 'La demande n’a pas pu aboutir.')
        setEnvoi(null)
        return
      }
      oublierRetourApresConnexion()
      window.location.assign(corps.redirection)
    } catch {
      setErreur('Le serveur ne répond pas. Réessayez dans un instant.')
      setEnvoi(null)
    }
  }

  if (!user) return null

  const clients = contexte?.clients ?? []
  const tous = contexte?.tousClients === true
  const choisi = clients.find((c) => c.id === tenantId)
  const options = clients.length + (tous ? 1 : 0)

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6" style={{ background: 'var(--akili-ivory)' }}>
      <div className="w-full max-w-lg bg-white" style={{ border: '1px solid var(--neutral-200)', borderRadius: 'var(--radius-sm)' }}>
        <div className="flex items-end gap-3 px-8 py-5 bg-black">
          <img src="/brand/akili-logo-couleur-fond-noir.svg" alt="AKILI" style={{ height: 32, width: 'auto', marginLeft: -4 }} />
          <span className="text-xs font-semibold uppercase font-heading pb-1" style={{ color: 'rgba(255,255,255,0.6)', letterSpacing: '0.18em' }}>Property</span>
        </div>

        <div className="px-8 py-7">
          <span className="filet-or mb-5" aria-hidden />
          <h1 className="text-xl font-semibold leading-snug" style={{ color: 'var(--neutral-900)' }}>
            Claude demande l’accès à votre compte akiliproperty
            {choisi ? <> chez <span style={{ color: 'var(--gold-700)' }}>{choisi.nom}</span></> : null}
            {tenantId === TOUS ? <> pour <span style={{ color: 'var(--gold-700)' }}>tous les clients</span></> : null}
          </h1>
          {contexte && (
            <p className="text-sm mt-2" style={{ color: 'var(--neutral-500)' }}>
              Connecté en tant que <strong style={{ color: 'var(--neutral-700)' }}>{contexte.utilisateur}</strong>
            </p>
          )}

          {erreur && (
            <p role="alert" className="text-sm mt-5 px-3 py-2" style={{ color: '#B3261E', background: '#FDF2F1', border: '1px solid #F3C9C5', borderRadius: 'var(--radius-sm)' }}>
              {erreur}
            </p>
          )}

          {!contexte && !erreur && (
            <p className="flex items-center gap-2 text-sm mt-6" style={{ color: 'var(--neutral-500)' }}>
              <Loader2 size={16} className="animate-spin" /> Chargement de la demande…
            </p>
          )}

          {contexte && options === 0 && (
            <p className="text-sm mt-6" style={{ color: 'var(--neutral-700)' }}>
              Le connecteur Claude n’est pas ouvert pour votre compte. Demandez à votre administrateur de l’activer, puis relancez la connexion depuis Claude.
            </p>
          )}

          {contexte && options > 0 && (
            <>
              <div className="mt-6">
                <label htmlFor="client" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--neutral-700)' }}>
                  Client
                </label>
                <select
                  id="client"
                  className="input-field"
                  value={tenantId ?? ''}
                  onChange={(e) => {
                    const v = e.target.value
                    setTenantId(v === TOUS ? TOUS : v ? Number(v) : null)
                  }}
                  disabled={options === 1}
                >
                  {options > 1 && !tous && <option value="">Choisir le client</option>}
                  {tous && <option value={TOUS}>Tous les clients</option>}
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
                </select>
                {tenantId === TOUS ? (
                  <p className="text-xs mt-1.5" style={{ color: 'var(--neutral-500)' }}>
                    Claude verra tout ce que vous voyez à l’écran, sur tous les clients. Chaque modification nommera le client concerné.
                  </p>
                ) : options > 1 && (
                  <p className="text-xs mt-1.5" style={{ color: 'var(--neutral-500)' }}>
                    Claude ne travaillera que sur ce client. Pour un autre client, reconnectez Claude.
                  </p>
                )}
              </div>

              <h2 className="section-title mt-7 mb-3">Claude pourra</h2>
              <ul className="space-y-2">
                {POURRA.map((x) => (
                  <li key={x} className="flex gap-2.5 text-sm" style={{ color: 'var(--neutral-700)' }}>
                    <Check size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--akili-gold)' }} /> {x}
                  </li>
                ))}
              </ul>
              <p className="text-xs mt-3" style={{ color: 'var(--neutral-500)' }}>
                Chaque création ou modification vous est d’abord montrée, puis faite seulement après votre confirmation. Claude agit avec vos droits, jamais plus.
              </p>

              <h2 className="section-title mt-7 mb-3">Claude ne pourra jamais</h2>
              <ul className="space-y-2">
                {JAMAIS.map((x) => (
                  <li key={x} className="flex gap-2.5 text-sm" style={{ color: 'var(--neutral-700)' }}>
                    <Ban size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--neutral-500)' }} /> {x}
                  </li>
                ))}
              </ul>

              <p className="flex gap-2.5 text-xs mt-7" style={{ color: 'var(--neutral-500)' }}>
                <ShieldCheck size={16} className="shrink-0" />
                Les informations consultées par Claude transitent chez Anthropic. Vous pouvez couper cet accès à tout moment.
              </p>
            </>
          )}

          {(contexte || erreur) && (
            <div className="flex gap-3 mt-7">
              <button type="button" className="btn-secondary flex-1 py-2.5" disabled={envoi !== null || !demande.client_id} onClick={() => decider(false)}>
                {envoi === 'refuser' ? <Loader2 size={16} className="animate-spin" /> : null} Refuser
              </button>
              {options > 0 && (
                <button type="button" className="btn-primary flex-1 py-2.5" disabled={envoi !== null || tenantId === null} onClick={() => decider(true)}>
                  {envoi === 'autoriser' ? <Loader2 size={16} className="animate-spin" /> : null} Autoriser
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
