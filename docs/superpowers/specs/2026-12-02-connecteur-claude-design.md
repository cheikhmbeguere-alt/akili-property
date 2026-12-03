# akiliproperty : connecteur Claude (serveur MCP)

Date : 02/12/2026. Statut : conception validée par le porteur le 02/12 (décisions au § 13), rien n'est codé.

## 1. But et pourquoi

Le Groupe Slama (12 SCI, immeubles déjà créés depuis le cadastre) doit compléter son patrimoine dans akiliproperty : lots, locataires, baux. Le cabinet veut que ce remplissage se fasse aussi en parlant à Claude : « voici le bail PDF, crée-le », « quels lots de SCI SHARON sont vides ? », « qu'est-ce qui manque pour finir l'état locatif ? ».

Le connecteur sert d'abord au **cabinet** pour saisir les baux Slama, puis aux **comptes Slama** une fois rodé.

Échec, même si techniquement ça marche :
- Claude voit ou touche une SCI qu'on ne voit pas à l'écran, ou un autre client ;
- Claude fait bouger de l'argent (encaissement, indexation, quittance) ou écrit à un locataire ;
- une écriture sans trace de qui l'a demandée.

## 2. Ce qui borne le connecteur (décidé avec le porteur le 02/12)

| Panier | Contenu | Connecteur |
|---|---|---|
| 1. Remplir le patrimoine | Créer immeuble, lot, locataire, bail. Compléter les champs vides ou non financiers : surface et type d'un lot, date de dernière indexation, budget de charges, taxe foncière, coordonnées d'un locataire. (Création depuis le cadastre : reste un bouton de l'écran, pas d'outil.) | **Ouvert**, avec aperçu puis confirmation |
| 2. Corriger un bail existant | Loyer, charges, dates, durée, préavis, dépôt de garantie | **Ouvert**, aperçu avant/après obligatoire puis confirmation |
| 3. Argent et tiers | Solde de reprise et loyer de reprise, date de réception du dépôt de garantie, statut d'un bail, encaissements (saisie, lettrage, import Pennylane), **indexation** (application), quittances, relances, fin de bail, sortie et dépôt de garantie | **Fermé.** Claude peut seulement lister et préparer : indexations dues, relances à faire. On valide à l'écran. |
| 4. Jamais | Toute suppression, comptes et droits, clés Pennylane, clients (tenants), logos, synchronisations | **Fermé**, même pour un admin |

Règles transverses :
- Claude n'a **jamais plus de droits que la personne connectée** : un viewer est en lecture seule, un éditeur reste sur ses SCI (`getAuthorizedSciIds`), le cloisonnement par client (RLS) s'applique.
- **L'auteur vient du jeton**, jamais d'un argument d'outil.
- Chaque écriture est marquée « via Claude » dans l'historique (`audit_logs`), avec la personne.

## 3. Approches envisagées

| Approche | Pour | Contre | Retenue |
|---|---|---|---|
| **A. Reprendre le connecteur InLawyer** : OAuth dans akiliproperty, route `/api/mcp` écrite à la main | Modèle en prod depuis le 20/11 ; Claude.ai l'exige pour un connecteur distant ; jetons révocables | 3-4 j | **Oui** |
| B. Clé personnelle à copier-coller | Simple | Claude.ai ne l'accepte pas pour un connecteur web ; clé qui circule chez un client | Non |
| C. Passer par InAI / Increase | Un seul point d'entrée | akiliproperty est dans l'univers akili (Hetzner, base séparée) : mélange interdit | Non |

## 4. Transport

- Adresse : `https://akiliproperty.fr/api/mcp`. Streamable HTTP (spécification MCP 2025-06-18), sans état : chaque requête porte son jeton.
- Écrit à la main, sans SDK, comme InLawyer : `initialize`, `ping`, `tools/list`, `tools/call`. Réponses JSON ; `GET` et `DELETE` en 405.
- ⚠️ Pièges connus de cette appli :
  - **CORS** : l'API renvoie une 500 pour toute origine hors liste. `/api/mcp`, `/oauth/*` et `/.well-known/oauth-*` doivent être montés **avant** le middleware `cors` (ou l'accepter sans `Origin`).
  - **nginx** : `/.well-known/` sert déjà aux certificats (acme-challenge). Ajouter un bloc qui envoie `/.well-known/oauth-protected-resource` et `/.well-known/oauth-authorization-server` vers le conteneur, sans casser le renouvellement.
  - **Limiteur** `/api/` (2000 / 15 min) : le connecteur a son propre plafond (§ 8).

