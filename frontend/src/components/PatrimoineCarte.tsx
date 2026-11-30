import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import FicheImmeuble from './FicheImmeuble'
import type { ImmeubleCarte } from './Patrimoine3D'

// Carte réelle du patrimoine : fond sombre OpenFreeMap (sans clé, bâtiments en
// relief), un repère par immeuble. Anneau or = part louée, pastille rouge =
// impayé, ambre = fin de bail sous 6 mois. Boutons par ville pour s'y rendre.

const STYLE = 'https://tiles.openfreemap.org/styles/dark'

export interface Ville { nom: string; immeubles: ImmeubleCarte[] }

function cadrer(carte: maplibregl.Map, liste: ImmeubleCarte[], calme: boolean) {
  const points = liste.filter(i => i.latitude != null && i.longitude != null)
  if (points.length === 0) return
  const bornes = new maplibregl.LngLatBounds()
  points.forEach(i => bornes.extend([i.longitude!, i.latitude!]))
  const etendue = Math.max(bornes.getEast() - bornes.getWest(), bornes.getNorth() - bornes.getSouth())
  carte.fitBounds(bornes, {
    padding: { top: 150, bottom: 90, left: 80, right: 80 },
    maxZoom: points.length === 1 ? 16.8 : 16.2,
    pitch: etendue > 1 ? 0 : 55,   // vue à plat à l'échelle du pays, inclinée dans une ville
    bearing: etendue > 1 ? 0 : -17,
    duration: calme ? 0 : 1600,
  })
}

function repere(imm: ImmeubleCarte): HTMLDivElement {
  const taille = Math.round(Math.min(34, 18 + Math.sqrt(Math.max(1, imm.nb_lots)) * 3))
  const taux = imm.nb_lots > 0 ? imm.nb_loues / imm.nb_lots : 0
  // Conteneur : MapLibre le positionne par transform, on n'y touche pas.
  // Le disque intérieur porte l'effet de survol.
  const el = document.createElement('div')
  el.style.cssText = `width:${taille}px;height:${taille}px;cursor:pointer`
  const disque = document.createElement('div')
  disque.className = 'disque'
  disque.style.cssText = `width:100%;height:100%;border-radius:50%;position:relative;`
    + `background:conic-gradient(#AF9500 ${taux * 360}deg, #4A4A4A 0deg);`
    + 'box-shadow:0 0 0 2px #000, 0 0 18px rgba(175,149,0,.55);transition:transform .15s'
  const coeur = document.createElement('div')
  coeur.style.cssText = `position:absolute;inset:${Math.round(taille * 0.28)}px;border-radius:50%;background:#000`
  disque.appendChild(coeur)
  el.appendChild(disque)
  if (imm.nb_impayes > 0 || imm.nb_fins_proches > 0) {
    const alerte = document.createElement('div')
    alerte.style.cssText = `position:absolute;top:-3px;right:-3px;width:10px;height:10px;transform:rotate(45deg);`
      + `background:${imm.nb_impayes > 0 ? '#B3261E' : '#B26A00'};box-shadow:0 0 0 1.5px #000`
    disque.appendChild(alerte)
  }
  return el
}

export default function PatrimoineCarte({ immeubles, villes, ville }: {
  immeubles: ImmeubleCarte[]
  villes: Ville[]
  ville: string | null // null = toutes
}) {
  const navigate = useNavigate()
  const hote = useRef<HTMLDivElement>(null)
  const carteRef = useRef<maplibregl.Map | null>(null)
  const [survol, setSurvol] = useState<{ imm: ImmeubleCarte; x: number; y: number } | null>(null)
  const [erreur, setErreur] = useState(false)
  const calme = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    if (!hote.current) return
    const carte = new maplibregl.Map({
      container: hote.current,
      style: STYLE,
      center: [2.35, 46.6],
      zoom: 4.6,
      attributionControl: { compact: false },
      dragRotate: true,
    })
    carteRef.current = carte
    if (import.meta.env.DEV) (window as any).__carteAkili = carte
    carte.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')
    // Fond de carte injoignable : message au bout de 12 s sans chargement
    const delai = window.setTimeout(() => { if (!carte.loaded()) setErreur(true) }, 12000)

    carte.on('load', () => {
      window.clearTimeout(delai)
      setErreur(false)
      // Bâtiments en relief, gris sombre : les nôtres ressortent en or par-dessus
      if (!carte.getLayer('batiments-3d')) {
        carte.addLayer({
          id: 'batiments-3d',
          type: 'fill-extrusion',
          source: 'openmaptiles',
          'source-layer': 'building',
          minzoom: 14,
          paint: {
            'fill-extrusion-color': '#2B2B2B',
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.85,
          },
        })
      }
    })

    const marqueurs = immeubles
      .filter(i => i.latitude != null && i.longitude != null)
      .map(imm => {
        const el = repere(imm)
        el.addEventListener('mouseenter', () => {
          ;(el.firstChild as HTMLElement).style.transform = 'scale(1.18)'
          const p = carte.project([imm.longitude!, imm.latitude!])
          setSurvol({ imm, x: p.x, y: p.y })
        })
        el.addEventListener('mouseleave', () => { (el.firstChild as HTMLElement).style.transform = ''; setSurvol(null) })
        el.addEventListener('click', () => navigate('/etat-locatif'))
        const marqueur = new maplibregl.Marker({ element: el }).setLngLat([imm.longitude!, imm.latitude!]).addTo(carte)
        // après le constructeur, qui pose son propre libellé générique
        el.setAttribute('aria-label', `${imm.nom}, ${imm.nb_loues} lots loués sur ${imm.nb_lots}`)
        return marqueur
      })
    carte.on('movestart', () => setSurvol(null))

    return () => {
      window.clearTimeout(delai)
      marqueurs.forEach(m => m.remove())
      carte.remove()
      carteRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [immeubles])

  // Ville choisie (ou toutes) : on s'y rend
  useEffect(() => {
    const carte = carteRef.current
    if (!carte) return
    const cible = ville ? villes.find(v => v.nom === ville)?.immeubles ?? immeubles : immeubles
    const aller = () => cadrer(carte, cible, calme)
    if (carte.loaded()) aller(); else carte.once('load', aller)
  }, [ville, villes, immeubles, calme])

  return (
    <div className="carte-akili absolute inset-0">
      <div ref={hote} className="h-full w-full" />
      {erreur && (
        <p className="absolute inset-x-0 top-1/2 text-center font-['Inter',sans-serif] text-sm text-[#A3A3A3]">
          Le fond de carte est momentanément indisponible. La maquette 3D reste accessible.
        </p>
      )}
      {survol && (
        <FicheImmeuble imm={survol.imm}
          gauche={Math.min(survol.x + 20, (hote.current?.clientWidth ?? 600) - 300)} haut={Math.max(8, survol.y - 60)} />
      )}
    </div>
  )
}
