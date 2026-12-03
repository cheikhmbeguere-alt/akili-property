// src/console/routes.ts
import { Router, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { SanteV1, ClientsV1, ComptesV1, ActiviteV1 } from './contrat-v1';
import { verifierRequeteConsole } from './signature';
import { lireSante, lireClients, lireComptes, lireActivite } from './lectures';

/**
 * Console Increase, contrat de lecture v1 : routes signees (CONSOLE_CLE).
 * Montees sur /api/console/v1 AVANT le CORS, le limiteur et toute
 * authentification de l'application : l'appel vient du serveur de la console,
 * sans Origin ni jeton ; la signature HMAC est la seule porte.
 *
 * Refus (401, 404) et ecarts de contrat (500) : sans corps.
 */
function repondreContrat(res: Response, schema: ZodType, donnees: unknown): void {
  const r = schema.safeParse(donnees);
  if (!r.success) {
    // Les CHEMINS des erreurs seulement, jamais les valeurs.
    console.error('[console] reponse hors contrat :', r.error.issues.map((i) => i.path.join('.') || '(racine)'));
    res.status(500).end();
    return;
  }
  res.set('cache-control', 'no-store').json(r.data);
}

function route(lire: (req: Request) => Promise<unknown | null>, schema: ZodType) {
  return async (req: Request, res: Response): Promise<void> => {
    const refus = verifierRequeteConsole(req);
    if (refus) {
      res.status(refus).end();
      return;
    }
    try {
      const donnees = await lire(req);
      if (donnees === null) {
        res.status(404).end();
        return;
      }
      repondreContrat(res, schema, donnees);
    } catch (e) {
      console.error('[console] lecture en echec', e instanceof Error ? e.name : 'inconnue');
      res.status(500).end();
    }
  };
}

const param = (req: Request, nom: string): string => (typeof req.query[nom] === 'string' ? (req.query[nom] as string) : '');

const router = Router();
router.get('/sante', route(() => lireSante(), SanteV1));
router.get('/clients', route(() => lireClients(), ClientsV1));
router.get('/comptes', route((req) => lireComptes(param(req, 'client')), ComptesV1));
router.get('/activite', route((req) => lireActivite(param(req, 'compte')), ActiviteV1));

export default router;
