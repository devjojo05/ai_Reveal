# Sécurité et conformité

## En place (phase 1)

| Risque | Mesure | Code |
|---|---|---|
| Vol d'identifiants | Aucun mot de passe : connexion par signature du wallet (ed25519), nonce unique de 5 min consommé atomiquement (pas de rejeu), message lié au domaine | `src/server/auth/service.ts` |
| Vol de sessions en base | Seul le hash SHA-256 des jetons est stocké | `src/server/auth/sessions.ts` |
| XSS → vol de session | Cookie `HttpOnly`, React échappe le contenu, noms d'affichage filtrés | |
| CSRF | Vérification de l'en-tête `Origin` sur toute écriture, `SameSite=Lax` | `src/server/http.ts` |
| Abus de connexion | Limitation par IP des demandes de signature et des connexions | `src/server/auth/service.ts` |
| Redirection ouverte | `safeNext()` n'accepte que des chemins internes | `src/lib/safe-next.ts` |
| Injection SQL | Prisma et requêtes paramétrées uniquement | |
| Entrées invalides | Validation Zod de toute entrée ; corps JSON limité à 64 Ko | |
| Clickjacking, sniffing | `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` | `next.config.ts` |
| Fuite de secrets | Chiffrement AES-256-GCM, rien côté client, `.env` ignoré par Git | |
| Traçabilité | Journal d'audit des opérations sensibles | `src/server/audit.ts` |

**Déploiement** : l'application doit être derrière un proxy (hébergeur, CDN, nginx) qui renseigne `X-Forwarded-For`. C'est nécessaire pour que la limitation de débit par IP soit fiable.

## Ajouté avec les phases 2 à 10

| Risque | Mesure | Code |
|---|---|---|
| Double crédit d'un paiement | Clé d'idempotence unique par écriture, verrou de ligne sur la commande, webhooks dédupliqués | `billing/ledger.ts`, `billing/orders.ts` |
| Incohérence financière | Écritures équilibrées vérifiées, contraintes CHECK en base (montants positifs, réduction ≤ sous-total, crédits ≥ 0) | migration `phases2_10` |
| Paiement Solana falsifié | Vérification serveur de la transaction **finalisée** : montants, destinataires, mint, clé de référence ; signature utilisable une seule fois | `payments/solana.ts` |
| Garde de fonds crypto | Aucune : la part du créateur va directement sur son wallet ; le serveur ne détient aucune clé privée | |
| SSRF via les connecteurs | Résolution DNS et refus des adresses privées en production, `redirect: error`, délais maximaux | `ai/url-guard.ts` |
| Fuite des clés des créateurs | Chiffrement AES-256-GCM, jamais renvoyées au navigateur (seulement une empreinte masquée) | `studio/studio.ts` |
| Coûts IA incontrôlés | Quota obligatoire sur chaque offre, réservation atomique des unités, démonstrations plafonnées, limitation par clé | `billing/entitlements.ts`, `ai/run.ts` |
| Vol de compte | Aucun mot de passe : signature du wallet (ed25519) sur un défi à usage unique de 5 minutes, sessions HttpOnly, appareils révocables | `auth/service.ts` |
| Webhooks sortants | Signés HMAC-SHA256 avec horodatage, URL publiques uniquement | `developers/events.ts` |
| Contenu des échanges IA | Jamais stocké : seules la taille et les métadonnées sont journalisées | `ai/run.ts` |
| Fraude à l'affiliation | Pas d'auto-parrainage, attribution à l'inscription seulement, commissions bloquées pendant la fenêtre de remboursement | `affiliate/affiliate.ts` |
| Données sur la blockchain | Aucune donnée personnelle : seuls des virements avec une clé de référence opaque | `server/payments/solana.ts` |

## Ajouté avec la CLI (phase 11)

