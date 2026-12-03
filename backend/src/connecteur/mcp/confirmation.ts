import pool from '../../config/database';
import { empreinte, jetonAleatoire } from '../oauth/crypto';
import type { Appelant } from './contexte';

// Confirmation d'une ecriture du connecteur Claude (spec § 7) : le premier
// appel d'un outil d'ecriture rend un jeton ; seul un second appel portant ce
// jeton ecrit. Le jeton est a usage unique, valable 10 minutes, lie a la
// personne, a l'outil et a l'empreinte exacte des arguments. Seule son
// empreinte est stockee (mcp_confirmations, migration 027).
// Les requetes passent par `pool` : dans un outil, elles tournent dans la
// transaction d'`executer` (une ecriture qui leve annule aussi la consommation).

export const DUREE_CONFIRMATION_MIN = 10;

/** JSON a cles triees (recursif) : deux objets egaux donnent le meme texte. */
function canonique(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonique).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonique(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Empreinte des arguments, sans la cle `confirmation`. Le client (tenant) du
 * jeton y entre aussi : un superadmin connecte a deux clients ne peut pas
 * confirmer chez l'un un apercu obtenu chez l'autre.
 */
function empreinteArgs(a: Appelant, args: object): string {
  const { confirmation: _ignoree, ...reste } = args as Record<string, unknown>;
  return empreinte(canonique({ tenant: a.tenantId, args: reste }));
}

/**
 * Empreinte de l'instantane montre dans l'apercu (valeurs « avant » des champs
 * touches). Stockee a cote de celle des arguments, sous la forme
 * `<empreinte des arguments>:<empreinte de l'instantane>`.
 */
export function empreinteInstantane(instantane: unknown): string {
  return empreinte(canonique(instantane ?? null));
}

/**
 * Delivre un jeton de confirmation pour `outil`, ces arguments exacts et, le
 * cas echeant, l'instantane des donnees montrees dans l'apercu.
 */
export async function preparer(a: Appelant, outil: string, args: object, instantane?: unknown): Promise<string> {
  const jeton = jetonAleatoire();
  await pool.query(`DELETE FROM mcp_confirmations WHERE user_id = $1 AND expire_le < now()`, [a.userId]);
  await pool.query(
    `INSERT INTO mcp_confirmations (empreinte, user_id, outil, empreinte_args, expire_le)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
    [empreinte(jeton), a.userId, outil, `${empreinteArgs(a, args)}:${empreinteInstantane(instantane)}`, DUREE_CONFIRMATION_MIN],
  );
  return jeton;
}

/**
 * Consomme le jeton s'il est valide pour cette personne, cet outil et ces
 * arguments ; rend alors l'empreinte de l'instantane de l'apercu (a comparer
 * a l'etat relu), sinon null. Une seule instruction : deux appels simultanes
 * ne peuvent pas reussir tous les deux (le second attend le verrou de ligne
 * puis ne trouve plus `utilisee_le IS NULL`).
 */
export async function consommer(a: Appelant, outil: string, args: object, jeton: string): Promise<string | null> {
  if (typeof jeton !== 'string' || !jeton) return null;
  const r = await pool.query<{ instantane: string }>(
    `UPDATE mcp_confirmations SET utilisee_le = now()
      WHERE empreinte = $1 AND user_id = $2 AND outil = $3 AND split_part(empreinte_args, ':', 1) = $4
        AND utilisee_le IS NULL AND expire_le > now()
      RETURNING split_part(empreinte_args, ':', 2) AS instantane`,
    [empreinte(jeton), a.userId, outil, empreinteArgs(a, args)],
  );
  return r.rows[0]?.instantane ?? null;
}
