import { Pool } from 'pg';
import { SocieteCabinet, detecterParIdentite } from './pennylane-cabinet.service';
import { PREFIXE_SANS_PENNYLANE } from '../controllers/pennylane-cabinet.controller';

// Base clients du cabinet = akili-pilot (clients → sociétés, avec l'identifiant
// Pennylane de chaque société). Lecture SEULE, par un rôle Postgres qui n'a que
// SELECT sur clients et societes (PILOT_DATABASE_URL). Aucune clé API.

let pilote: Pool | null = null;
export class PiloteNonConfigure extends Error {}

function base(): Pool {
  const url = process.env.PILOT_DATABASE_URL;
  if (!url) throw new PiloteNonConfigure('Base akili-pilot non configurée (PILOT_DATABASE_URL)');
  if (!pilote) {
    pilote = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
    pilote.on('error', (e) => console.error('[pilot-clients] connexion:', e.message));
  }
  return pilote;
}

export interface ClientPilote { id: string; nom: string; nb_societes: number }

export interface SocietePilote {
  id: string;
  nom: string;
  siret: string | null;
  forme_juridique: string | null;
  adresse: string | null;
  pennylane_company_id: number | null;
}

export async function clientsPilote(): Promise<ClientPilote[]> {
  const r = await base().query<ClientPilote>(
    `SELECT c.id, c.name AS nom,
            (SELECT count(*)::int FROM societes s WHERE s.client_id = c.id AND NOT s.is_archived) AS nb_societes
       FROM clients c
      WHERE NOT c.is_archived
      ORDER BY c.name`);
  return r.rows;
}

export async function clientPilote(id: string): Promise<ClientPilote | null> {
  const r = await base().query<ClientPilote>(
    `SELECT c.id, c.name AS nom, 0 AS nb_societes FROM clients c WHERE c.id = $1 AND NOT c.is_archived`, [id]);
  return r.rows[0] ?? null;
}

export async function societesPilote(clientId: string): Promise<SocietePilote[]> {
  const r = await base().query<SocietePilote>(
    `SELECT s.id, s.name AS nom, s.siret, s.forme_juridique, s.address AS adresse, s.pennylane_company_id
       FROM societes s
      WHERE s.client_id = $1 AND NOT s.is_archived
      ORDER BY s.name`, [clientId]);
  return r.rows;
}

const chiffres = (s: string | null) => (s ?? '').replace(/\D/g, '');

// Une société akili-pilot vue comme une société du portefeuille Pennylane :
// même clé (identifiant Pennylane) que l'import Pennylane, pour ne jamais créer
// deux fois la même SCI quelle que soit la porte d'entrée.
export function versSocieteCabinet(s: SocietePilote): SocieteCabinet {
  const siret = chiffres(s.siret);
  return {
    pennylaneId: s.pennylane_company_id != null ? String(s.pennylane_company_id) : `${PREFIXE_SANS_PENNYLANE}${s.id}`,
    nom: s.nom,
    siren: siret.length >= 9 ? siret.slice(0, 9) : null,
    siret: siret.length === 14 ? siret : null,
    adresse: s.adresse, // déjà complète dans akili-pilot (rue, code postal, ville)
    codePostal: null,
    ville: null,
    codeNaf: null,
    codeClient: null,
  };
}

// Immobilier probable : forme SCI / SCCV / SNC immo, ou nom évocateur.
export function immobilierProbable(s: SocietePilote): { immobilier: boolean; raisons: string[] } {
  const forme = (s.forme_juridique ?? '').toUpperCase();
  if (/\bSCI\b|SCCV|SCPI/.test(forme)) return { immobilier: true, raisons: [`Forme ${s.forme_juridique}`] };
  const d = detecterParIdentite({ nom: s.nom, codeNaf: null });
  return { immobilier: d.immobilier, raisons: d.raisons };
}
