# ai_Reveal

Marketplace d'intelligences artificielles **qui s'exécutent sur le PC de l'utilisateur**. L'application de bureau pour Windows permet de choisir une IA, de l'obtenir, puis de la télécharger, de la vérifier et de l'exécuter en local, hors ligne si besoin. Les développeurs publient leurs modèles depuis l'app ou en ligne de commande : le modèle est chiffré chez eux, puis **vérifié automatiquement** par la plateforme (chargé et testé pour de vrai, code exécuté sans réseau, contenu et licence relus), signé et publié avec un badge orange. L'équipe peut ensuite le vérifier à la main (badge vert).

Les paiements se font **uniquement en crypto** : SOL et USDC sur Solana. La part du créateur arrive directement sur son wallet à chaque vente. La plateforme se rémunère par une commission configurable.

Le site se limite à la vitrine, au téléchargement, aux pages de signature du wallet et à l'administration. Le serveur (Next.js, PostgreSQL) gère :

- le catalogue ;
- les comptes (connexion par wallet) ;
- la vérification des paiements ;
- les paquets chiffrés et les licences.

> Le nom est provisoire. Pour le changer, modifiez `NEXT_PUBLIC_APP_NAME` dans `.env`.

**Rien n'est simulé.** Les démonstrations interrogent réellement l'IA du créateur. L'accès n'est ouvert qu'après un paiement vérifié sur la blockchain Solana, et les statistiques viennent du registre comptable. Un service externe non configuré est affiché « Configuration requise ». Voir [docs/PLAN.md](docs/PLAN.md) pour l'état exact de chaque fonctionnalité.

## Démarrage rapide (Windows, macOS, Linux)

Prérequis : **Node.js 22+**. Pas besoin d'installer PostgreSQL ni Docker : une base PostgreSQL embarquée est fournie pour le développement.

```bash
npm install
```

