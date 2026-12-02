# Connecteur Claude (serveur MCP) : plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permettre de remplir akiliproperty depuis Claude.ai (connecteur `https://akiliproperty.fr/api/mcp`), borné aux paniers 1 et 2 de la conception, sans jamais plus de droits que la personne connectée.

**Architecture:** akiliproperty devient serveur d'autorisation OAuth 2.1 (jetons opaques hachés) et serveur MCP sans état écrit à la main. Chaque outil appelle le contrôleur Express existant par un adaptateur, dans une transaction qui pose les variables RLS ; un superadmin est rabattu en `admin` du client choisi au consentement.

**Tech Stack:** Express 4, TypeScript, pg, zod 3.23, express-rate-limit, vitest (HTTP réel sur `app.listen(0)`, base locale `property_management`), React + Vite.

**Spec:** `docs/superpowers/specs/2026-12-02-connecteur-claude-design.md`. Modèle : InLawyer `~/inlawyer/src/lib/oauth/*`, `src/lib/mcp/protocole.ts`, `tests/oauth/service.test.ts` (à lire, pas à copier sans adaptation : Next/Prisma là-bas, Express/pg ici).

## Global Constraints

- Adresse MCP : `https://akiliproperty.fr/api/mcp` ; ressource OAuth (`resource`, RFC 8707) = cette adresse exacte (`process.env.MCP_RESOURCE`, défaut `${PUBLIC_URL}/api/mcp`, `PUBLIC_URL` défaut `https://akiliproperty.fr`).
- Adresses de retour en liste blanche : `https://claude.ai/api/mcp/auth_callback` et `https://claude.com/api/mcp/auth_callback` (+ `OAUTH_RETOURS_DEV` séparées par virgules, en dev seulement).
- PKCE `S256` obligatoire. Code 60 s, usage unique. Accès 1 h. Renouvellement 30 j, usage unique, réutilisation = famille révoquée.
- Jetons opaques (32 octets aléatoires, base64url) ; seule l'empreinte SHA-256 est stockée.
- Débit : 60 appels / min / jeton, dont 20 écritures ; au-delà HTTP 429.
- Confirmation d'écriture : usage unique, 10 min, liée à user_id + outil + empreinte des arguments.
- Interrupteur `tenants.connecteur_claude` ∈ `eteint` (défaut) | `cabinet` | `client`.
- Outils jamais exposés : tout le panier 3 et 4 de la spec § 2 (aucun outil `supprimer_*`, `appliquer_indexation`, encaissement, quittance, relance, fin de bail, comptes, Pennylane).
- Champs de bail interdits à tout outil : `status`, `solde_reprise`, `solde_reprise_date`, `loyer_reprise`, `depot_garantie_received_date`.
- L'auteur vient du jeton ; aucun outil n'accepte `user_id`, `tenant_id`, `role`.
- Textes visibles en français, sans tirets longs. Page `/autoriser` à la charte AKILI (noir, or `#AF9500`, Poppins/Inter, bouton or texte noir, icônes lucide).
- Routes `/api/mcp`, `/oauth/*`, `/.well-known/oauth-*` montées dans `src/index.ts` **avant** `cors` (même raison que `/api/console/v1`).
- Ne jamais lancer `next`/`vite build` pendant un serveur de dev d'une autre session ; tests : `cd backend && npx vitest run tests/<chemin>`, puis la suite entière avant chaque commit final de tâche.

## Review Focus

1. **Superadmin non rabattu** : un jeton superadmin lié au client Slama qui demande un lot PKM par son id doit recevoir « introuvable ». Témoin : Tâche 4, `superadmin lie a Slama ne voit pas un lot PKM`.
2. **Transaction laissée ouverte** : un contrôleur qui lève ou ne répond jamais ne doit pas laisser une connexion `BEGIN` dans le pool. Témoin : Tâche 4, `controleur qui leve : rollback et connexion rendue`.
3. **Confirmation rejouée avec des arguments modifiés** (Claude change le loyer entre aperçu et confirmation) : refus. Témoin : Tâche 7, `confirmation refusee si arguments changes`.
4. **Compte désactivé ou interrupteur repassé à `eteint` après la connexion** : l'appel suivant renvoie 401. Témoin : Tâche 4, `interrupteur eteint apres emission : 401`.
5. **`creer_bail` avec un champ interdit glissé par Claude** (`solde_reprise: 5000`) : refus explicite, pas ignoré en silence. Témoin : Tâche 7, `creer_bail refuse solde_reprise`.