| Risque | Mesure | Code |
|---|---|---|
| Clé API trop puissante | Périmètres `run` et `studio` ; l'administration, la création de clés, les commandes et paiements, l'export des données et l'approbation d'une connexion de CLI refusent toute clé API (session uniquement) : une clé volée ne peut ni en créer d'autres, ni payer | `http.ts` (`authed`), `developers/api-keys.ts` |
| Connexion de la CLI détournée | Code court (8 caractères sans ambiguïté) à vérifier, approbation par l'utilisateur connecté avec son wallet, avertissement contre l'hameçonnage, expiration en 10 minutes, demandes limitées par IP et par utilisateur | `developers/device.ts`, `/cli/authorize` |
| Clé interceptée pendant la connexion | La clé n'est remise qu'une fois (transition atomique) ; sa copie chiffrée est effacée dès la remise ; le serveur ne garde que son empreinte | `developers/device.ts` |
| Secret d'un créateur dans un dépôt Git | Le manifeste ne contient que le nom de la variable (`secretEnv`) ; la valeur reste dans `.env`, ignoré par `init` ; le serveur la chiffre et ne la renvoie jamais | `cli/src/manifest.ts` |
| Fichier téléversé malveillant | Format déterminé par les octets du fichier (PNG, JPEG, GIF, WEBP), SVG et HTML refusés, 5 Mo, nom aléatoire, servi avec `nosniff` et une CSP `sandbox` sans script, 100 envois par heure | `storage/uploads.ts`, `api/v1/files` |
| Tâches de fond arrêtées sans que personne ne le voie | Signal de vie écrit à chaque passage du worker, affiché par `/api/v1/health` (« degraded ») et l'administration | `worker-status.ts` |
| E-mails en double | Rappel de renouvellement réservé atomiquement avant l'envoi : un seul par période, même avec deux workers | `billing/subscriptions.ts` |

## IA locales et app de bureau (phase 12)

| Risque | Mesure | Code |
|---|---|---|
| Modèle intercepté ou copié en transit | Chiffré sur le poste du développeur (AES-256-GCM par blocs authentifiés, clé propre à la version) ; la plateforme stocke la clé chiffrée par ENCRYPTION_KEY | `src/lib/packages/format.ts` |
| Paquet modifié après validation | Manifeste signé ed25519 par la plateforme (empreintes de tous les fichiers) ; l'app vérifie avec la clé publique intégrée lors de sa construction | `src/lib/packages/signing.ts`, `packages/review.ts` |
| Clé de contenu volée | Remise chiffrée pour un appareil précis (X25519 + HKDF + AES-GCM) ; clé privée de l'appareil protégée par DPAPI ; 3 appareils au maximum, retirables | `src/lib/packages/sealed.ts`, `packages/library.ts` |
| Usage après remboursement ou fin d'abonnement | Licence signée de 30 jours au plus, renouvelée en ligne uniquement si le droit est actif | `packages/library.ts` |
| Malware dans une IA | Vérification automatique (intégrité, GGUF, antivirus, API sensibles, exécution réelle sans réseau où toute tentative de connexion vaut refus), code natif refusé, IA en code exécutées dans un bac à sable Chromium sans réseau ni permission | `packages/checks.ts`, `packages/web-verify.ts`, `desktop/src/main/engine-web.ts` |
| Fichier hébergé chez le développeur remplacé | Téléchargé et vérifié par le serveur au contrôle (https, adresses publiques, redirections contrôlées) ; l'app refuse toute empreinte différente du manifeste signé | `packages/checks.ts`, `desktop/src/main/downloads.ts` |
| Interface de l'app compromise | Fenêtre isolée (sandbox, contextIsolation, CSP, aucun contenu distant), canaux IPC validés (zod) et liste blanche | `desktop/src/main/main.ts`, `desktop/src/preload.ts` |
| Lien de paiement détourné | Jeton HMAC propre à la commande ; ne permet que de payer cette commande, et seule la signature du wallet paie | `payments/pay-link.ts` |

**Limite** : un modèle exécuté localement est déchiffré pendant son utilisation. La protection contre la copie est dissuasive, et cela est indiqué aux développeurs.

## Durcissement (phase 13)

### Failles corrigées

| Faille | Risque | Correction |
|---|---|---|
| Une clé de la CLI (périmètre `studio`) pouvait changer le wallet de réception | Une clé volée détournait toutes les ventes futures | Le wallet de réception doit être **lié au compte** (preuve par signature) ; le changer exige une session confirmée, jamais une clé API |
| Une session volée pouvait lier un nouveau wallet | Accès permanent à la place du titulaire, même après déconnexion | Lier un wallet exige une **signature récente** d'un wallet déjà lié |
| Une session volée pouvait créer des clés API, des webhooks, autoriser un terminal, changer l'e-mail, exporter les données, supprimer le compte ou agir en administrateur | Prise de contrôle durable, fuite de données | Toutes ces actions exigent une **confirmation par le wallet de moins de 15 minutes** |
| Les requêtes sortantes vérifiaient le DNS avant de se connecter | « DNS rebinding » : atteindre le réseau interne de la plateforme | La vérification se fait **au moment de la connexion** (`guardedFetch`), redirections jamais suivies automatiquement |
| La déconnexion de la CLI et de l'app oubliait la clé sans la révoquer | Une copie de la clé restait utilisable | La clé se **révoque sur le serveur** à la déconnexion |
| Une offre gratuite exigeait un wallet de réception | Blocage injustifié | Seules les offres payantes l'exigent |

