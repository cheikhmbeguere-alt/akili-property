// src/console/lectures.ts
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { rawPool } from '../config/database';
import type { Sante, Clients, ClientV1, Comptes, ConnecteurV1, CompteV1, Activite, ActionV1 } from './contrat-v1';

/**
 * Ce que la console Increase a le droit de savoir d'akili-property.
 *
 * ⚠️⚠️ JAMAIS LE METIER. Ce fichier ne lit, des tables metier, que des
 * COMPTES : aucun nom de SCI, d'immeuble ou de locataire, aucun montant,
 * aucune adresse. Le seul nom qui sort est celui d'un client du cabinet
 * (tenant). Le contrat .strict() et le test de non-fuite le gardent.
 *
 * Un client de la console = un tenant. Les comptes AKILI sans tenant
 * (superadmin) sont rendus sous un client a part, `akili`.
 *
 * RLS : l'application tourne en `prop_admin` (non superutilisateur, RLS
 * active) ; `tenants` et `sci` sont filtrees par les politiques des migrations
 * 010/014/016. Les lectures de la console passent par le MEME mecanisme que le
 * superadmin AKILI : une transaction READ ONLY ou `app.user_role` vaut
 * `superadmin` (set_config local, efface au COMMIT). `users`, `audit_logs` et
 * `journal_connexion` n'ont pas de RLS.
 */
export const CLIENT_AKILI = { id: 'akili', nom: 'AKILI' } as const;

const JOUR_MS = 86_400_000;
const iso = (d: Date | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const isoOuNull = (s: string | undefined): string | null => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null);
const cleJourParis = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' });
const jourDe = (d: Date) => cleJourParis.format(d);

/**
 * `audit_logs.created_at` est un TIMESTAMP sans fuseau, ecrit a l'heure de la
 * session Postgres : on le relit dans ce meme fuseau pour obtenir un instant.
 */
const INSTANT_AUDIT = `(a.created_at AT TIME ZONE current_setting('TimeZone'))`;

