import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { consommerRetourApresConnexion } from '../contexts/AuthContext'
import toast from 'react-hot-toast'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const { login } = useAuth()
  const navigate = useNavigate()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await login(email, password)
      toast.success('Connexion réussie')
      // Venue de la page de consentement du connecteur Claude : on y retourne.
      const retour = consommerRetourApresConnexion()
      if (retour) navigate(retour, { replace: true })
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Erreur de connexion')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex bg-white">
      {/* Panneau gauche : marque, fond noir */}
      <div className="hidden lg:flex lg:w-1/2 flex-col justify-between p-12 bg-black">
        <div className="flex items-end gap-3">
          <img src="/brand/akili-logo-couleur-fond-noir.svg" alt="AKILI" style={{ height: 44, width: 'auto', marginLeft: -6 }} />
          <span className="text-xs font-semibold uppercase font-heading pb-2" style={{ color: 'rgba(255,255,255,0.6)', letterSpacing: '0.18em' }}>Property</span>
        </div>

        <div>
          <span className="filet-or mb-6" aria-hidden />
          <h1 className="text-4xl font-semibold text-white leading-tight mb-4">
            Gérez votre<br />patrimoine<br />immobilier
          </h1>
          <p className="text-base" style={{ color: 'rgba(255,255,255,0.7)' }}>
            SCI · Immeubles · Lots · Baux · Quittances
          </p>
        </div>

        <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>AKILI, expertise comptable</p>
      </div>

      {/* Panneau droit : formulaire */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-sm">
          {/* Logo AKILI PROPERTY (fond clair) */}
          <div className="mb-10">
            <img src="/brand/akili-property-logo.png" alt="AKILI Property" style={{ height: 34, width: 'auto', maxWidth: '100%' }} />
          </div>

          <div className="mb-8">
            <h2 className="text-2xl font-semibold text-neutral-900">Connexion</h2>
            <p className="text-sm mt-1" style={{ color: '#6B6B6B' }}>Accédez à votre espace de gestion</p>
          </div>

          {/* Bouton Microsoft — méthode principale */}
          <a
            href="/api/auth/microsoft"
            className="btn-secondary w-full py-2.5 gap-3 no-underline"
          >
            {/* Logo Microsoft officiel */}
            <svg width="20" height="20" viewBox="0 0 21 21" xmlns="http://www.w3.org/2000/svg">
              <rect x="1" y="1" width="9" height="9" fill="#f25022"/>
              <rect x="11" y="1" width="9" height="9" fill="#7fba00"/>
              <rect x="1" y="11" width="9" height="9" fill="#00a4ef"/>
              <rect x="11" y="11" width="9" height="9" fill="#ffb900"/>
            </svg>
            Se connecter avec Microsoft
          </a>

          {/* Séparateur */}
          <div className="flex items-center gap-3 my-5">
            <div className="flex-1 h-px" style={{ backgroundColor: '#E5E5E5' }} />
            <span className="text-xs" style={{ color: '#6B6B6B' }}>ou</span>
            <div className="flex-1 h-px" style={{ backgroundColor: '#E5E5E5' }} />
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="email" className="block text-sm font-medium mb-1.5" style={{ color: '#2B2B2B' }}>
                Adresse email
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="votre@email.fr"
                className="input-field"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium mb-1.5" style={{ color: '#2B2B2B' }}>
                Mot de passe
              </label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="••••••••"
                className="input-field"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full justify-center py-2.5 text-sm disabled:opacity-50"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                  </svg>
                  Connexion...
                </span>
              ) : 'Se connecter'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