## 5. Connexion : OAuth 2.1 (copie d'InLawyer)

akiliproperty est serveur de ressources et serveur d'autorisation.

| Adresse | Rôle |
|---|---|
| `/.well-known/oauth-protected-resource` | RFC 9728 |
| `/.well-known/oauth-authorization-server` | RFC 8414, annonce `authorization_response_iss_parameter_supported` (RFC 9207, pour ChatGPT plus tard) |
| `/oauth/register` | Inscription automatique (RFC 7591), adresses de retour en **liste blanche** : `https://claude.ai/api/mcp/auth_callback` et `https://claude.com/api/mcp/auth_callback` |
| `/oauth/authorize` | PKCE S256 obligatoire, `resource` = notre `/api/mcp` (RFC 8707) |
| `/oauth/token` | `authorization_code`, `refresh_token` |
| `/oauth/revoke` | RFC 7009 |

Sans jeton, `/api/mcp` répond 401 avec `WWW-Authenticate` vers les métadonnées.

**Parcours** : Claude ouvre `/oauth/authorize`, qui renvoie vers une page de l'appli React `/autoriser`. Si la personne n'est pas connectée, elle passe par la connexion habituelle (mot de passe ou Microsoft) puis revient. La page affiche « Claude demande l'accès à votre compte akiliproperty chez *Groupe Slama* » et la liste des paniers ouverts. « Autoriser » appelle `POST /oauth/authorize/decision` avec le jeton de session de l'appli, qui émet le code et redirige vers Claude.

**Jetons** : opaques, seule l'empreinte SHA-256 est stockée. Accès 1 h, renouvellement 30 j à usage unique ; la réutilisation d'un jeton déjà tourné coupe toute la famille. Code 60 s, usage unique. À chaque appel on revérifie : compte actif, client avec connecteur allumé.

**Superadmin (cabinet)** : un jeton superadmin donnerait tous les clients d'un coup. Sur la page de consentement, le superadmin **choisit un client** ; le jeton est lié à ce client. Ses appels tournent avec le **rôle `admin` et le `tenant_id` de ce client** (variables RLS et `getAuthorizedSciIds`) : la RLS et `resolveRequestSciIds` laissent tout voir au rôle `superadmin` quel que soit `app.tenant_id`, lier le jeton ne suffirait donc pas. L'historique garde l'`user_id` réel. Pour travailler sur un autre client, on reconnecte.

## 6. Réglages

- `tenants.connecteur_claude` à **trois états** : `eteint` (défaut), `cabinet` (seuls les superadmins liés à ce client), `client` (aussi les comptes du client). Réglé par le superadmin dans Admin > Clients. Slama passe d'abord en `cabinet`, puis en `client` une fois rodé et la mention ajoutée aux conditions (§ 8). Vérifié à l'autorisation et à chaque appel.
- Page « Applications connectées » dans le compte de chaque personne : ses connexions, dernier usage, « Couper ». Le superadmin voit toutes les connexions d'un client et peut tout couper.

## 7. Les outils

Noms en français, description courte qui dit quand s'en servir, annotations MCP (`readOnlyHint`, `destructiveHint`). Réponses JSON. Refus = résultat d'outil `isError: true` avec une phrase claire.

**Réutilisation** : chaque outil appelle le contrôleur existant (`createBail`, `updateLot`…) par un petit adaptateur qui lui passe une requête construite (utilisateur du jeton, corps validé par zod) et récupère la réponse, dans le même contexte base (`dbContextMiddleware` : transaction + variables RLS). Ainsi les contrôles de l'écran s'appliquent à l'identique. *Choix du concepteur* ; si un contrôleur s'y prête mal, extraire sa logique en service.

### Lecture (tous rôles)

