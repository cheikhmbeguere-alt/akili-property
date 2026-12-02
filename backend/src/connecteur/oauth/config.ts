// Constantes OAuth du connecteur Claude. Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5.

/** Une adresse sans barre(s) finale(s) : `https://x/api/mcp/` vaut `https://x/api/mcp`. */
export const sansBarreFinale = (u: string) => u.replace(/\/+$/, '');

/** Defi PKCE S256 : base64url d'un SHA-256, 43 caracteres. */
export const DEFI_PKCE = /^[A-Za-z0-9_-]{43}$/;

/** L'emetteur OAuth : l'origine publique de l'appli. */
export const EMETTEUR: string = sansBarreFinale(process.env.PUBLIC_URL || 'https://akiliproperty.fr');

/** La seule ressource protegee (RFC 8707) : le serveur MCP. */
export const RESSOURCE: string = sansBarreFinale(process.env.MCP_RESOURCE || `${EMETTEUR}/api/mcp`);

/** Code d'autorisation : 60 s, usage unique. */
export const DUREE_CODE_S = 60;
/** Jeton d'acces : 1 h. */
export const DUREE_ACCES_S = 3600;
/** Jeton de renouvellement : 30 jours, usage unique (rotation). */
export const DUREE_RENOUVELLEMENT_S = 30 * 24 * 3600;

/**
 * La liste blanche des adresses de retour. C'est elle qui empeche un tiers
 * d'inscrire un faux client et de pieger quelqu'un avec une vraie page de
 * consentement akiliproperty. Comparaison au caractere pres.
 */
const RETOURS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

/** Hors production seulement : `OAUTH_RETOURS_DEV`, separees par des virgules (MCP Inspector en local). */
function retoursDev(): string[] {
  if (process.env.NODE_ENV === 'production') return [];
  return (process.env.OAUTH_RETOURS_DEV || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
}

export function retourAutorise(uri: string): boolean {
  return typeof uri === 'string' && (RETOURS.includes(uri) || retoursDev().includes(uri));
}
