import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { fmtMontant } from './ui'

// Maquette 3D du patrimoine (accueil) : chaque immeuble est un volume placé à
// sa vraie position, regroupé par ville sur un plateau. La part dorée du
// volume = taux d'occupation ; repère rouge = impayé, ambre = fin de bail
// sous 6 mois. Charte AKILI : fond noir, or #AF9500, Poppins / Inter.

export interface ImmeubleCarte {
  id: number
  nom: string
  adresse: string
  ville: string | null
  code_postal: string | null
  latitude: number | null
  longitude: number | null
  scis: string | null
  nb_lots: number
  nb_loues: number
  etage_max: number
  loyer_mensuel: number
  nb_impayes: number
  nb_fins_proches: number
}

const OR = 0xaf9500
const NOIR_VERRE = 0x2b2b2b
const GRIS = 0x4a4a4a
const ROUGE = 0xb3261e
const AMBRE = 0xb26a00

interface Place { imm: ImmeubleCarte; x: number; z: number; largeur: number; hauteur: number }
interface Plateau { nom: string; cx: number; rayon: number; places: Place[] }

// Ville lisible pour regrouper : « Paris 11 » → « Paris », « Marseille 1er » → « Marseille »
const villeDe = (v: string | null) => (v ?? 'Sans ville').replace(/\s+(\d+(er|e|eme|ème)?)$/i, '').trim()

// Regroupe par ville, projette lon/lat en mètres autour du centre de la ville,
// met à l'échelle du plateau et écarte les immeubles trop proches.
function disposer(immeubles: ImmeubleCarte[]): Plateau[] {
  const parVille = new Map<string, ImmeubleCarte[]>()
  for (const i of immeubles) {
    if (i.latitude == null || i.longitude == null) continue
    const v = villeDe(i.ville)
    parVille.set(v, [...(parVille.get(v) ?? []), i])
  }
  const villes = [...parVille.entries()].sort((a, b) => b[1].length - a[1].length)
  const plateaux: Plateau[] = []
  let curseur = 0
  for (const [nom, liste] of villes) {
    const lat0 = liste.reduce((s, i) => s + i.latitude!, 0) / liste.length
    const lon0 = liste.reduce((s, i) => s + i.longitude!, 0) / liste.length
    const m = liste.map(i => ({
      x: (i.longitude! - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180),
      z: -(i.latitude! - lat0) * 110540,
    }))
    const etendue = Math.max(1, ...m.map(p => Math.hypot(p.x, p.z)))
    const rayonCible = Math.min(7, 1.8 + liste.length * 0.75)
    const places: Place[] = liste.map((imm, k) => ({
      imm,
      x: (m[k].x / etendue) * rayonCible * (liste.length > 1 ? 1 : 0),
      z: (m[k].z / etendue) * rayonCible * (liste.length > 1 ? 1 : 0),
      largeur: Math.min(2.6, 1.3 + Math.sqrt(Math.max(1, imm.nb_lots)) * 0.3),
      hauteur: 1.1 + 0.75 * (Math.max(0, imm.etage_max) + 1),
    }))
    // Écartement : deux immeubles voisins (27 et 29 La Canebière) ne se chevauchent pas
    for (let it = 0; it < 60; it++) {
      for (let a = 0; a < places.length; a++) for (let b = a + 1; b < places.length; b++) {
        const pa = places[a], pb = places[b]
        const min = (pa.largeur + pb.largeur) / 2 + 1.1
        let dx = pb.x - pa.x, dz = pb.z - pa.z
        let d = Math.hypot(dx, dz)
        if (d >= min) continue
        if (d < 1e-3) { dx = Math.cos(a + b); dz = Math.sin(a + b); d = 1 }
        const pousse = (min - d) / 2
        pa.x -= (dx / d) * pousse; pa.z -= (dz / d) * pousse
        pb.x += (dx / d) * pousse; pb.z += (dz / d) * pousse
      }
    }
    const rayon = Math.max(3, ...places.map(p => Math.hypot(p.x, p.z) + p.largeur)) + 1.2
    const cx = curseur + rayon
    places.forEach(p => { p.x += cx })
    plateaux.push({ nom, cx, rayon, places })
    curseur = cx + rayon + 3
  }
  // Centrer l'ensemble sur l'origine
  const decalage = curseur > 0 ? (curseur - 3) / 2 : 0
  plateaux.forEach(pl => { pl.cx -= decalage; pl.places.forEach(p => { p.x -= decalage }) })
  return plateaux
}