Créez un fichier `.env` à la racine avec les variables de la section [Variables d'environnement](#variables-denvironnement). Pour `ENCRYPTION_KEY`, générez une clé avec :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Ensuite, ouvrez **trois terminaux**.

Terminal 1, la base de données (laissez-le ouvert ; Ctrl+C pour l'arrêter) :

```bash
npm run db:start
```

Terminal 2, le schéma des bases, les catégories, puis l'application :

```bash
npm run db:setup
npm run db:seed
npm run dev
```

Terminal 3, les tâches de fond (contrôles des paquets, rappels, rattrapage Solana) :

```bash
npm run worker
```

Puis l'application de bureau :

| Commande | Rôle |
|---|---|
| `npm run keys:signing -- --write` | Une seule fois : clés de signature des paquets et des licences, ajoutées à `.env` |
| `npm --prefix desktop install` | Une seule fois : Electron et le moteur llama.cpp |
| `npm run desktop:start` | Lance l'app (serveur `http://localhost:3000` par défaut) |

Ouvrez http://localhost:3000 et **connectez votre wallet** (Phantom ou Solflare, réglé sur Devnet). La première signature crée votre compte : pas de mot de passe ni de compte e-mail. Donnez-vous ensuite les droits de super administrateur :

```bash
npm run admin:promote -- <adresse publique de votre wallet>
```

- **E-mail** : facultatif, il sert uniquement aux reçus et aux rappels (Tableau de bord → Sécurité). Sans SMTP, les e-mails ne sont pas envoyés : ils apparaissent sur http://localhost:3000/dev/mailbox, page inaccessible en production.
- **Paiements** : renseignez `PLATFORM_TREASURY_ADDRESS` (adresse publique de la trésorerie) pour activer les paiements Solana Devnet. Voir [docs/GUIDE.md](docs/GUIDE.md).

## Variables d'environnement

Elles vont dans le fichier `.env` à la racine du projet (il n'est jamais envoyé sur GitHub), ou dans les réglages de l'hébergeur en production.

**Indispensables**

| Variable | Rôle | En développement |
|---|---|---|
| `NEXT_PUBLIC_APP_NAME` | Nom affiché de la plateforme | `ai_Reveal` |
| `APP_URL` | Adresse publique du site, utilisée dans les liens des e-mails | `http://localhost:3000` |
| `DATABASE_URL` | Base PostgreSQL ; `npm run db:start` en lance une sur le port 5433 | `postgresql://aimarket:aimarket@localhost:5433/aimarket` |
| `TEST_DATABASE_URL` | Base des tests d'intégration, vidée à chaque test | `postgresql://aimarket:aimarket@localhost:5433/aimarket_test` |
| `ENCRYPTION_KEY` | Chiffre les secrets stockés en base : 32 octets en base64 | à générer, voir plus haut |

**Paiements Solana**

| Variable | Rôle |
|---|---|
| `NEXT_PUBLIC_SOLANA_CLUSTER` | `devnet` pendant le développement ; `mainnet-beta` seulement après la checklist de [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md) |
| `SOLANA_RPC_URL` | RPC Solana ; vide, le RPC public est utilisé (il suffit sur Devnet) |
| `PLATFORM_TREASURY_ADDRESS` | Adresse **publique** qui reçoit la commission de la plateforme, jamais une clé privée |
| `USDC_MINT` | Vide : l'USDC officiel du réseau choisi |

**IA locales et vérification automatique**

| Variable | Rôle |
|---|---|
| `PACKAGE_SIGNING_KEY`, `PACKAGE_SIGNING_PUBLIC_KEY` | Signature des paquets et des licences, créées par `npm run keys:signing -- --write`. Sans elles : « Configuration requise » |
| `PACKAGE_DIR` | Dossier des modèles gardés sur le serveur (par défaut `.data/packages`) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Stockage des modèles chez Storj ou tout stockage compatible S3 ; vides, le disque du serveur est utilisé. `npm run storage:s3` y copie les fichiers restés sur le disque |
| `CLAMSCAN_PATH` | Antivirus ClamAV ; Microsoft Defender est détecté tout seul sous Windows |
| `CHROME_PATH` | Chromium qui exécute les IA en code sans réseau ; détecté tout seul sous Windows |
| `REVIEW_GPU` | `auto` (carte graphique si présente) ou `off` (processeur seul) |
| `REVIEW_TMP_DIR` | Dossier temporaire des contrôles ; par défaut, celui du système |
| `MIN_FREE_DISK_GB` | Espace disque toujours laissé libre ; au-delà, les envois sont refusés (5 par défaut) |
| `ANTHROPIC_API_KEY` | Facultatif : relecture des fiches par Claude (réglage `review.ai_policy` dans `/admin/packages`) |

**Facultatives**

| Variable | Rôle |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | E-mails de reçus et de rappels ; sans SMTP, ils s'affichent sur `/dev/mailbox` en développement |
| `ALLOW_PRIVATE_URLS` | Connecteurs vers des adresses privées (Ollama local) : oui en développement, non en production |
| `ENCRYPTION_KEY_PREVIOUS` | Anciennes clés séparées par des virgules, le temps de lancer `npm run keys:rotate` |
| `BACKUP_DIR`, `BACKUPS_ENABLED` | Sauvegardes chiffrées de la base (`npm run db:backup` ; le worker en fait une par jour) |
| Clés des fournisseurs IA | Le nom de chaque variable se choisit dans Administration → Catégories et fournisseurs (par exemple `OPENAI_API_KEY`) |

## Publier une IA

Depuis l'app de bureau (onglet Publier : choisir un ou plusieurs `.gguf`, régler le comportement, essayer, remplir la fiche), ou en ligne de commande avec la CLI `aimarket`. La CLI tient en un seul fichier (Node.js 20+, aucune dépendance), téléchargeable sur `/cli/aimarket.mjs` :

| Commande | Rôle |
|---|---|
| `node aimarket.mjs login` | Ouvre le navigateur : on approuve avec son wallet |
| `node aimarket.mjs init --local` | Prépare une IA exécutée sur le PC des acheteurs |
| `node aimarket.mjs deploy --submit` | Chiffrement local, envoi avec reprise, contrôles, validation |

Guides : [docs/BUREAU.md](docs/BUREAU.md) (app de bureau, sécurité des modèles) et [docs/CLI.md](docs/CLI.md).

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement (reconstruit aussi la CLI) |
| `npm run cli:build` | Construire la CLI : `cli/dist/aimarket.mjs`, servie sur `/cli/aimarket.mjs` |
| `npm run desktop:start` | Construire et lancer l'app de bureau |
| `npm run desktop:dist` | Installateur Windows (`desktop/release`, publié sur `/download`) |
| `npm run keys:signing -- --write` | Clés de signature des paquets et licences (ajoutées à `.env`) |
| `npm run build` / `npm start` | Build et serveur de production |
| `npm run worker` | Tâches périodiques (ajoutez `-- --once` pour un seul passage) |
| `npm run db:start` | PostgreSQL embarqué (port 5433, données dans `.data/`) |
| `npm run db:setup` | Appliquer les migrations aux bases de développement et de tests |
| `npm run db:backup` | Sauvegarde chiffrée de la base dans `.data/backups` (le worker en fait une par jour et garde les 14 dernières) |
| `npm run db:restore -- <fichier> --yes` | Restaure une sauvegarde (remplace toutes les données) |
| `npm run keys:rotate` | Rechiffre les secrets après un changement d'`ENCRYPTION_KEY` |
| `npm run db:seed` | Catégories et boutique de démonstration (`-- --remove` pour la retirer) |
| `npm test` | Tests unitaires |
| `npm run test:integration` | Tests d'intégration (base de test réelle, vidée à chaque test) |
| `npm run test:e2e` | Parcours de bout en bout (serveur lancé avec `ALLOW_PRIVATE_URLS=true npm start`) |
| `npm run typecheck` | Vérification TypeScript |
| `npm run admin:promote -- <wallet> [ADMIN\|SUPER_ADMIN]` | Attribuer un rôle d'administration |

## Ce que contient l'application

| Espace | Adresse | Contenu |
|---|---|---|
| App de bureau | `desktop/` | Catalogue, fiche, obtention et paiement, bibliothèque, téléchargement vérifié, exécution locale (llama.cpp, bac à sable), publication, appareils |
| Vitrine | `/` | Présentation de l'app |
| Téléchargement | `/download` | Installateur Windows (version, taille, SHA-256), CLI |
| Connexion d'un appareil | `/cli/authorize` | Autoriser l'app ou la CLI avec son wallet (code à vérifier) |
| Paiement | `/pay/<commande>` | Page de signature ouverte par l'app (Phantom, Solflare), ou QR Solana Pay depuis l'app |
| Administration | `/admin` | Indicateurs, **vérification des IA** (`/admin/packages` : réglages, versions en attente, décisions automatiques, vérification manuelle), utilisateurs, modération, transactions, retraits, litiges, journal |
| Compte web | `/dashboard`, `/studio`, `/developers` | Fonctions pas encore reprises dans l'app : factures, statistiques et promotions du Studio, retraits, clés API, webhooks. Non liées depuis la vitrine. |

Les anciennes pages publiques (`/marketplace`, `/p/…`, `/@…`, `/checkout/…`) redirigent vers `/download`.

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md) : pas à pas, de la publication d'une IA aux paiements Solana
- [docs/BUREAU.md](docs/BUREAU.md) : l'app de bureau, les IA locales et leur protection
- [docs/CLI.md](docs/CLI.md) : publier ses IA depuis son ordinateur avec la CLI `aimarket`
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : architecture technique et conventions
- [docs/PLAN.md](docs/PLAN.md) : état d'avancement détaillé et limites connues
- [docs/SERVICES_EXTERNES.md](docs/SERVICES_EXTERNES.md) : comptes et clés à créer
- [docs/SECURITE.md](docs/SECURITE.md) : mesures de sécurité et points de conformité (RGPD, paiements, crypto-actifs)
- [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md) : mise en production, et passage de Solana Devnet à Mainnet
