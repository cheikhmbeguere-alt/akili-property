import { rawPool } from '../config/database';
import { appareilDe } from './appareil';

/**
 * Journal des connexions lu par la console Increase (table journal_connexion,
 * migration 023). Une ligne par connexion réussie ; détail gardé 30 jours,
 * purgé au fil de l'eau (pas de cron de plus). Écrit sur le pool brut : la
 * table n'a pas de RLS et la connexion n'a pas encore de contexte utilisateur.
 */
export const RETENTION_JOURS = 30;
const JOUR = 86_400_000;

export type Moyen = 'mot_de_passe' | 'microsoft' | 'lien' | 'autre';

/** Une connexion réussie. Ne lève jamais : le journal ne doit pas empêcher d'entrer. */
export async function noterConnexion(p: { userId: number; moyen: Moyen; ua?: string | null; maintenant?: Date }): Promise<void> {
  try {
    await rawPool.query(
      'INSERT INTO journal_connexion (user_id, moyen, appareil, le) VALUES ($1, $2, $3, $4)',
      [p.userId, p.moyen, appareilDe(p.ua), p.maintenant ?? new Date()]
    );
    // Purge au fil de l'eau (une écriture sur 50).
    if (Math.random() < 0.02) await purgerJournal(p.maintenant);
  } catch (e) {
    console.error('[activite] connexion non journalisée', e instanceof Error ? e.name : 'inconnue');
  }
}

/** Efface ce qui a plus de 30 jours. */
export async function purgerJournal(maintenant = new Date()): Promise<number> {
  const avant = new Date(maintenant.getTime() - RETENTION_JOURS * JOUR);
  const r = await rawPool.query('DELETE FROM journal_connexion WHERE le < $1', [avant]);
  return r.rowCount ?? 0;
}