| Outil | Effet |
|---|---|
| `rechercher` | SCI, immeubles, lots, locataires, baux par nom, code, adresse. 20 au plus, « tronqué » sinon. |
| `etat_locatif` | État locatif lot par lot d'une SCI ou de tout le client (réutilise `/api/reports/etat-locatif`) |
| `elements_manquants` | Lots sans surface ou sans type, lots vacants, baux sans date d'indexation, sans budget de charges, sans taxe foncière, locataires sans e-mail |
| `impayes` | Impayés par ancienneté |
| `indexations_a_venir` | Indexations dues sur une période, avec l'indice à appliquer (préparation, panier 3) |
| `encaissements` | Lecture des encaissements d'un bail ou d'une période |

### Écriture (éditeur et admin, paniers 1 et 2)

| Outil | Panier |
|---|---|
| `creer_immeuble`, `creer_lot`, `creer_locataire`, `creer_bail` | 1 |
| `completer_lot`, `completer_locataire`, `completer_bail` : champs listés au § 2, **seulement s'ils sont vides** ; un champ déjà rempli est refusé avec renvoi vers `modifier_*` | 1 |
| `modifier_bail` : loyer, charges, TVA, dates, durée, préavis, montant du dépôt, franchise, fréquence de quittancement, et les champs de `completer_bail` déjà remplis. `end_date` seulement si elle reste **postérieure à aujourd'hui**. Jamais `status`, `solde_reprise`, `loyer_reprise`, `depot_garantie_received_date`. | 2 |

`creer_bail` accepte les clauses (dont franchise et fréquence de quittancement) mais **refuse** `solde_reprise`, `loyer_reprise`, `solde_reprise_date`, `depot_garantie_received_date` et `status` : un arriéré de reprise se saisit à l'écran.

**Aperçu puis confirmation** pour toute écriture : premier appel sans `confirmation` → aucune écriture, renvoie l'aperçu (ce qui sera créé, ou ancienne et nouvelle valeur) et un `confirmation` à usage unique valable 10 min, lié à la personne, à l'outil et aux arguments exacts (empreinte). Second appel avec ce `confirmation` → écriture. Arguments différents = refus.

**Doublon** : `creer_bail` refuse un bail actif déjà présent sur le même lot aux mêmes dates ; `creer_locataire` signale un homonyme dans le client et demande confirmation.

**Trace** : chaque écriture ajoute une ligne `audit_logs` `action = 'mcp:<outil>'`, `details.via = 'claude'`, en plus de celle du contrôleur. Le journal d'audit l'affiche « via Claude ».

## 8. Sécurité

- Cloisonnement : un jeton du client A contre un identifiant de lot du client B → introuvable.
- Injection de consignes : noms de locataires et libellés sont du texte tiers renvoyé à Claude. Les écritures sont limitées aux paniers 1 et 2 et passent toutes par l'aperçu confirmé ; rien ne déplace d'argent ni n'écrit à un tiers.
- Débit : 60 appels par minute et par jeton, dont 20 écritures ; au-delà 429.
- Données chez Anthropic : ce que Claude lit transite chez Anthropic. Mention à ajouter aux conditions avant ouverture aux comptes Slama ; recommander une offre Claude Team ou Enterprise.

## 9. Données (migration 027)

- `oauth_clients` (globale) : client_id, nom, adresses de retour, date.
- `oauth_codes` : empreinte, défi PKCE, user_id, tenant_id, client_id, resource, expiration, utilisé le.
- `oauth_jetons` : empreinte, type, famille, user_id, tenant_id, client_id, expiration, dernier usage, révoqué le.
- `mcp_confirmations` : empreinte, user_id, outil, empreinte des arguments, expiration, utilisée le.
- `tenants.connecteur_claude text NOT NULL DEFAULT 'eteint' CHECK (connecteur_claude IN ('eteint','cabinet','client'))`.

Pas de RLS sur ces tables (comme `users`, `audit_logs`) : elles ne sont lues que par le code OAuth et MCP, toujours filtrées par user_id.

## 10. Tests