/** Lecture transversale (tous les tenants), en lecture seule, contexte superadmin. */
export async function lireEnSysteme<T>(f: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await rawPool.connect();
  try {
    await c.query('BEGIN READ ONLY');
    await c.query(
      `SELECT set_config('app.user_id', '0', true),
              set_config('app.user_role', 'superadmin', true),
              set_config('app.tenant_id', '0', true)`
    );
    const r = await f(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Les gestes comptes par jour, lus dans audit_logs par sorte d'entite. Des
 * NOMBRES seulement : jamais `details` (il cite des noms et des montants).
 */
export const COMPTEURS_PROPERTY: { cle: string; libelle: string; entites: string[] }[] = [
  { cle: 'sci_biens', libelle: 'SCI, immeubles et lots modifiés', entites: ['sci', 'immeuble', 'lot', 'cadastre'] },
  { cle: 'baux_locataires', libelle: 'Baux et locataires modifiés', entites: ['bail', 'locataire'] },
];
const ENTITES_PROPERTY = COMPTEURS_PROPERTY.flatMap((c) => c.entites);
const ACTIONS_CONNEXION = ['login', 'login_microsoft'];

/** Version : APP_VERSION, sinon le fichier REVISION pose au deploiement, sinon « dev ». */
function version(): string {
  const env = process.env.APP_VERSION?.trim();
  if (env) return env.slice(0, 80);
  const candidats = [
    path.resolve(__dirname, '../../meta/REVISION'), // image Docker : /app/meta/REVISION
    path.resolve(__dirname, '../../../REVISION'), // checkout : racine du depot
  ];
  for (const f of candidats) {
    try {
      const v = fs.readFileSync(f, 'utf8').trim().split(/\s+/)[0];
      if (v) return v.slice(0, 80);
    } catch {
      /* absent */
    }
  }
  return 'dev';
}

function ssoConfigure(): boolean {
  const id = process.env.AZURE_CLIENT_ID || process.env.AZURE_AD_CLIENT_ID;
  const secret = process.env.AZURE_CLIENT_SECRET || process.env.AZURE_AD_CLIENT_SECRET;
  return !!(id && secret);
}

export async function lireSante(): Promise<Sante> {
  let base: Sante['base'] = { ok: false, latenceMs: null };
  try {
    const t0 = Date.now();
    await rawPool.query('SELECT 1');
    base = { ok: true, latenceMs: Date.now() - t0 };
  } catch {
    /* base injoignable : ok:false */
  }
  // Envoi par Microsoft Graph (mail.service) : configure si l'annuaire, l'appli
  // et son secret sont poses. On ne lit que leur presence.
  const mailConfigure = !!(process.env.AZURE_TENANT_ID && process.env.AZURE_CLIENT_ID && process.env.AZURE_CLIENT_SECRET);
  return {
    contrat: 'v1',
    application: 'akili-property',
    version: version(),
    construiteLe: isoOuNull(process.env.BUILD_DATE),
    base,
    // Aucune tache planifiee dans akili-property (node-cron est une dependance
    // inutilisee) : rien a surveiller.
    crons: [],
    mail: { configure: mailConfigure, transport: mailConfigure ? 'microsoft-graph' : null },
    // Pas de source fiable de la derniere sauvegarde (meme choix qu'akili-pilot).
    sauvegarde: null,
  };
}

type LigneTenant = {
  id: number;
  name: string;
  is_active: boolean | null;
  created_at: Date | null;
  sci: string;
  sci_pennylane: string;
  comptes_actifs: string;
  deja_connectes: string;
  derniere: Date | null;
};

function connecteurs(sciPennylane: number): ConnecteurV1[] {
  return [
    { type: 'microsoft', etat: ssoConfigure() ? 'actif' : 'non-branche', depuis: null, derniereSynchro: null, detail: null },
    // Pennylane : au moins une SCI du client a son jeton propre ou est rattachee
    // a une societe du portefeuille du cabinet. Aucune trace de synchro en base.
    { type: 'pennylane', etat: sciPennylane > 0 ? 'actif' : 'non-branche', depuis: null, derniereSynchro: null, detail: null },
  ];
}

/** Derniere activite d'un compte : connexion ou geste journalise (audit_logs, journal_connexion). */
const SQL_DERNIERE_PAR_USER = `
  SELECT user_id, max(le) AS le FROM (
    SELECT a.user_id, ${INSTANT_AUDIT} AS le FROM audit_logs a WHERE a.user_id IS NOT NULL
    UNION ALL
    SELECT j.user_id, j.le FROM journal_connexion j
  ) t GROUP BY user_id`;

export async function lireClients(): Promise<Clients> {
  return lireEnSysteme(async (c) => {
    const tenants = await c.query<LigneTenant>(`
      WITH derniere AS (${SQL_DERNIERE_PAR_USER}),
      connectes AS (
        SELECT DISTINCT a.user_id FROM audit_logs a WHERE a.entity_type = 'user' AND a.action = ANY($1)
        UNION SELECT j.user_id FROM journal_connexion j
      )
      SELECT t.id, t.name, t.is_active, (t.created_at AT TIME ZONE current_setting('TimeZone')) AS created_at,
        (SELECT count(*) FROM sci s WHERE s.tenant_id = t.id) AS sci,
        (SELECT count(*) FROM sci s WHERE s.tenant_id = t.id
           AND (s.pennylane_company_id IS NOT NULL OR coalesce(s.pennylane_api_token, '') <> '')) AS sci_pennylane,
        (SELECT count(*) FROM users u WHERE u.tenant_id = t.id AND u.is_active IS TRUE) AS comptes_actifs,
        (SELECT count(*) FROM users u JOIN connectes k ON k.user_id = u.id WHERE u.tenant_id = t.id) AS deja_connectes,
        (SELECT max(d.le) FROM derniere d JOIN users u ON u.id = d.user_id WHERE u.tenant_id = t.id) AS derniere
      FROM tenants t ORDER BY t.name, t.id`, [ACTIONS_CONNEXION]);

    const akili = await c.query<{ n: string; actifs: string; connectes: string; derniere: Date | null }>(`
      WITH derniere AS (${SQL_DERNIERE_PAR_USER})
      SELECT count(*) AS n,
        count(*) FILTER (WHERE u.is_active IS TRUE) AS actifs,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM audit_logs a WHERE a.user_id = u.id AND a.entity_type = 'user' AND a.action = ANY($1))
                            OR EXISTS (SELECT 1 FROM journal_connexion j WHERE j.user_id = u.id)) AS connectes,
        max(d.le) AS derniere
      FROM users u LEFT JOIN derniere d ON d.user_id = u.id
      WHERE u.tenant_id IS NULL`, [ACTIONS_CONNEXION]);

    const clients: ClientV1[] = tenants.rows.map((t) => ({
      id: String(t.id),
      nom: t.name,
      statut: t.is_active === false ? 'suspendu' : 'actif',
      creeLe: iso(t.created_at),
      modules: [],
      connecteurs: connecteurs(Number(t.sci_pennylane)),
      volumes: {
        comptesActifs: Number(t.comptes_actifs),
        comptesDejaConnectes: Number(t.deja_connectes),
        dossiers: Number(t.sci),
        // Pas de saisie de temps dans akili-property.
        heuresSaisies30j: null,
      },
      derniereActivite: iso(t.derniere),
    }));

    const a = akili.rows[0];
    if (a && Number(a.n) > 0) {
      clients.push({
        id: CLIENT_AKILI.id,
        nom: CLIENT_AKILI.nom,
        statut: 'actif',
        creeLe: null,
        modules: [],
        connecteurs: connecteurs(0),
        volumes: { comptesActifs: Number(a.actifs), comptesDejaConnectes: Number(a.connectes), dossiers: null, heuresSaisies30j: null },
        derniereActivite: iso(a.derniere),
      });
    }
    return { contrat: 'v1', clients };
  });
}

type LigneUser = {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  role: string;
  is_active: boolean | null;
  ms_oid: string | null;
  mot_de_passe: boolean;
  derniere: Date | null;
};

export async function lireComptes(clientId: string): Promise<Comptes | null> {
  const akili = clientId === CLIENT_AKILI.id;
  if (!akili && !/^[1-9][0-9]{0,9}$/.test(clientId)) return null;
  return lireEnSysteme(async (c) => {
    if (!akili) {
      const t = await c.query('SELECT 1 FROM tenants WHERE id = $1', [Number(clientId)]);
      if (t.rowCount === 0) return null;
    }
    const users = await c.query<LigneUser>(`
      SELECT u.id, u.first_name, u.last_name, u.email, u.role, u.is_active, u.ms_oid,
        (u.password_hash LIKE '$2%') AS mot_de_passe,
        (SELECT max(le) FROM (
          SELECT ${INSTANT_AUDIT} AS le FROM audit_logs a WHERE a.user_id = u.id AND a.entity_type = 'user' AND a.action = ANY($2)
          UNION ALL SELECT j.le FROM journal_connexion j WHERE j.user_id = u.id
        ) x) AS derniere
      FROM users u
      WHERE ${akili ? 'u.tenant_id IS NULL AND $1::int IS NULL' : 'u.tenant_id = $1'}
      ORDER BY u.last_name, u.first_name, u.id`, [akili ? null : Number(clientId), ACTIONS_CONNEXION]);

    const comptes: CompteV1[] = users.rows.map((u) => ({
      id: String(u.id),
      nom: `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim(),
      email: u.email,
      roles: [u.role],
      statut: u.is_active === false ? 'desactive' : 'actif',
      derniereConnexion: iso(u.derniere),
      motDePasse: u.mot_de_passe,
      microsoftLie: u.ms_oid !== null,
      agendaRelie: null,
      complementUtilise: null,
    }));
    return { contrat: 'v1', client: akili ? CLIENT_AKILI.id : String(Number(clientId)), comptes };
  });
}

/**
 * Activite d'un compte sur 30 jours : connexions (journal_connexion), gestes
 * comptes par jour (audit_logs), etapes de prise en main. Pas de suivi des
 * ecrans dans akili-property : `ecrans` est vide. Des nombres seulement.
 */
export async function lireActivite(compteId: string, maintenant = new Date()): Promise<Activite | null> {
  if (!/^[1-9][0-9]{0,9}$/.test(compteId) || Number(compteId) > 2_147_483_647) return null;
  const id = Number(compteId);
  return lireEnSysteme(async (c) => {
    const u = await c.query<{ id: number; ms_oid: string | null; tenant_id: number | null; role: string }>(
      'SELECT id, ms_oid, tenant_id, role FROM users WHERE id = $1',
      [id]
    );
    if (u.rowCount === 0) return null;
    const user = u.rows[0];
    const depuis = new Date(maintenant.getTime() - 30 * JOUR_MS);

    const [connexions, gestes, compteurs, sciAutorisees] = await Promise.all([
      c.query<{ le: Date; moyen: string; appareil: string | null }>(
        'SELECT le, moyen, appareil FROM journal_connexion WHERE user_id = $1 AND le >= $2 ORDER BY le DESC LIMIT 500',
        [id, depuis]
      ),
      c.query<{ entite: string; le: Date }>(
        `SELECT a.entity_type AS entite, ${INSTANT_AUDIT} AS le FROM audit_logs a
         WHERE a.user_id = $1 AND a.entity_type = ANY($2) AND ${INSTANT_AUDIT} >= $3`,
        [id, ENTITES_PROPERTY, depuis]
      ),
      c.query<{ connexions: string; gestes: string }>(
        `SELECT
           (SELECT count(*) FROM audit_logs a WHERE a.user_id = $1 AND a.entity_type = 'user' AND a.action = ANY($3))
             + (SELECT count(*) FROM journal_connexion j WHERE j.user_id = $1) AS connexions,
           (SELECT count(*) FROM audit_logs a WHERE a.user_id = $1 AND a.entity_type = ANY($2)) AS gestes`,
        [id, ENTITES_PROPERTY, ACTIONS_CONNEXION]
      ),
      c.query<{ n: string }>('SELECT count(*) AS n FROM user_sci_permissions WHERE user_id = $1', [id]),
    ]);

    const actions: ActionV1[] = [];
    for (const k of COMPTEURS_PROPERTY) {
      const m = new Map<string, number>();
      for (const g of gestes.rows) if (k.entites.includes(g.entite)) m.set(jourDe(g.le), (m.get(jourDe(g.le)) ?? 0) + 1);
      for (const [jour, nombre] of m) actions.push({ jour, cle: k.cle, libelle: k.libelle, nombre });
    }

    const moyens = ['mot_de_passe', 'microsoft', 'lien', 'autre'] as const;
    const appareils = ['ordinateur', 'telephone', 'tablette'] as const;
    // Un admin voit toutes les SCI de son tenant, un superadmin tout : sans objet.
    const accesSci = user.role === 'admin' || user.role === 'superadmin' ? null : Number(sciAutorisees.rows[0].n) > 0;
    return {
      contrat: 'v1',
      compte: String(user.id),
      depuis: depuis.toISOString(),
      connexions: connexions.rows.map((r) => ({
        le: new Date(r.le).toISOString(),
        moyen: (moyens as readonly string[]).includes(r.moyen) ? (r.moyen as (typeof moyens)[number]) : 'autre',
        appareil: r.appareil && (appareils as readonly string[]).includes(r.appareil) ? (r.appareil as (typeof appareils)[number]) : null,
      })),
      ecrans: [],
      actions: actions.sort((a, b) => a.jour.localeCompare(b.jour) || a.cle.localeCompare(b.cle)),
      etapes: [
        // audit_logs garde toutes les connexions depuis l'origine : on sait.
        { cle: 'connexion', libelle: 'Première connexion', fait: Number(compteurs.rows[0].connexions) > 0 },
        { cle: 'microsoft', libelle: 'Microsoft lié', fait: user.ms_oid !== null },
        { cle: 'acces_sci', libelle: 'Accès à au moins une SCI', fait: accesSci },
        { cle: 'premier_geste', libelle: 'Première SCI, bien, bail ou locataire modifié', fait: Number(compteurs.rows[0].gestes) > 0 },
      ],
    };
  });
}
