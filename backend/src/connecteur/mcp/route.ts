import express, { NextFunction, Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { empreinte } from '../oauth/crypto';
import { EMETTEUR } from '../oauth/config';
import { resoudreAppelant, type Appelant } from './contexte';
import { erreur, traiterMessage } from './protocole';
import { outil } from './outils';
import { enregistrerOutilsLecture } from './outils-lecture';
import { enregistrerOutilsEcriture } from './outils-ecriture';

// POST /api/mcp : serveur MCP (JSON-RPC 2.0) du connecteur Claude.
// ⚠️ Monte dans src/index.ts AVANT `cors` et AVANT le limiteur global par IP
// (tout le trafic de Claude arrive des memes adresses d'Anthropic).

const router = Router();

enregistrerOutilsLecture();
enregistrerOutilsEcriture();

export const LIMITE_APPELS_MINUTE = 60;
export const LIMITE_ECRITURES_MINUTE = 20;
export const LIMITE_ECHECS_IP_MINUTE = 300;

type Requete = Request & { appelant?: Appelant; cleJeton?: string; jetonBrut?: string };

const refuser401 = (res: Response) =>
  res
    .status(401)
    .set('WWW-Authenticate', `Bearer resource_metadata="${EMETTEUR}/.well-known/oauth-protected-resource/api/mcp"`)
    .json({ error: 'Authentification requise.' });

const trop = (_req: Request, res: Response) =>
  res.status(429).json(erreur(null, -32000, 'Trop de demandes en une minute. Réessayez dans un instant.'));

// Par IP, uniquement les echecs d'authentification (401) : empeche de faire
// tourner de faux jetons pour contourner le debit par jeton et marteler la base.
// `req.ip` est l'IP client si `trust proxy` est regle (TRUST_PROXY, avant le montage).
const limiteEchecsIp = rateLimit({
  windowMs: 60_000,
  limit: LIMITE_ECHECS_IP_MINUTE,
  standardHeaders: false,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  keyGenerator: (req) => req.ip!,
  // Un jeton valide il y a moins d'une minute n'est pas touche par le plafond
  // d'echecs de son IP (adresse partagee, ex. Anthropic) : il reste soumis au
  // debit par jeton et a la verification complete (revocation immediate).
  skip: (req) => recemmentValide((req as Requete).cleJeton),
  handler: trop,
  validate: false,
});

// Empreintes de jetons valides recemment (TTL 60 s, 10 000 entrees au plus,
// la plus ancienne sortie d'abord). Alimente seulement apres `resoudreAppelant`.
const TTL_VALIDES_MS = 60_000;
const MAX_VALIDES = 10_000;
const valides = new Map<string, number>();

function recemmentValide(cle?: string): boolean {
  if (!cle) return false;
  const exp = valides.get(cle);
  if (exp === undefined) return false;
  if (exp <= Date.now()) { valides.delete(cle); return false; }
  return true;
}

function memoriserValide(cle: string): void {
  valides.delete(cle); // reinsere en queue : l'ordre d'insertion = ordre d'anciennete
  valides.set(cle, Date.now() + TTL_VALIDES_MS);
  while (valides.size > MAX_VALIDES) valides.delete(valides.keys().next().value as string);
}

const limiteAppels = rateLimit({
  windowMs: 60_000,
  limit: LIMITE_APPELS_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as Requete).cleJeton!,
  handler: trop,
  validate: false,
});

/** Un message `tools/call` d'un outil qui ecrit (ou d'un outil inconnu : on compte par prudence). */
function estEcriture(req: Request): boolean {
  const m = req.body;
  if (!m || typeof m !== 'object' || m.method !== 'tools/call') return false;
  const o = outil(m.params?.name);
  return !o || !o.lecture;
}

const limiteEcritures = rateLimit({
  windowMs: 60_000,
  limit: LIMITE_ECRITURES_MINUTE,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => (req as Requete).cleJeton!,
  skip: (req) => !estEcriture(req),
  handler: (_req, res) =>
    res.status(429).json(erreur(null, -32000, 'Trop d\'écritures en une minute. Réessayez dans un instant.')),
  validate: false,
});

// GET/DELETE : pas de flux serveur ni de session.
router.all('/', (req, res, next) => {
  if (req.method === 'POST') return next();
  res.status(405).set('Allow', 'POST').json({ error: 'Méthode non autorisée.' });
});

router.post(
  '/',
  // 0. Sans IP connue, on refuse plutot que de partager un seau commun.
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.ip) return res.status(400).json(erreur(null, -32600, 'Requête invalide.'));
    const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '');
    if (m) {
      (req as Requete).cleJeton = empreinte(m[1]);
      (req as Requete).jetonBrut = m[1];
    }
    next();
  },
  limiteEchecsIp,
  // 1. Jeton present ; la cle de debit est l'empreinte du jeton.
  (req: Request, res: Response, next: NextFunction) => {
    if (!(req as Requete).jetonBrut) return refuser401(res);
    next();
  },
  // 2. Debit global (60/min), avant tout acces a la base.
  limiteAppels,
  // 3. Jeton valide, compte actif, interrupteur du client.
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const a = await resoudreAppelant((req as Requete).jetonBrut!);
      if (!a) return refuser401(res);
      memoriserValide((req as Requete).cleJeton!);
      (req as Requete).appelant = a;
      next();
    } catch (e) {
      next(e);
    }
  },
  express.json({ limit: '1mb' }),
  limiteEcritures,
  async (req: Request, res: Response) => {
    const a = (req as Requete).appelant!;
    const corps = req.body;
    if (!corps || typeof corps !== 'object' || Array.isArray(corps)) {
      return res.status(400).json(erreur(null, -32600, 'Requête invalide.'));
    }
    const r = await traiterMessage(corps, a);
    if (r === null) return res.status(202).end();
    res.json(r);
  },
);

// Corps illisible : erreur JSON-RPC ; le reste : 500 sans detail.
router.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json(erreur(null, -32700, 'JSON invalide.'));
  if (err?.type === 'entity.too.large') return res.status(413).json(erreur(null, -32600, 'Requête trop volumineuse.'));
  console.error('[mcp]', err);
  res.status(500).json(erreur(null, -32603, 'Erreur interne.'));
});

export default router;
