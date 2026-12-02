import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { consommerRetourApresConnexion } from '../contexts/AuthContext'
import toast from 'react-hot-toast'
import { Spinner } from '../components/ui'

/**
 * Page intermédiaire après le login Microsoft.
 * Microsoft redirige vers /auth-callback?token=xxx ou /auth-callback?error=xxx
 */
export default function AuthCallback() {
  const navigate = useNavigate()
  const { loginWithToken } = useAuth()

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const token = params.get('token')
    const error = params.get('error')

    if (token) {
      // On attend la session avant de naviguer : la page de consentement du
      // connecteur Claude renverrait sinon vers la connexion.
      loginWithToken(token)
        .then(() => {
          toast.success('Connexion Microsoft réussie')
          navigate(consommerRetourApresConnexion() ?? '/', { replace: true })
        })
        .catch(() => {
          localStorage.removeItem('token')
          toast.error('Erreur de connexion Microsoft')
          navigate('/login', { replace: true })
        })
    } else {
      const messages: Record<string, string> = {
        microsoft_auth_failed: "Échec de l'authentification Microsoft",
        token_exchange_failed: "Erreur lors de l'échange du token",
        no_email:              "Impossible de récupérer votre email Microsoft",
        unauthorized:          "Votre compte n'est pas autorisé à accéder à cette application",
        server_error:          "Erreur serveur lors de la connexion",
        sso_non_configure:     "La connexion Microsoft n'est pas encore activée",
      }
      toast.error(messages[error || ''] || 'Erreur de connexion Microsoft')
      navigate('/login', { replace: true })
    }
  }, [])

  return (
    <div className="min-h-screen flex items-center justify-center bg-white">
      <div className="text-center">
        <div className="mb-4 flex justify-center"><Spinner size={36} /></div>
        <p className="text-sm" style={{ color: '#6B6B6B' }}>Connexion en cours…</p>
      </div>
    </div>
  )
}
