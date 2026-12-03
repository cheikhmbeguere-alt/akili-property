// Dates SQL (DATE) lues à minuit UTC : sans cela, sur une machine à l'heure de
// Paris, le 01/03 revient en « 28/02 23:00 » (décalage d'un jour dans les formulaires).
process.env.TZ = 'UTC';

import express, { Application, Request, Response } from 'express';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import pool from './config/database';

// Import des routes
import authRoutes from './routes/auth.routes';
import sciRoutes from './routes/sci.routes';
import immeublesRoutes from './routes/immeubles.routes';
import lotsRoutes from './routes/lots.routes';
import locatairesRoutes from './routes/locataires.routes';
import bauxRoutes from './routes/baux.routes';
import quittancesRoutes from './routes/quittances.routes';
import encaissementsRoutes from './routes/encaissements.routes';
import impayesRoutes from './routes/impayes.routes';
import reportsRoutes from './routes/reports.routes';
import indicesRoutes from './routes/indices.routes';
import adminRoutes from './routes/admin.routes';
import exportRoutes from './routes/export.routes';
import indexationRoutes from './routes/indexation.routes';
import pennylaneRoutes from './routes/pennylane.routes';
import alertesRoutes from './routes/alertes.routes';
import depotGarantieRoutes from './routes/depot_garantie.routes';
import tenantsRoutes from './routes/tenants.routes';
import chargesReellesRoutes from './routes/charges_reelles.routes';
import notificationsRoutes from './routes/notifications.routes';
import portailRoutes from './routes/portail.routes';
import importGlobalRoutes from './routes/import_global.routes';
import pennylaneCabinetRoutes from './routes/pennylane-cabinet.routes';
import cadastreRoutes from './routes/cadastre.routes';
import logosClientsRoutes from './routes/logos-clients.routes';
import pilotClientsRoutes from './routes/pilot-clients.routes';
import consoleRoutes from './console/routes';
import connecteurOAuthRoutes from './connecteur/oauth/routes';
import connecteurMcpRoutes from './connecteur/mcp/route';
import connecteurConnexionsRoutes from './connecteur/connexions.routes';

// Configuration
dotenv.config();

const app: Application = express();
const PORT = process.env.PORT || 3000;

// Derrière le nginx de la box : sans cela, req.ip vaut l'IP de nginx et le
// limiteur de débit compterait tous les utilisateurs comme un seul.
if (process.env.TRUST_PROXY) app.set('trust proxy', parseInt(process.env.TRUST_PROXY, 10));

// Middleware de sécurité
// Sécurité HTTP. La carte de l'accueil charge ses fonds de carte, polices et
// icônes chez OpenFreeMap (sans clé, sans cookie) et lance ses calculs dans un
// worker créé en blob : seules ces sources sont ajoutées à la politique.
const CARTE = 'https://tiles.openfreemap.org';
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'connect-src': ["'self'", CARTE],
      'img-src': ["'self'", 'data:', 'blob:', CARTE],
      'worker-src': ["'self'", 'blob:'],
      'child-src': ["'self'", 'blob:'],
    },
  },
}));

// Console Increase (contrat de lecture v1) : appels de serveur à serveur,
// signés HMAC (CONSOLE_CLE). Montée AVANT le CORS (qui refuse en 500 une
// origine inconnue), le limiteur et l'authentification : la signature est la
// seule porte, sans CONSOLE_CLE les routes répondent 404.
app.use('/api/console/v1', consoleRoutes);

// Connecteur Claude : OAuth (/.well-known/oauth-*, /oauth/*). Monté AVANT le
// CORS pour la même raison (les serveurs de Claude et certains clients MCP
// envoient une origine hors liste) ; lecteurs de corps posés route par route.
app.use(connecteurOAuthRoutes);

// Connecteur Claude : serveur MCP. Monté AVANT le CORS et AVANT le limiteur
// global par IP (tout Claude arrive des mêmes IP) ; son débit est par jeton.
app.use('/api/mcp', connecteurMcpRoutes);

// CORS
const allowedOrigins = [
  process.env.FRONTEND_URL || 'http://localhost:5173',
  process.env.PORTAL_URL  || 'http://localhost:5174',
  'http://localhost:5175',
  'https://akiliproperty.fr',
  'https://www.akiliproperty.fr',
];
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g. curl, mobile apps)
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));

// Rate limiting
// Usage normal : un écran fait une dizaine d'appels ; 100 par 15 min bloquait
// un utilisateur qui saisit ses lots. 2 000 par 15 min et par IP, et une
// limite stricte à part sur la connexion (essais de mots de passe).
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
});
const limiteConnexion = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Trop de tentatives de connexion, réessayez dans 15 minutes' },
});
app.use(['/api/auth/login', '/api/portail/login'], limiteConnexion);
app.use('/api/', limiter);

// Body parser
app.use('/api/client-logos', logosClientsRoutes); // corps jusqu'à 2 Mo, avant le json global
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/sci', sciRoutes);
app.use('/api/immeubles', immeublesRoutes);
app.use('/api/lots', lotsRoutes);
app.use('/api/locataires', locatairesRoutes);
app.use('/api/baux', bauxRoutes);
app.use('/api/quittances', quittancesRoutes);
app.use('/api/encaissements', encaissementsRoutes);
app.use('/api/impayes', impayesRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/indices', indicesRoutes);
app.use('/api/admin',  adminRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/indexations', indexationRoutes);
app.use('/api/pennylane',  pennylaneRoutes);
app.use('/api/alertes',        alertesRoutes);
app.use('/api/depot-garantie', depotGarantieRoutes);
app.use('/api/tenants',        tenantsRoutes);
app.use('/api/connecteur',     connecteurConnexionsRoutes);
app.use('/api/charges-reelles',  chargesReellesRoutes);
app.use('/api/notifications',    notificationsRoutes);
app.use('/api/portail',          portailRoutes);
app.use('/api/import/global',    importGlobalRoutes);
app.use('/api/pennylane-cabinet', pennylaneCabinetRoutes);
app.use('/api/pilot-clients', pilotClientsRoutes);
app.use('/api/cadastre',      cadastreRoutes);

// Health check
app.get('/health', async (req: Request, res: Response) => {
  try {
    await pool.query('SELECT NOW()');
    res.json({ 
      status: 'OK', 
      timestamp: new Date().toISOString(),
      database: 'Connected'
    });
  } catch (error) {
    res.status(500).json({ 
      status: 'ERROR', 
      timestamp: new Date().toISOString(),
      database: 'Disconnected'
    });
  }
});

// Application compilée (production) : servie par l'API elle-même, avec repli
// sur index.html pour les routes du routeur React (/quittances, /auth-callback…).
if (process.env.STATIC_DIR) {
  const staticDir = path.resolve(process.env.STATIC_DIR);
  app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api\/).*/, (req: Request, res: Response) => {
    res.sendFile(path.join(staticDir, 'index.html'));
  });
}

// Route 404
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

// Démarrage du serveur
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🌐 CORS enabled for: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
});

// Gestion de l'arrêt propre
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  pool.end(() => {
    console.log('Database pool closed');
    process.exit(0);
  });
});

export default app;