export default function Patrimoine3D({ immeubles }: { immeubles: ImmeubleCarte[] }) {
  const navigate = useNavigate()
  const hote = useRef<HTMLDivElement>(null)
  const etiquettes = useRef<HTMLDivElement>(null)
  const [survol, setSurvol] = useState<{ imm: ImmeubleCarte; x: number; y: number } | null>(null)

  const plateaux = useMemo(() => disposer(immeubles), [immeubles])
  const places = plateaux.flatMap(p => p.places)
  const sansPosition = immeubles.length - places.length

  useEffect(() => {
    const el = hote.current
    if (!el || places.length === 0) return
    const calme = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(el.clientWidth, el.clientHeight)
    renderer.setClearColor(0x000000)
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0x000000, 40, 90)
    const largeurTotale = plateaux.reduce((s, p) => Math.max(s, Math.abs(p.cx) + p.rayon), 6)
    const camera = new THREE.PerspectiveCamera(38, el.clientWidth / el.clientHeight, 0.1, 300)
    camera.position.set(0, largeurTotale * 0.8 + 6, largeurTotale * 1.12 + 7)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI * 0.44
    controls.minDistance = 6
    controls.maxDistance = 90
    controls.autoRotate = !calme
    controls.autoRotateSpeed = 0.35
    controls.target.set(0, 0.8, 0)

    scene.add(new THREE.AmbientLight(0xffffff, 0.8))
    const soleil = new THREE.DirectionalLight(0xffffff, 2.1)
    soleil.position.set(12, 22, 10)
    scene.add(soleil)
    const contre = new THREE.DirectionalLight(0xe9da99, 0.5)
    contre.position.set(-14, 8, -12)
    scene.add(contre)

    const aJeter: { dispose: () => void }[] = []
    const garder = <T extends { dispose: () => void }>(o: T) => { aJeter.push(o); return o }

    // Plateaux par ville : dalle sombre, anneau or fin, quadrillage discret
    const matDalle = garder(new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }))
    const matAnneau = garder(new THREE.LineBasicMaterial({ color: OR, transparent: true, opacity: 0.55 }))
    for (const pl of plateaux) {
      const dalle = new THREE.Mesh(garder(new THREE.CylinderGeometry(pl.rayon, pl.rayon, 0.18, 72)), matDalle)
      dalle.position.set(pl.cx, -0.09, 0)
      scene.add(dalle)
      const cercle = new THREE.LineLoop(garder(new THREE.BufferGeometry().setFromPoints(
        Array.from({ length: 96 }, (_, k) => new THREE.Vector3(Math.cos((k / 96) * Math.PI * 2) * pl.rayon, 0.01, Math.sin((k / 96) * Math.PI * 2) * pl.rayon)))), matAnneau)
      cercle.position.set(pl.cx, 0, 0)
      scene.add(cercle)
      const grille = new THREE.PolarGridHelper(pl.rayon - 0.2, 12, Math.max(3, Math.round(pl.rayon / 1.5)), 64, 0x2b2b2b, 0x2b2b2b)
      grille.position.set(pl.cx, 0.005, 0)
      ;(grille.material as THREE.Material).transparent = true
      ;(grille.material as THREE.Material).opacity = 0.6
      garder(grille.geometry); garder(grille.material as THREE.Material)
      scene.add(grille)
    }

    // Immeubles
    const matOr = garder(new THREE.MeshStandardMaterial({ color: OR, metalness: 0.45, roughness: 0.35 }))
    const matVerre = garder(new THREE.MeshStandardMaterial({ color: NOIR_VERRE, metalness: 0.2, roughness: 0.6 }))
    const matVacant = garder(new THREE.MeshStandardMaterial({ color: GRIS, metalness: 0.1, roughness: 0.8 }))
    const matArete = garder(new THREE.LineBasicMaterial({ color: OR, transparent: true, opacity: 0.4 }))
    const matSurvol = garder(new THREE.LineBasicMaterial({ color: 0xffffff }))
    const matRouge = garder(new THREE.MeshStandardMaterial({ color: ROUGE, emissive: ROUGE, emissiveIntensity: 0.6 }))
    const matAmbre = garder(new THREE.MeshStandardMaterial({ color: AMBRE, emissive: AMBRE, emissiveIntensity: 0.5 }))
    const geoRepere = garder(new THREE.OctahedronGeometry(0.28))

    const cibles: THREE.Object3D[] = []
    const reperes: { m: THREE.Mesh; base: number; phase: number }[] = []
    const aretes = new Map<number, THREE.LineSegments>()
    for (const p of places) {
      const { imm, largeur: w, hauteur: h } = p
      const groupe = new THREE.Group()
      groupe.position.set(p.x, 0, p.z)
      const taux = imm.nb_lots > 0 ? imm.nb_loues / imm.nb_lots : 0
      const hOr = h * taux
      if (taux === 0) {
        const vide = new THREE.Mesh(garder(new THREE.BoxGeometry(w, h, w)), matVacant)
        vide.position.y = h / 2
        groupe.add(vide)
      } else {
        const bas = new THREE.Mesh(garder(new THREE.BoxGeometry(w, hOr, w)), matOr)
        bas.position.y = hOr / 2
        groupe.add(bas)
        if (h - hOr > 0.01) {
          const haut = new THREE.Mesh(garder(new THREE.BoxGeometry(w, h - hOr, w)), matVerre)
          haut.position.y = hOr + (h - hOr) / 2
          groupe.add(haut)
        }
      }
      const contour = new THREE.LineSegments(garder(new THREE.EdgesGeometry(garder(new THREE.BoxGeometry(w, h, w)))), matArete)
      contour.position.y = h / 2
      groupe.add(contour)
      aretes.set(imm.id, contour)
      // zone de survol = volume entier
      const zone = new THREE.Mesh(garder(new THREE.BoxGeometry(w, h, w)), garder(new THREE.MeshBasicMaterial({ visible: false })))
      zone.position.y = h / 2
      zone.userData.imm = imm
      groupe.add(zone)
      cibles.push(zone)
      if (imm.nb_impayes > 0 || imm.nb_fins_proches > 0) {
        const r = new THREE.Mesh(geoRepere, imm.nb_impayes > 0 ? matRouge : matAmbre)
        r.position.y = h + 0.6
        groupe.add(r)
        reperes.push({ m: r, base: h + 0.6, phase: imm.id })
      }
      scene.add(groupe)
    }

    // Étiquettes de ville (HTML, suivies à l'écran)
    const conteneur = etiquettes.current!
    conteneur.replaceChildren()
    const libelles = plateaux.map(pl => {
      const d = document.createElement('div')
      d.className = 'pointer-events-none absolute -translate-x-1/2 whitespace-nowrap text-center'
      // textContent : le nom de ville vient de la base, jamais interprété comme du HTML
      const ville = document.createElement('div')
      ville.style.cssText = 'font-family:Poppins,sans-serif;font-weight:600;font-size:11px;letter-spacing:.18em;color:#AF9500;text-transform:uppercase'
      ville.textContent = pl.nom
      const nombre = document.createElement('div')
      nombre.style.cssText = 'font-family:Inter,sans-serif;font-size:11px;color:#A3A3A3'
      nombre.textContent = `${pl.places.length} immeuble${pl.places.length > 1 ? 's' : ''}`
      d.append(ville, nombre)
      conteneur.appendChild(d)
      return { d, pos: new THREE.Vector3(pl.cx, 0, pl.rayon + 0.9) }
    })

    // Survol et clic
    const rayon = new THREE.Raycaster()
    const souris = new THREE.Vector2()
    let survole: ImmeubleCarte | null = null
    let appui = { x: 0, y: 0 }
    const surMouvement = (e: PointerEvent) => {
      const b = renderer.domElement.getBoundingClientRect()
      souris.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1)
      rayon.setFromCamera(souris, camera)
      const imm = (rayon.intersectObjects(cibles)[0]?.object.userData.imm as ImmeubleCarte | undefined) ?? null
      if (survole?.id !== imm?.id) {
        if (survole) aretes.get(survole.id)!.material = matArete
        if (imm) aretes.get(imm.id)!.material = matSurvol
        survole = imm
        controls.autoRotate = !calme && !imm
      }
      renderer.domElement.style.cursor = imm ? 'pointer' : 'grab'
      setSurvol(imm ? { imm, x: e.clientX - b.left, y: e.clientY - b.top } : null)
    }
    const surSortie = () => { if (survole) aretes.get(survole.id)!.material = matArete; survole = null; setSurvol(null); controls.autoRotate = !calme }
    const surAppui = (e: PointerEvent) => { appui = { x: e.clientX, y: e.clientY } }
    const surClic = (e: PointerEvent) => {
      if (survole && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) < 5) navigate('/etat-locatif')
    }
    renderer.domElement.addEventListener('pointermove', surMouvement)
    renderer.domElement.addEventListener('pointerleave', surSortie)
    renderer.domElement.addEventListener('pointerdown', surAppui)
    renderer.domElement.addEventListener('pointerup', surClic)

    const redim = new ResizeObserver(() => {
      camera.aspect = el.clientWidth / el.clientHeight
      camera.updateProjectionMatrix()
      renderer.setSize(el.clientWidth, el.clientHeight)
    })
    redim.observe(el)

    const v = new THREE.Vector3()
    let cadre = 0
    const horloge = new THREE.Clock()
    const boucle = () => {
      cadre = requestAnimationFrame(boucle)
      const t = horloge.getElapsedTime()
      if (!calme) reperes.forEach(r => { r.m.position.y = r.base + Math.sin(t * 2 + r.phase) * 0.12; r.m.rotation.y = t })
      controls.update()
      renderer.render(scene, camera)
      for (const l of libelles) {
        v.copy(l.pos).project(camera)
        l.d.style.left = `${((v.x + 1) / 2) * el.clientWidth}px`
        l.d.style.top = `${((1 - v.y) / 2) * el.clientHeight}px`
        l.d.style.opacity = v.z < 1 ? '1' : '0'
      }
    }
    boucle()

    return () => {
      cancelAnimationFrame(cadre)
      redim.disconnect()
      renderer.domElement.removeEventListener('pointermove', surMouvement)
      renderer.domElement.removeEventListener('pointerleave', surSortie)
      renderer.domElement.removeEventListener('pointerdown', surAppui)
      renderer.domElement.removeEventListener('pointerup', surClic)
      controls.dispose()
      aJeter.forEach(o => o.dispose())
      renderer.dispose()
      renderer.domElement.remove()
      conteneur.replaceChildren()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plateaux])

  if (places.length === 0) return null

  const nbVilles = plateaux.length
  const totalLots = places.reduce((s, p) => s + p.imm.nb_lots, 0)
  const totalLoues = places.reduce((s, p) => s + p.imm.nb_loues, 0)

  return (
    <section className="relative mb-6 overflow-hidden rounded-[4px] bg-black" aria-label="Carte 3D du patrimoine">
      <div ref={hote} className="h-[460px] w-full md:h-[520px]" />
      <div ref={etiquettes} className="pointer-events-none absolute inset-0" />

      {/* En-tête */}
      <div className="pointer-events-none absolute left-6 top-5">
        <div className="mb-2 h-[3px] w-12 bg-[#AF9500]" />
        <p className="font-['Poppins',sans-serif] text-[11px] font-semibold uppercase tracking-[0.18em] text-[#AF9500]">Votre patrimoine</p>
        <p className="mt-1 font-['Poppins',sans-serif] text-xl font-semibold text-white">
          {places.length} immeuble{places.length > 1 ? 's' : ''} · {nbVilles} ville{nbVilles > 1 ? 's' : ''}
        </p>
        <p className="mt-0.5 font-['Inter',sans-serif] text-sm text-[#A3A3A3]">
          {totalLoues} lot{totalLoues > 1 ? 's' : ''} loué{totalLoues > 1 ? 's' : ''} sur {totalLots}
        </p>
      </div>

      {/* Légende */}
      <div className="pointer-events-none absolute right-6 top-6 hidden flex-col items-start gap-1.5 font-['Inter',sans-serif] text-xs text-[#CFCFCF] md:flex">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[1px] bg-[#AF9500]" />Part louée</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[1px] bg-[#4A4A4A]" />Vacant</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-[#B3261E]" />Impayé</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-[#B26A00]" />Fin de bail sous 6 mois</span>
      </div>
      {sansPosition > 0 && (
        <p className="pointer-events-none absolute bottom-4 right-6 font-['Inter',sans-serif] text-xs text-[#6B6B6B]">
          {sansPosition} immeuble{sansPosition > 1 ? 's' : ''} sans adresse localisable
        </p>
      )}

      {/* Fiche au survol */}
      {survol && (
        <div className="pointer-events-none absolute z-10 w-64 rounded-[2px] border-l-[3px] border-[#AF9500] bg-white px-4 py-3 font-['Inter',sans-serif] text-sm text-[#111111] shadow-xl"
          style={{ left: Math.min(survol.x + 16, (hote.current?.clientWidth ?? 600) - 272), top: Math.max(8, survol.y - 40) }}>
          <p className="font-['Poppins',sans-serif] font-semibold">{survol.imm.nom}</p>
          <p className="text-xs text-[#6B6B6B]">{[survol.imm.code_postal, survol.imm.ville].filter(Boolean).join(' ')}{survol.imm.scis ? ` · ${survol.imm.scis}` : ''}</p>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <span className="text-[#6B6B6B]">Occupation</span>
            <span className="text-right tabular-nums">{survol.imm.nb_loues} / {survol.imm.nb_lots} lot{survol.imm.nb_lots > 1 ? 's' : ''}</span>
            <span className="text-[#6B6B6B]">Loyer HT / mois</span>
            <span className="text-right tabular-nums">{fmtMontant(survol.imm.loyer_mensuel, 0)}</span>
          </div>
          {(survol.imm.nb_impayes > 0 || survol.imm.nb_fins_proches > 0) && (
            <div className="mt-2 space-y-1 text-xs">
              {survol.imm.nb_impayes > 0 && <p className="rounded-[2px] bg-[#F8E3E1] px-2 py-0.5 text-[#B3261E]">{survol.imm.nb_impayes > 1 ? `${survol.imm.nb_impayes} baux` : '1 bail'} en impayé</p>}
              {survol.imm.nb_fins_proches > 0 && <p className="rounded-[2px] bg-[#FBEBD6] px-2 py-0.5 text-[#B26A00]">{survol.imm.nb_fins_proches} fin{survol.imm.nb_fins_proches > 1 ? 's' : ''} de bail sous 6 mois</p>}
            </div>
          )}
          <p className="mt-2 text-xs font-medium text-[#756400]">Cliquer pour l'état locatif</p>
        </div>
      )}
    </section>
  )
}