---

### Task 1: Migration 027 (tables OAuth, confirmations, interrupteur)

**Files:**
- Create: `backend/src/migrations/027_connecteur_claude.sql`
- Test: `backend/tests/connecteur/migration.test.ts`

**Interfaces:**
- Produces: tables `oauth_clients(client_id text pk, nom text, redirect_uris text[] not null, cree_le timestamptz default now())`, `oauth_codes(empreinte text pk, client_id text, user_id int, tenant_id int not null, redirect_uri text, code_challenge text, resource text, expire_le timestamptz, utilise_le timestamptz)`, `oauth_jetons(empreinte text pk, type text check in ('acces','renouvellement'), famille uuid, client_id text, user_id int, tenant_id int not null, expire_le timestamptz, dernier_usage timestamptz, revoque_le timestamptz, cree_le timestamptz default now())`, `mcp_confirmations(empreinte text pk, user_id int, outil text, empreinte_args text, expire_le timestamptz, utilisee_le timestamptz)`, colonne `tenants.connecteur_claude` (spec § 9). Index sur `oauth_jetons(famille)`, `oauth_jetons(user_id)`. Pas de RLS. GRANT SELECT/INSERT/UPDATE sur les 4 tables au rôle applicatif (`prop_admin`, comme les migrations précédentes).

- [ ] **Step 1:** Lire `023_journal_connexion.sql` (table sans RLS + GRANT) et reprendre sa forme.
- [ ] **Step 2:** Test `migration.test.ts` : `connecteur_claude` vaut `'eteint'` pour un tenant inséré sans valeur ; `UPDATE tenants SET connecteur_claude='autre'` lève une erreur de contrainte.
- [ ] **Step 3:** Lancer, constater l'échec (colonne absente).
- [ ] **Step 4:** Écrire la migration, l'appliquer en local en propriétaire : `psql -U akili -1 -d property_management -f backend/src/migrations/027_connecteur_claude.sql`.
- [ ] **Step 5:** Relancer le test : PASS. Commit `feat(connecteur): migration 027`.

### Task 2: Service OAuth (codes, jetons, rotation, révocation)

**Files:**
- Create: `backend/src/connecteur/oauth/crypto.ts`, `backend/src/connecteur/oauth/service.ts`, `backend/src/connecteur/oauth/config.ts`
- Test: `backend/tests/connecteur/oauth-service.test.ts`

**Interfaces:**
- Produces (`crypto.ts`): `jetonAleatoire(): string`, `empreinte(s: string): string` (SHA-256 hex), `verifierPkce(verifier: string, challenge: string): boolean`.
- Produces (`config.ts`): `RESSOURCE: string`, `EMETTEUR: string` (= `PUBLIC_URL`), `retourAutorise(uri: string): boolean`.
- Produces (`service.ts`):
  - `inscrireClient(nom: string, redirectUris: string[]): Promise<{ client_id: string }>` : refuse (`ErreurOAuth('invalid_redirect_uri')`) si une adresse n'est pas autorisée.
  - `emettreCode(p: { clientId; userId; tenantId; redirectUri; codeChallenge; resource }): Promise<string>`
  - `echangerCode(p: { code; clientId; redirectUri; codeVerifier; resource }): Promise<Jetons>`
  - `renouveler(p: { refreshToken; clientId }): Promise<Jetons>`
  - `revoquer(jeton: string): Promise<void>` (coupe la famille)
  - `verifierAcces(jeton: string): Promise<{ userId: number; tenantId: number; clientId: string } | null>` (null si inconnu, expiré, révoqué)
  - `type Jetons = { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: 3600 }`
  - `class ErreurOAuth extends Error { code: string }` (codes RFC 6749 : `invalid_grant`, `invalid_client`, `invalid_request`, `invalid_redirect_uri`).

- [ ] **Step 1:** Tests (base réelle, nettoyage `DELETE ... WHERE client_id LIKE 'test-%'`) :
  - `inscription refusee hors liste blanche`
  - `code echange une fois puis invalid_grant`
  - `code expire apres 60 s` (poser `expire_le` dans le passé par UPDATE)
  - `pkce faux : invalid_grant`
  - `resource different : invalid_grant`
  - `redirect_uri different : invalid_grant`
  - `renouvellement tourne : ancien refresh refuse ensuite`
  - `reutilisation d un refresh deja tourne revoque la famille` (le nouvel access_token devient null à `verifierAcces`)
  - `revoquer coupe access et refresh de la famille`
  - `seule l empreinte est stockee` (`SELECT count(*) FROM oauth_jetons WHERE empreinte = $jetonBrut` = 0)