### Comptes et sessions

| Mesure | Code |
|---|---|
| Confirmation par signature du wallet pour les actions sensibles. Une session est confirmée pendant 15 minutes après chaque signature ; ensuite, l'action renvoie `reauth_required` et l'interface propose « Confirmer avec mon wallet » (`/login?reauth=1`). | `auth/sessions.ts`, `http.ts` (`authed({ elevated })`, `requireElevated`) |
| Une nouvelle connexion ferme la session précédente du même navigateur | `api/v1/auth/wallet` |
| En production, cookie de session `__Host-` (https uniquement, sans domaine, chemin `/`) | `auth/sessions.ts` |
| Alertes de sécurité par e-mail : nouveau wallet lié, wallet de réception changé, nouvelle clé API, nouvel appareil autorisé. Elles sont aussi journalisées. | `security-notify.ts` |
| La page d'autorisation d'un terminal affiche l'adresse IP tronquée du demandeur (ex. `203.0.113.x`), jamais l'IP complète | `developers/device.ts`, `/cli/authorize` |

### Clés API

- Une clé ne peut jamais administrer, créer d'autres clés, payer, changer le wallet de réception, l'e-mail ou les wallets liés.
- Elle peut se révoquer elle-même (`POST /api/v1/me/api-key/revoke`).
- La CLI refuse un serveur en http, sauf `localhost`.

### Pages web

| Mesure | Code |
|---|---|
| Content Security Policy **à nonce** : un nombre aléatoire par requête, apposé par Next.js sur ses scripts, avec `'strict-dynamic'`, **sans `'unsafe-inline'`** pour les scripts. Une injection de HTML ne peut plus exécuter de JavaScript. | `src/proxy.ts` |
| Pas de cadre (`frame-ancestors 'none'`), pas d'objet, pas de `base` détournable | `src/proxy.ts` |
| En-têtes d'isolation : `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy` étendue, `X-DNS-Prefetch-Control`, `X-Permitted-Cross-Domain-Policies`, HSTS en production | `next.config.ts` |
| Les réponses de l'API interdisent tout contenu actif (`default-src 'none'`) | `next.config.ts` |
| La police Google appelée par le composant wallet de Solana est bloquée : aucune requête vers un tiers | `src/proxy.ts` |

### Requêtes sortantes, stockage, abus

| Mesure | Code |
|---|---|
| `guardedFetch` : résolution DNS vérifiée à la connexion pour les connecteurs, les webhooks et les fichiers des développeurs | `ai/url-guard.ts` |
| Quota de stockage par créateur (200 Go par défaut, réglable : `storage.creator_quota_gb`), vérifié **avant** tout envoi. Les envois sont refusés s'il reste moins de 5 Go libres sur le serveur. | `packages/packages.ts`, `packages/common.ts` |
| Limites de fréquence : création de paquets (30/h), morceaux envoyés (20 000/jour), paiement Solana Pay et confirmation par lien (30/min par commande) | `packages/packages.ts`, `api/v1/solana-pay`, `api/v1/pay` |
| Les fichiers des paquets retirés ou refusés sont supprimés ; le worker supprime les fichiers orphelins | `packages/review.ts`, `packages/packages.ts` |
| Le code d'une IA est signalé à l'équipe s'il utilise `fetch`, WebSocket, WebRTC, des workers, `eval`… | `packages/checks.ts` |

### Clés et rotation

| Clé | Rotation |
|---|---|
| `ENCRYPTION_KEY` (secrets en base) | Format `v2.<id de clé>…`. Nouvelle clé dans `ENCRYPTION_KEY`, ancienne dans `ENCRYPTION_KEY_PREVIOUS`, puis `npm run keys:rotate`. Les secrets `v1` restent lisibles. |
| `PACKAGE_SIGNING_KEY` (paquets, licences) | Les signatures portent l'identifiant de la clé. L'app fait confiance à plusieurs clés : `PACKAGE_SIGNING_PUBLIC_KEY` plus `PACKAGE_SIGNING_PUBLIC_KEYS_NEXT`. On publie l'app avec la clé suivante, puis on bascule le serveur. |

