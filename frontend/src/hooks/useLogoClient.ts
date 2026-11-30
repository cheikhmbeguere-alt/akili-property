import { useEffect, useState } from 'react'
import { clientLogosAPI } from '../services/api'

// Logo d'un client (tenant), chargé avec la session (l'API exige le jeton, une
// balise <img> seule ne l'enverrait pas). null tant qu'il n'y en a pas.
export function useLogoClient(tenantId: number | null | undefined, version?: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!tenantId) { setUrl(null); return }
    let annule = false
    let objet: string | null = null
    clientLogosAPI.get(tenantId)
      .then(r => { if (!annule) { objet = URL.createObjectURL(r.data); setUrl(objet) } })
      .catch(() => { if (!annule) setUrl(null) })
    return () => { annule = true; if (objet) URL.revokeObjectURL(objet) }
  }, [tenantId, version])
  return url
}
