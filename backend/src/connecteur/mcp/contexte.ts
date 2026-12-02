// Connecteur Claude : contexte d'execution d'un appel.
//
// Chaque appel de Claude doit voir exactement ce que la personne voit a
// l'ecran : on revalide le jeton, le compte et l'interrupteur du client a
// chaque appel (resoudreAppelant), puis on rejoue ce que font authMiddleware et
// dbContextMiddleware (executer) pour que les controleurs existants tournent
// sous RLS, sans modification (appelerControleur).
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 5, § 6.
import type { Response } from 'express';
import type { AuthRequest } from '../../middleware/auth.middleware';
import { rawPool, requestDbContext, type RequestDbContext } from '../../config/database';
import { verifierAcces } from '../oauth/service';

export type Appelant = {
  userId: number;
  email: string;
  /** `superadmin` seulement pour une connexion « Tous les clients » (spec § 14). */
  role: 'admin' | 'editor' | 'viewer' | 'superadmin';
  /** null = connexion « Tous les clients » : contexte RLS `tenant_id = 0`, comme l'ecran du superadmin. */
  tenantId: number | null;
  /**
   * Vrai si le compte est superadmin : lie a un client, ses appels tournent en
   * `admin` de ce client ; en « Tous les clients », en `superadmin`.
   */
  superadminReel: boolean;
};

/** Vrai pour une connexion « Tous les clients » (spec § 14). */
export const tousClients = (a: Appelant): boolean => a.tenantId === null;

const ROLES_CLIENT = new Set(['admin', 'editor', 'viewer']);

/**
 * Le compte et le client (tenant) lies au jeton. `tenants` est sous RLS
 * forcee : on le lit dans une transaction courte, en lecture seule, avec le
 * contexte superadmin (une connexion neuve, sans variable posee, ne le verrait pas).
 */
