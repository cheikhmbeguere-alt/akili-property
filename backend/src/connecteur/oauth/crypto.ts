import { createHash, randomBytes, timingSafeEqual } from 'crypto';

// Primitives du connecteur Claude. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.

/** Un secret opaque : 32 octets tires au hasard, en base64url (43 caracteres). */
export function jetonAleatoire(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * L'empreinte stockee a la place du secret (SHA-256 hex). Les secrets sont
 * tires au hasard sur 256 bits : un hachage simple suffit, pas de hachage lent.
 */
export function empreinte(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** RFC 7636 : verificateur de 43 a 128 caracteres non reserves. */
const VERIFICATEUR = /^[A-Za-z0-9\-._~]{43,128}$/;

/** PKCE S256 : base64url(SHA-256(verifier)) doit valoir le defi, compare a temps constant. */
export function verifierPkce(verifier: string, challenge: string): boolean {
  if (typeof verifier !== 'string' || typeof challenge !== 'string') return false;
  if (!VERIFICATEUR.test(verifier)) return false;
  const a = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}
