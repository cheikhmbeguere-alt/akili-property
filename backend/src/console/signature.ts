// src/console/signature.ts
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Request } from 'express'

/**
 * Authentification des appels de la console.
 *
 * ⚠️ Recopie A L'IDENTIQUE dans chaque application branchee (logique reprise
 * d'akili-pilot) ; seule la plomberie change : Express au lieu de la Request
 * web. Le chemin signe est `req.originalUrl`, chemin et requete tels que recus.
 *
 * La console signe `METHODE\nchemin?requete\ndate\nnonce` (les POST ajoutent
 * une 5e ligne : sha256 hex du corps brut) avec la cle de
 * l'application. L'application garde la cle ELLE-MEME (CONSOLE_CLE) : verifier
 * un HMAC exige la cle, une empreinte ne suffirait pas.
 */
const ECART_MAX_MS = 60_000
const MEMOIRE_NONCE_MS = 120_000
const nonces = new Map<string, number>()
let avertiCleCourte = false

/**
 * GET : `METHODE\nchemin?requete\ndate\nnonce` (lot 1, inchange).
 * POST : une 5e ligne, l'empreinte sha256 hex du corps BRUT. Sans elle, un
 * corps modifie en route garderait une signature valide.
 */
export function signerRequete(cle: string, methode: string, cheminEtRequete: string, date: string, nonce: string, corps?: string): string {
  const m = methode.toUpperCase()
  const base = `${m}\n${cheminEtRequete}\n${date}\n${nonce}`
  const chaine = m === 'POST' ? `${base}\n${createHash('sha256').update(corps ?? '', 'utf8').digest('hex')}` : base
  return createHmac('sha256', cle).update(chaine).digest('hex')
}

export function oublierNonces(): void {
  nonces.clear()
}

function egal(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8')
  const y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Statut du refus (404 fonction eteinte, 401 signature), ou null si l'appel est authentifie. */
export type RefusConsole = 401 | 404 | null

export function verifierRequeteConsole(req: Request, maintenant: Date = new Date(), corps?: string): RefusConsole {
  const cles = [process.env.CONSOLE_CLE, process.env.CONSOLE_CLE_PRECEDENTE].filter((c): c is string => !!c && c.length >= 32)
  const brute = process.env.CONSOLE_CLE
  if (brute && brute.length < 32 && !avertiCleCourte) {
    avertiCleCourte = true
    // eslint-disable-next-line no-console
    console.warn('[console] CONSOLE_CLE ignoree : moins de 32 caracteres')
  }
  if (cles.length === 0) return 404

  const date = req.get('x-console-date') ?? ''
  const nonce = req.get('x-console-nonce') ?? ''
  const signature = req.get('x-console-signature') ?? ''
  if (!date || !nonce || !signature || nonce.length > 64) return 401

  const t = Date.parse(date)
  if (Number.isNaN(t) || Math.abs(maintenant.getTime() - t) > ECART_MAX_MS) return 401

  const chemin = req.originalUrl
  const valide = cles.some((cle) => egal(signerRequete(cle, req.method, chemin, date, nonce, corps), signature))
  if (!valide) return 401

  // Le nonce n'est retenu qu'APRES une signature valide : un inconnu ne peut
  // pas remplir la memoire avec des nonces arbitraires.
  const limite = maintenant.getTime() - MEMOIRE_NONCE_MS
  for (const [n, vu] of nonces) if (vu < limite) nonces.delete(n)
  if (nonces.has(nonce)) return 401
  nonces.set(nonce, maintenant.getTime())
  return null
}
