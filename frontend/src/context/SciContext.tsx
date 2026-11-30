import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { sciAPI } from '../services/api'

interface SciItem {
  id: number
  name: string
  code: string
  tenant_id?: number | null
  tenant_name?: string | null
}

interface SciContextType {
  sciList: SciItem[]
  selectedSciId: number | null  // null = toutes les SCI
  setSelectedSciId: (id: number | null) => void
  // Filtre « Client » (superadmin) : null = tous les clients
  selectedClientId: number | null
  setSelectedClientId: (id: number | null) => void
  isLoading: boolean
}

const SciContext = createContext<SciContextType>({
  sciList: [],
  selectedSciId: null,
  setSelectedSciId: () => {},
  selectedClientId: null,
  setSelectedClientId: () => {},
  isLoading: false,
})

export const useSci = () => useContext(SciContext)

const STORAGE_KEY = 'akili_selected_sci'
// Lu aussi par l'intercepteur de services/api.ts
export const CLIENT_KEY = 'akili_selected_client'
const lire = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }

export function SciProvider({ children }: { children: ReactNode }) {
  const [selectedSciId, setSelectedSciIdState] = useState<number | null>(() => {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored ? parseInt(stored) : null
  })

  const queryClient = useQueryClient()
  const [selectedClientId, setSelectedClientIdState] = useState<number | null>(() => {
    const v = lire(CLIENT_KEY)
    return v ? parseInt(v) : null
  })

  const { data: sciList = [], isLoading } = useQuery<SciItem[]>({
    queryKey: ['sci-list-global', selectedClientId],
    queryFn: () => sciAPI.getAll().then(r => r.data),
    staleTime: 5 * 60_000,
  })

  // Si l'utilisateur n'a accès qu'à une seule SCI → la sélectionner automatiquement
  useEffect(() => {
    if (sciList.length === 1 && selectedSciId === null) {
      setSelectedSciIdState(sciList[0].id)
      localStorage.setItem(STORAGE_KEY, String(sciList[0].id))
    }
    // Si la SCI sélectionnée n'est plus accessible → reset
    if (selectedSciId !== null && sciList.length > 0) {
      const stillAllowed = sciList.some((s: SciItem) => s.id === selectedSciId)
      if (!stillAllowed) {
        setSelectedSciIdState(null)
        localStorage.removeItem(STORAGE_KEY)
      }
    }
  }, [sciList])

  const setSelectedSciId = (id: number | null) => {
    setSelectedSciIdState(id)
    if (id === null) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, String(id))
  }

  // Changer de client : la société choisie n'a plus de sens, et toutes les
  // données en cache (calculées pour l'ancien périmètre) sont rechargées.
  const setSelectedClientId = (id: number | null) => {
    setSelectedClientIdState(id)
    try { if (id === null) localStorage.removeItem(CLIENT_KEY); else localStorage.setItem(CLIENT_KEY, String(id)) } catch { /* sans stockage */ }
    setSelectedSciId(null)
    queryClient.invalidateQueries()
  }

  return (
    <SciContext.Provider value={{ sciList, selectedSciId, setSelectedSciId, selectedClientId, setSelectedClientId, isLoading }}>
      {children}
    </SciContext.Provider>
  )
}