### App de bureau

| Mesure | Code |
|---|---|
| **Fusibles Electron** posés sur l'exécutable : pas de mode Node (`RunAsNode`), pas d'inspecteur, pas de `NODE_OPTIONS`, intégrité de l'archive vérifiée, chargement depuis l'archive uniquement | `desktop/electron-builder.yml` |
| App installée : le débogage à distance est refusé (l'app se ferme), sans menu ni outils de développement | `desktop/src/main/hardening.ts` |
| Bac à sable imposé à tous les rendus. Ni permission (caméra, micro, appareils, partage d'écran), ni téléchargement, ni navigation, ni vue imbriquée. Une nouvelle fenêtre ne peut ouvrir dans le navigateur que les pages du serveur. | `hardening.ts` |
| Le processus principal n'accepte que les appels du cadre principal de l'interface (`app://bundle`) ; chaque canal est validé (zod) | `desktop/src/main/main.ts` |
| CSP de l'interface posée par le protocole `app://`, en plus de la balise meta (aucune connexion réseau depuis l'interface) | `hardening.ts` |
| La publication ne lit que les fichiers choisis par l'utilisateur dans la boîte de dialogue | `main.ts` |
| Serveur en https obligatoire (sauf local) ; fichiers des développeurs en https obligatoire | `hardening.ts`, `downloads.ts` |
| Horloge reculée détectée hors ligne : elle ne prolonge pas une licence | `store.ts`, `library.ts` |
| Bac à sable des IA `web` : réseau bloqué trois fois (filtre de requêtes, CSP, proxy inexistant), WebRTC sans UDP direct, téléchargements et boîtes de dialogue bloqués, 5 minutes au plus par exécution, sorties vérifiées (images et sons uniquement en `data:`) | `engine-web.ts` |
| Rapports de plantage conservés en local, jamais envoyés | `main.ts` |

**Vérifié** : une IA de test a tenté de sortir par `fetch`, WebSocket, WebRTC (serveur STUN public) et une image externe. Les quatre voies sont bloquées, dans l'app empaquetée, et l'IA lit bien ses propres fichiers. L'app installée lancée avec `--remote-debugging-port` se ferme sans ouvrir le port.

### Dépendances (npm audit, 29/11/2026)

L'app de bureau n'a aucune vulnérabilité dans ce qu'elle embarque (`npm audit --omit=dev` : 0). Seul l'outil de construction de l'installateur (electron-builder) utilise une version de minimatch vulnérable (modérée), sur nos propres motifs de fichiers : sans impact. postcss a été mis à jour (8.5.34) le 29/11/2026. Pour le serveur, aucune vulnérabilité restante n'est exploitable dans notre usage, et les correctifs exigent des changements de version majeurs, à planifier :

| Paquet | Gravité | Pourquoi le risque est faible | Correctif |
|---|---|---|---|
| bigint-buffer (via @solana/spl-token) | élevée | Sert seulement à construire nos propres instructions de paiement, sans lire de données externes | Remplacer @solana/spl-token par @solana/kit |
| deepmerge-ts, effect (via prisma CLI) | élevée | Lecture de la configuration de Prisma lors des migrations, jamais pendant une requête | Passer à Prisma 7 |
| stream-json, uuid (via @solana/web3.js) | modérée | Lisent les réponses du nœud RPC choisi par la plateforme | Choisir un fournisseur RPC de confiance ; passer à @solana/kit |

### Sauvegardes

- `npm run db:backup` sauvegarde toutes les tables en SQL pur, sans outil externe. Le fichier est compressé puis chiffré (AES-256-GCM, clé dérivée d'`ENCRYPTION_KEY`).
- Le worker en fait une par jour et garde les 14 dernières (`BACKUP_DIR`, `BACKUPS_ENABLED=false` pour désactiver).
- `npm run db:restore -- <fichier> --yes` remplace toutes les données, dans une seule transaction, après avoir vérifié que les migrations sont identiques.
- Gardez une copie hors de la machine, et conservez `ENCRYPTION_KEY` : sans elle, une sauvegarde est illisible.
- En production, ajoutez les sauvegardes de l'hébergeur de la base (restauration à un instant précis).

### Procédure en cas de compromission

1. **Compte d'un utilisateur** : il se reconnecte avec son wallet, puis révoque dans le tableau de bord (Sécurité) :
   - les appareils inconnus ;
   - les clés API inconnues ;
   - les wallets inconnus.

   Les alertes e-mail indiquent quoi chercher.
2. **Clé de chiffrement** : rotation (`npm run keys:rotate`), puis rotation des secrets des connecteurs auprès de leurs fournisseurs.
3. **Clé de signature** :
   - publier une app qui fait confiance à la nouvelle clé ;
   - basculer le serveur sur cette clé ;
   - retirer (`revoke`) les paquets signés pendant l'incident.
4. Le journal d'audit (`/admin/audit`) retrace chaque action sensible : acteur, cible, date.

## Vérification automatique des publications (phase 14)

La validation manuelle est remplacée par une vérification automatique approfondie ; un administrateur ne tranche que les cas où un contrôle indispensable n'a pas pu avoir lieu, et peut vérifier une version publiée (badge vert).

| Risque | Mesure | Code |
|---|---|---|
| Modèle malformé qui exploite le moteur | Le vrai moteur llama.cpp charge chaque variante dans un **processus séparé**, avec un environnement sans aucun secret (ni base, ni clés), un délai maximal (5 min + 3 min par Go) et un arrêt forcé. Un plantage vaut refus. En production, faire tourner ce processus sous un compte sans droits ou dans un conteneur. | `scripts/verify-model.mjs`, `packages/model-verify.ts` |
| Poids corrompus, tokeniseur cassé, modèle qui ne génère rien | Validation de chaque tenseur (`checkTensors`), aller-retour du tokeniseur, vraie génération (texte lisible), respect du schéma JSON | `scripts/verify-model.mjs` |
| IA en code qui exfiltre des données | Exécution réelle dans un Chromium sans interface : chaque requête est interceptée (page et workers), WebSocket, WebRTC, `sendBeacon` et violations de CSP relevés, proxy inexistant. Une seule tentative vaut refus. Profil de navigateur temporaire supprimé après le test. | `packages/web-verify.ts` |
| Contenu interdit, arnaque, vol de wallet | Règles automatiques sur la fiche, les prompts, les modes, les suggestions et la fiche du modèle (refus net : abus sur mineurs, images intimes non consenties, logiciels malveillants, armes, faux documents, demande de phrase de récupération, clé secrète visible) ; relecture par Claude si `ANTHROPIC_API_KEY` est configurée (sortie structurée ; un refus d'examen ou un cas incertain va à un administrateur). Toute modification d'une fiche est recontrôlée. | `review/policy.ts`, `studio/studio.ts` |
| Licence non respectée | Une licence non commerciale (déclarée ou inscrite dans le fichier) interdit les offres payantes | `review/policy.ts` |
| IA exécutée par la plateforme qui ne fonctionne pas | Essai réel du connecteur au nom du créateur avant publication | `review/product-review.ts` |
| Décision automatique erronée | Tout est journalisé (`review.*` dans le journal d'audit) ; un administrateur peut relancer la vérification, refuser, retirer une version publiée, ou désactiver la publication automatique (`review.auto`) | `packages/review.ts`, `/admin/packages` |

La relecture par Claude ne reçoit que des textes publics de la fiche et un court extrait de réponse du modèle, jamais de donnée d'utilisateur ni de secret.

## Points de conformité à traiter avant l'ouverture commerciale

Ces points relèvent de décisions juridiques : à valider avec un professionnel (avocat, expert-comptable).

- **RGPD** : registre des traitements, politique de confidentialité, base légale, export et suppression des données (phase 10), DPA avec chaque sous-traitant (hébergeur, SMTP, fournisseurs IA). Les données personnelles ne vont jamais on-chain.
- **Marketplace et paiements** : la plateforme ne détient jamais les fonds des créateurs (paiement direct de l'acheteur vers le créateur, commission vers la trésorerie, dans une même transaction). Ce modèle non custodial limite l'exposition réglementaire sans la supprimer : à valider juridiquement.
- **Crypto-actifs** : selon le modèle retenu, le règlement européen MiCA et le statut de PSCA peuvent s'appliquer. Les paiements en crypto ne dispensent d'aucune obligation (TVA, facturation, KYC/LCB-FT des vendeurs).
- **Fiscalité** : TVA sur services numériques (lieu du client, guichet OSS), obligation DAC7 de déclaration des revenus des vendeurs par les plateformes.
- **Propriété intellectuelle et contenus** : CGU vendeurs (garantie de détenir les droits sur les modèles), procédure de signalement et de retrait, règlement européen sur les services numériques (DSA), obligations de l'AI Act selon les types d'IA publiées.