- [ ] **Step 2:** Lancer : FAIL (module absent).
- [ ] **Step 3:** Implémenter, en s'inspirant de `~/inlawyer/src/lib/oauth/service.ts`. Accès via `rawPool` (hors contexte RLS).
- [ ] **Step 4:** Tests PASS. Commit `feat(connecteur): service OAuth`.

### Task 3: Routes OAuth et page de consentement

**Files:**
- Create: `backend/src/connecteur/oauth/routes.ts` (router Express), `frontend/src/pages/Autoriser.tsx`
- Modify: `backend/src/index.ts` (monter avant `cors`), `frontend/src/App.tsx` (route `/autoriser` hors layout), `frontend/src/contexts/AuthContext.tsx` + `frontend/src/pages/Login.tsx` + `frontend/src/pages/AuthCallback.tsx` (retour vers `sessionStorage.retourApresConnexion` s'il existe)
- Test: `backend/tests/connecteur/oauth-routes.test.ts`

**Interfaces:**
- Consumes: Tâche 2.
- Produces (HTTP) :
  - `GET /.well-known/oauth-protected-resource` (et `/.well-known/oauth-protected-resource/api/mcp`) → `{ resource: RESSOURCE, authorization_servers: [EMETTEUR] }`
  - `GET /.well-known/oauth-authorization-server` → `issuer`, `authorization_endpoint` (`/oauth/authorize`), `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ['S256']`, `grant_types_supported: ['authorization_code','refresh_token']`, `response_types_supported: ['code']`, `token_endpoint_auth_methods_supported: ['none']`, `authorization_response_iss_parameter_supported: true`
  - `POST /oauth/register` (JSON RFC 7591) → 201 `{ client_id, client_name, redirect_uris, token_endpoint_auth_method: 'none' }`
  - `GET /oauth/authorize?...` → contrôle `client_id`, `redirect_uri`, `code_challenge_method=S256`, `resource` ; si invalide, 400 texte (jamais de redirection vers une adresse non vérifiée) ; sinon 302 vers `/autoriser?<mêmes paramètres>`
  - `GET /oauth/autoriser/contexte?client_id=` (Bearer de l'appli) → `{ client: nom, utilisateur: email, clients: [{ id, nom }] }` : liste = le tenant de la personne ; pour un superadmin, les tenants dont `connecteur_claude <> 'eteint'` ; pour un non-superadmin, seulement si son tenant est `client`
  - `POST /oauth/autoriser/decision` (Bearer de l'appli, JSON `{ ...paramètres, tenant_id, accepte: boolean }`) → `{ redirection: string }` : `redirect_uri?code=…&state=…&iss=EMETTEUR`, ou `error=access_denied` ; refuse un `tenant_id` absent de la liste du contexte
  - `POST /oauth/token` (form-urlencoded) → `Jetons` ou 400 `{ error }`
  - `POST /oauth/revoke` → 200 toujours

- [ ] **Step 1:** Tests HTTP (app Express montée comme dans `tests/console/routes.test.ts`, utilisateurs créés en base de test, jeton d'appli signé avec `JWT_SECRET`) :
  - `metadonnees annoncent S256 et iss`
  - `authorize avec redirect_uri hors liste : 400 sans redirection`
  - `decision par un editeur dont le tenant est en mode cabinet : refus`
  - `decision par un superadmin pour un tenant eteint : refus`
  - `decision acceptee : redirection avec code, state et iss`
  - `parcours complet register > authorize > decision > token > refresh`
  - `requete avec Origin inconnue sur /oauth/token : pas de 500 CORS`
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter les routes ; dans `index.ts`, `app.use(connecteurOAuthRoutes)` juste après `/api/console/v1`, avec son propre `express.json()`/`urlencoded()`.
- [ ] **Step 4:** Page `Autoriser.tsx` : sans session, enregistre `location.search` dans `sessionStorage.retourApresConnexion` et va vers `/login` ; avec session, affiche « Claude demande l'accès à votre compte akiliproperty », le sélecteur de client (pré-rempli s'il n'y en a qu'un), la liste de ce que Claude pourra faire (paniers 1 et 2 en clair) et ce qu'il ne pourra jamais faire (argent, suppressions), boutons « Autoriser » (or) et « Refuser ». Suit `redirection` par `window.location.assign`.
- [ ] **Step 5:** Tests PASS, `cd frontend && npx tsc --noEmit` propre. Commit `feat(connecteur): routes OAuth et consentement`.

### Task 4: Contexte d'exécution et adaptateur de contrôleur

**Files:**
- Create: `backend/src/connecteur/mcp/contexte.ts`
- Test: `backend/tests/connecteur/contexte.test.ts`

**Interfaces:**
- Consumes: `verifierAcces` (Tâche 2), `rawPool`, `requestDbContext` (`src/config/database.ts`), `AuthRequest`.
- Produces:
  - `type Appelant = { userId: number; email: string; role: 'admin'|'editor'|'viewer'; tenantId: number; superadminReel: boolean }`
  - `resoudreAppelant(jetonBrut: string): Promise<Appelant | null>` : null si jeton invalide, compte inactif, tenant `eteint`, ou tenant `cabinet` et personne non superadmin. Un superadmin devient `role: 'admin'`, `tenantId` = tenant du jeton.
  - `executer<T>(a: Appelant, fn: () => Promise<T>): Promise<T>` : `rawPool.connect()`, `BEGIN`, `set_config` des trois variables (comme `dbContextMiddleware`), `requestDbContext.run(ctx, fn)`, `COMMIT` ; `ROLLBACK` si `fn` lève ; `release()` toujours.
  - `appelerControleur(a: Appelant, ctrl: (req, res) => Promise<unknown>, p: { params?; query?; body? }): Promise<{ status: number; corps: any }>` : construit `req.user = { id, email, role, tenantId }` et un `res` minimal (`status()`, `json()`, `send()`, `setHeader()`), résout quand `json`/`send` est appelé. À appeler à l'intérieur de `executer`.

- [ ] **Step 1:** Tests (deux tenants de test, A et B, chacun une SCI, un immeuble, un lot) :
  - `editeur de A ne lit pas un lot de B` (`appelerControleur(getLotById)` → 404)
  - `superadmin lie a A ne voit pas un lot de B`
  - `editeur limite a une SCI ne voit pas l autre SCI du meme tenant`
  - `tenant en mode cabinet : editeur refuse, superadmin accepte`
  - `interrupteur eteint apres emission : null`
  - `compte desactive apres emission : null`
  - `controleur qui leve : rollback et connexion rendue` (vérifier `rawPool.totalCount - rawPool.idleCount` inchangé)
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS. Commit `feat(connecteur): contexte d'exécution`.

### Task 5: Protocole MCP sur `/api/mcp`

**Files:**
- Create: `backend/src/connecteur/mcp/protocole.ts`, `backend/src/connecteur/mcp/route.ts`, `backend/src/connecteur/mcp/outils.ts` (registre vide ici)
- Modify: `backend/src/index.ts`
- Test: `backend/tests/connecteur/protocole.test.ts`

**Interfaces:**
- Consumes: Tâche 4.
- Produces:
  - `type Outil = { nom: string; description: string; schema: z.ZodObject<any>; lecture: boolean; executer(a: Appelant, args: any): Promise<ResultatOutil> }`
  - `type ResultatOutil = { contenu: unknown; erreur?: string }` → rendu MCP `{ content: [{ type: 'text', text: JSON.stringify(contenu) }], structuredContent: contenu, isError }`
  - `enregistrer(o: Outil): void`, `outilsPour(a: Appelant): Outil[]` (un viewer ne reçoit que les outils `lecture`)
  - `POST /api/mcp` : JSON-RPC 2.0 ; `initialize` (protocolVersion `2025-06-18`, `capabilities: { tools: {} }`, `serverInfo: { name: 'akiliproperty', version }`), `notifications/initialized` (202), `ping`, `tools/list` (annotations `readOnlyHint`, `destructiveHint: false`), `tools/call` (arguments validés par zod ; échec = `isError` avec message français). `GET`/`DELETE` → 405. Sans jeton ou jeton refusé → 401 + `WWW-Authenticate: Bearer resource_metadata="<EMETTEUR>/.well-known/oauth-protected-resource/api/mcp"`. Débit : `express-rate-limit` clé = empreinte du jeton, 60/min ; écritures 20/min comptées à part.

- [ ] **Step 1:** Tests : `sans jeton : 401 avec WWW-Authenticate`, `initialize renvoie la version`, `GET : 405`, `viewer ne voit que les outils lecture` (enregistrer deux outils factices dans le test), `arguments invalides : isError en francais`, `61e appel dans la minute : 429`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter (lire `~/inlawyer/src/lib/mcp/protocole.ts`). Monter `app.use('/api/mcp', mcpRoute)` avant `cors`. **Step 4:** PASS. Commit `feat(connecteur): protocole MCP`.

### Task 6: Outils de lecture

**Files:**
- Create: `backend/src/connecteur/mcp/outils-lecture.ts`
- Test: `backend/tests/connecteur/outils-lecture.test.ts`

**Interfaces:**
- Consumes: `appelerControleur`, `enregistrer`.
- Produces les outils (spec § 7), tous `lecture: true` :
  - `rechercher({ terme: string min 2, type?: 'sci'|'immeuble'|'lot'|'locataire'|'bail' })` → 20 résultats max `{ type, id, libelle, sci }` + `tronque: boolean` ; requête SQL directe sous le contexte (ILIKE sur nom, code, adresse).
  - `etat_locatif({ sci_id?: number })` → `getEtatLocatif`
  - `elements_manquants({ sci_id?: number })` → listes : lots `surface = 0` ou sans type, lots sans bail actif, baux sans `date_derniere_indexation`, sans `budget_charges_annuel`, sans `taxe_fonciere_annuelle`, locataires sans e-mail ; chaque entrée `{ id, libelle, manque: string[] }`
  - `impayes({ sci_id?: number })` → `getImpayesReport`
  - `indexations_a_venir({ du: date, au: date })` → `getBauxAIndexer` filtré ; texte d'accompagnement : « À appliquer depuis l'écran Indexations. »
  - `encaissements({ bail_id?: number; du?: date; au?: date })` → `getAllEncaissements`

- [ ] **Step 1:** Tests : un par outil sur le jeu de données des tenants A/B (chaque outil ne renvoie rien de B) ; `elements_manquants signale un lot de surface 0` ; `rechercher tronque au-dela de 20`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter (paramètres attendus par chaque contrôleur : lire sa signature `req.query`). **Step 4:** PASS. Commit `feat(connecteur): outils de lecture`.

### Task 7: Confirmation et outils d'écriture

**Files:**
- Create: `backend/src/connecteur/mcp/confirmation.ts`, `backend/src/connecteur/mcp/outils-ecriture.ts`
- Test: `backend/tests/connecteur/outils-ecriture.test.ts`

**Interfaces:**
- Consumes: Tâches 4 et 5.
- Produces:
  - `preparer(a: Appelant, outil: string, args: object): Promise<string>` (jeton de confirmation) ; `consommer(a, outil, args, jeton): Promise<boolean>` (empreinte des arguments sans la clé `confirmation`, JSON à clés triées).
  - Chaque outil d'écriture a `confirmation?: string` dans son schéma. Sans : renvoie `{ apercu, confirmation, message: 'Rien n’est enregistré. Rappeler avec confirmation pour valider.' }`. Avec : `consommer`, appel du contrôleur, puis `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)` avec `action = 'mcp:<outil>'`, `details = { via: 'claude', superadmin: a.superadminReel }`.
  - Refus d'écriture si `a.role === 'viewer'`.
  - Outils : `creer_immeuble`, `creer_lot`, `creer_locataire`, `creer_bail`, `completer_lot`, `completer_locataire`, `completer_bail`, `modifier_bail` (champs exacts : spec § 7 et Global Constraints). Schémas zod en `.strict()` pour que tout champ interdit soit refusé avec son nom.
  - `completer_*` : lit la ligne, refuse tout champ déjà non vide (`null`, `''`, ou `0` pour `surface`) avec « Ce champ est déjà rempli, utilisez modifier_bail ».
  - `modifier_bail` : aperçu `{ champ, avant, apres }[]` ; `end_date` refusée si `<= aujourd'hui (Europe/Paris)` ; appelle `updateBail` avec le bail complet (relu) fusionné aux changements.
  - `creer_bail` : refuse un bail actif sur le même lot dont les dates chevauchent ; `creer_locataire` : homonyme dans le tenant → aperçu avec avertissement.

- [ ] **Step 1:** Tests :
  - `sans confirmation : rien en base`
  - `confirmation : ecrit et trace mcp:creer_bail via claude`
  - `confirmation refusee si arguments changes`
  - `confirmation reutilisee : refus`
  - `confirmation d un autre utilisateur : refus`
  - `creer_bail refuse solde_reprise` (message nomme le champ)
  - `modifier_bail refuse status`
  - `modifier_bail refuse une end_date passee`
  - `completer_bail refuse un champ deja rempli`
  - `viewer : tools/call creer_lot refuse`
  - `creer_bail chevauchant un bail actif : refus`
  - `tools/list ne contient aucun outil hors des paniers 1 et 2` (liste exacte attendue de 14 noms)
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS, puis suite entière `cd backend && npx vitest run`. Commit `feat(connecteur): écriture avec aperçu et confirmation`.

### Task 8: Interrupteur, applications connectées

**Files:**
- Create: `backend/src/connecteur/connexions.routes.ts`, `frontend/src/components/ConnecteurClaude.tsx`, `frontend/src/pages/ApplicationsConnectees.tsx`
- Modify: `backend/src/index.ts` (monter `/api/connecteur` après l'authentification), `frontend/src/pages/AdminTenants.tsx` (sélecteur trois états par client), `frontend/src/App.tsx`, menu du compte
- Test: `backend/tests/connecteur/connexions.test.ts`

**Interfaces:**
- Produces :
  - `PUT /api/connecteur/tenants/:id` `{ mode: 'eteint'|'cabinet'|'client' }` (superadmin seul) ; passer à `eteint` révoque tous les jetons du tenant.
  - `GET /api/connecteur/mes-connexions` → `[{ famille, client, tenant, cree_le, dernier_usage }]` ; `DELETE /api/connecteur/mes-connexions/:famille`.
  - `GET /api/connecteur/tenants/:id/connexions`, `DELETE /api/connecteur/tenants/:id/connexions` (superadmin).
  - Journal d'audit : `AuditLog.tsx` affiche « via Claude » quand `details.via === 'claude'`.
- [ ] **Step 1:** Tests : `editeur ne change pas l interrupteur`, `passer a eteint revoque les jetons`, `couper sa connexion : jeton refuse ensuite`, `editeur ne voit pas les connexions d un autre`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter back puis front. **Step 4:** PASS, `npx tsc --noEmit` front et back, suite entière. Commit `feat(connecteur): interrupteur et applications connectées`.

### Task 9: Essai local puis mise en prod

- [ ] **Step 1:** Local : back `PORT=3010 FRONTEND_URL=http://localhost:5173 PUBLIC_URL=http://localhost:3010 OAUTH_RETOURS_DEV=http://localhost:6274/oauth/callback npm run dev` ; `npx @modelcontextprotocol/inspector` ; parcours OAuth complet, chaque outil, une création de bail confirmée. Attendu : bail visible à l'écran, ligne « via Claude » au journal.
- [ ] **Step 2:** Prod, vérifications avant : `cat /opt/akili/akili-property/REVISION`, `git merge-base --is-ancestor <revision> HEAD`, liste des migrations appliquées ; renuméroter 027 si besoin. Dire au porteur ce que le déploiement embarque en plus du connecteur.
- [ ] **Step 3:** Sauvegarde `property_management` (`/opt/akili/backups/property-<date>-avant-027.sql.gz`), migration en `psql -U akili -1`, `git archive` vers `/opt/akili/akili-property`, `docker compose build akili-property && docker compose up -d --no-deps akili-property`.
- [ ] **Step 4:** nginx : bloc `location ^~ /.well-known/oauth-` vers `127.0.0.1:3006` **avant** le bloc acme-challenge ; `nginx -t` puis reload ; vérifier `curl -s https://akiliproperty.fr/.well-known/oauth-authorization-server` (JSON) et `curl -si -X POST https://akiliproperty.fr/api/mcp` (401 + `WWW-Authenticate`) ; `renew-certs.sh --dry-run` toujours OK.
- [ ] **Step 5:** Passer le client Groupe Slama en `cabinet` ; le porteur ajoute le connecteur dans Claude.ai (adresse seule, sans ID client) et saisit un vrai bail Slama.