async function lireCompteEtClient(userId: number, tenantId: number | null) {
  const c = await rawPool.connect();
  try {
    await c.query('BEGIN READ ONLY');
    await c.query(`SELECT set_config('app.user_id', '0', true), set_config('app.user_role', 'superadmin', true)`);
    const { rows } = await c.query<{
      email: string;
      role: string;
      is_active: boolean | null;
      user_tenant_id: number | null;
      connecteur_claude: string | null;
    }>(
      `SELECT u.email, u.role, u.is_active, u.tenant_id AS user_tenant_id,
              (SELECT t.connecteur_claude FROM tenants t
                WHERE t.id = $2 AND t.is_active IS NOT FALSE) AS connecteur_claude
         FROM users u
        WHERE u.id = $1`,
      [userId, tenantId],
    );
    await c.query('COMMIT');
    return rows[0] ?? null;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/**
 * L'appelant d'un jeton d'acces, ou null si le jeton est invalide, le compte
 * inactif, le client `eteint` (ou inconnu, ou desactive), ou en mode `cabinet` pour un
 * compte non superadmin. Un superadmin est ramene au role `admin` du client
 * choisi au consentement : avec le role `superadmin`, la RLS et
 * `resolveRequestSciIds` laisseraient tout voir quel que soit `app.tenant_id`.
 * Seule exception : un jeton « Tous les clients » (tenant NULL), qui tourne en
 * `superadmin` tant que le compte l'est encore (spec § 14).
 */
export async function resoudreAppelant(jetonBrut: string): Promise<Appelant | null> {
  const acces = await verifierAcces(jetonBrut);
  if (!acces) return null;

  const l = await lireCompteEtClient(acces.userId, acces.tenantId);
  // Comme authMiddleware : is_active NULL compte pour inactif.
  if (!l || !l.is_active) return null;

  // « Tous les clients » (spec § 14) : la personne doit etre TOUJOURS superadmin
  // (relu a chaque appel : un compte retrograde perd l'acces aussitot). Elle voit
  // alors exactement ce que le superadmin voit a l'ecran. L'interrupteur par
  // client ne s'applique pas : c'est l'acces du cabinet lui-meme.
  if (acces.tenantId === null) {
    if (l.role !== 'superadmin') return null;
    return { userId: acces.userId, email: l.email, role: 'superadmin', tenantId: null, superadminReel: true };
  }

  if (l.connecteur_claude !== 'cabinet' && l.connecteur_claude !== 'client') return null;

  if (l.role === 'superadmin') {
    return { userId: acces.userId, email: l.email, role: 'admin', tenantId: acces.tenantId, superadminReel: true };
  }
  if (l.connecteur_claude !== 'client') return null;
  // Defense en profondeur : le compte doit appartenir au client du jeton.
  if (l.user_tenant_id !== acces.tenantId) return null;
  if (!ROLES_CLIENT.has(l.role)) return null;
  return {
    userId: acces.userId,
    email: l.email,
    role: l.role as Appelant['role'],
    tenantId: acces.tenantId,
    superadminReel: false,
  };
}

/**
 * Execute `fn` dans une transaction dediee portant les variables RLS de
 * l'appelant, comme dbContextMiddleware : `pool.query` des controleurs passe
 * par ce client. COMMIT si `fn` aboutit, ROLLBACK si elle leve ; la
 * connexion est toujours rendue (detruite si la transaction n'a pu se clore).
 */
export async function executer<T>(a: Appelant, fn: () => Promise<T>): Promise<T> {
  const client = await rawPool.connect();
  let casse: Error | undefined;
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.user_id',   $1, true),
              set_config('app.user_role', $2, true),
              set_config('app.tenant_id', $3, true)`,
      [String(a.userId), a.role, String(a.tenantId ?? 0)],
    );
    // tenant null (« Tous les clients ») : 0, comme dbContextMiddleware pour le superadmin.
    const ctx: RequestDbContext = {
      client,
      userId: String(a.userId),
      userRole: a.role,
      tenantId: String(a.tenantId ?? 0),
    };
    const resultat = await requestDbContext.run(ctx, fn);
    await client.query('COMMIT');
    return resultat;
  } catch (e) {
    // fn, BEGIN, set_config ou COMMIT en echec. Si meme le ROLLBACK echoue,
    // la connexion est detruite plutot que rendue au pool dans un etat douteux.
    await client.query('ROLLBACK').catch((err: Error) => { casse = err; });
    throw e;
  } finally {
    client.release(casse);
  }
}

export type ReponseControleur = { status: number; corps: any };

/**
 * Appelle un controleur Express existant avec l'appelant en `req.user` et une
 * reponse minimale (`status`, `json`, `send`, `end`, `sendStatus`, `setHeader`)
 * qui capture le statut et le corps. A appeler a l'interieur
 * d'`executer`.
 *
 * On attend la fin du controleur (et pas seulement son premier `json`/`send`)
 * pour qu'aucune requete ne tourne encore quand `executer` valide la
 * transaction et rend la connexion. S'il leve, l'erreur remonte (et `executer`
 * annule). S'il se termine sans avoir repondu, on rend 500 plutot que
 * d'attendre indefiniment.
 */
export async function appelerControleur(
  a: Appelant,
  ctrl: (req: AuthRequest, res: Response) => Promise<unknown>,
  p: { params?: Record<string, string>; query?: Record<string, unknown>; body?: unknown },
): Promise<ReponseControleur> {
  const req = {
    user: { id: a.userId, email: a.email, role: a.role, tenantId: a.tenantId },
    params: p.params ?? {},
    query: p.query ?? {},
    body: p.body ?? {},
    headers: {},
  } as unknown as AuthRequest;

  let statut = 200;
  let reponse: ReponseControleur | null = null;
  const repondre = (corps: unknown) => {
    if (!reponse) reponse = { status: statut, corps };
    return res;
  };
  const res = {
    status(code: number) { statut = code; return res; },
    json: repondre,
    send: repondre,
    end: () => repondre(undefined),
    sendStatus(code: number) { statut = code; return repondre(undefined); },
    setHeader() { return res; },
  } as unknown as Response;

  await ctrl(req, res);
  return reponse ?? { status: 500, corps: { error: 'Le controleur n a pas repondu.' } };
}