vitest (dossier `backend/tests`) :
- OAuth : PKCE faux, code réutilisé ou expiré, adresse de retour hors liste, `resource` différent, rotation et réutilisation (famille coupée), compte désactivé, connecteur éteint.
- Cloisonnement : autre client, SCI hors permissions d'un éditeur, superadmin lié à un client.
- Paniers : viewer qui tente une écriture ; `completer_bail` avec un champ du panier 2 ; aucun outil du panier 3 ou 4 dans `tools/list`.
- Confirmation : écriture sans confirmation, confirmation réutilisée, expirée, d'une autre personne, arguments changés.
- Sabotage : retirer chaque garde et vérifier qu'un témoin rougit.

Essais réels : MCP Inspector en local, puis Claude.ai contre la prod sur le client du cabinet, puis saisie d'un vrai bail Slama.

## 11. Découpage

| Lot | Contenu | Estimation |
|---|---|---|
| A | OAuth, page `/autoriser`, migration 027, CORS et nginx | 1,5 j |
| B | `/api/mcp`, adaptateur, outils de lecture | 1 j |
| C | Outils d'écriture, aperçu et confirmation, trace | 1 j |
| D | Interrupteur, Applications connectées, témoins, essai Claude, déploiement | 0,5 j |
| | **Total** | **3 à 4 j** |

Déploiement : avant tout, lire `/opt/akili/akili-property/REVISION` et les migrations appliquées en prod ; partir d'une branche qui contient la révision en prod (au minimum 37c87b7, 1628031, a093740) ; renuméroter la migration si besoin ; ne pas embarquer de changement étranger au connecteur sans le dire. Sauvegarde, migration, build, bloc nginx.

## 12. Laissé au constructeur

Noms exacts des champs des outils, forme de l'aperçu, présentation de la page `/autoriser` (charte AKILI), découpage interne des fichiers.

## 13. Décisions du porteur (02/12/2026)

1. Paniers 1 à 4 tels que le § 2 ; l'indexation reste au panier 3 (Claude prépare, on applique à l'écran).
2. Reprise : franchise et fréquence de quittancement ouvertes ; solde de reprise et réception du dépôt fermés.
3. « Compléter » = remplir un champ vide seulement ; remplacer passe par `modifier_bail` avec aperçu avant/après.
4. Date de fin : corrigeable seulement si elle reste future ; statut jamais.

Choix du concepteur, après relecture : interrupteur à trois états, superadmin rabattu en admin du client choisi, pas d'outil cadastre, branche et numéro de migration vérifiés au déploiement.

## 14. Option « Tous les clients » (décision du porteur, 02/12 après la mise en prod)

Le porteur doit pouvoir utiliser tout akiliproperty depuis une seule connexion, sans se reconnecter à chaque client.

- Sur la page « Autoriser », un **superadmin** voit en tête de liste l'option **« Tous les clients »**. Personne d'autre ne la voit, et le serveur la refuse à tout autre rôle.
- Le code et les jetons portent alors `tenant_id = NULL` (migration 028 : `DROP NOT NULL` sur `oauth_codes.tenant_id` et `oauth_jetons.tenant_id`).
- À chaque appel, `resoudreAppelant` exige que la personne soit **toujours superadmin et active**. L'appel tourne alors en rôle `superadmin` (contexte RLS `tenant_id = 0`, comme l'écran du superadmin) : Claude voit exactement ce que le superadmin voit à l'écran, pas plus.
- Choix du concepteur : l'interrupteur par client continue de régir les connexions liées à un client et les comptes clients ; il ne limite pas une connexion « Tous les clients », qui est l'accès du cabinet lui-même. Couper une telle connexion se fait dans « Applications connectées ».
- Les paniers ne changent pas (§ 2). Chaque aperçu d'écriture affiche en tête le **client** concerné (déduit de la SCI, de l'immeuble, du lot ou du bail visé). `creer_immeuble` exige déjà une SCI, donc le client est toujours déterminé.
- Trace : `details.tous_clients = true` dans `audit_logs`. « Applications connectées » affiche « Tous les clients ».
- Choix du constructeur : la page envoie `tenant_id: "tous"` (valeur texte exacte) ; `null` ou l'absence de valeur ne valent jamais « tous » (400 / 403). `/oauth/autoriser/contexte` rend `tousClients: true` au seul superadmin. Un aperçu `creer_locataire` en « tous » rend `client: null` et un champ `rattachement` : le locataire prend le client du lot de son premier bail, comme à l'écran du superadmin. Migration à appliquer avant le code.
