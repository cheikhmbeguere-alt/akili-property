import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { authAPI } from '../services/api'
import { queryClient } from '../main'

interface User {
  id: number
  email: string
  firstName: string
  lastName: string
  role: 'superadmin' | 'admin' | 'editor' | 'viewer'
  tenantId: number | null
}

interface AuthContextType {
  user: User | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  loginWithToken: (token: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | null>(null)

// Retour après connexion : la page de consentement du connecteur Claude
// (/autoriser) envoie vers la connexion une personne non connectée ; après le
// mot de passe ou Microsoft, on la ramène à la demande d'origine. Stocké en
// sessionStorage (cet onglet seulement), lu une seule fois.
const CLE_RETOUR = 'retourApresConnexion'

export function memoriserRetourApresConnexion(chemin: string) {
  try { sessionStorage.setItem(CLE_RETOUR, chemin) } catch { /* sans stockage */ }
}

export function oublierRetourApresConnexion() {
  try { sessionStorage.removeItem(CLE_RETOUR) } catch { /* sans stockage */ }
}

/**
 * Le chemin où revenir après la connexion, ou null ; l'efface. Seule la page
 * de consentement est acceptée : la valeur ne peut pas servir à rediriger
 * ailleurs (autre site, autre page).
 */
export function consommerRetourApresConnexion(): string | null {
  let v: string | null = null
  try { v = sessionStorage.getItem(CLE_RETOUR) } catch { return null }
  oublierRetourApresConnexion()
  return v && /^\/autoriser\?[^#\\]*$/.test(v) ? v : null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (token) {
      authAPI.getMe()
        .then((res) => setUser(res.data))
        .catch(() => localStorage.removeItem('token'))
        .finally(() => setLoading(false))
    } else {
      setLoading(false)
    }
  }, [])

  const login = async (email: string, password: string) => {
    const res = await authAPI.login(email, password)
    localStorage.setItem('token', res.data.token)
    setUser(res.data.user)
  }

  const loginWithToken = async (token: string) => {
    localStorage.setItem('token', token)
    const res = await authAPI.getMe()
    setUser(res.data)
  }

  const logout = async () => {
    try { await authAPI.logout() } catch (_) {}
    localStorage.removeItem('token')
    localStorage.removeItem('akili_selected_sci')
    queryClient.clear()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, loginWithToken, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
