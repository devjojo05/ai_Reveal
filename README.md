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

Copiez `.env.example` en `.env`, puis générez la clé de chiffrement et collez-la dans `ENCRYPTION_KEY` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Ensuite, dans **trois terminaux** :

```bash
# Terminal 1 : base de données (laisser ouvert ; Ctrl+C pour l'arrêter)
npm run db:start

# Terminal 2 : schéma des bases, données de démarrage, puis application
npm run db:setup
npm run db:seed        # catégories + boutique de démonstration (facultatif)
npm run dev

# Terminal 3 : tâches de fond (contrôles des paquets, rappels, rattrapage Solana…)
npm run worker
```

Puis l'application de bureau :

```bash
npm run keys:signing -- --write   # une fois : clés de signature des paquets et licences (ajoutées à .env)
npm --prefix desktop install      # une fois : Electron, moteur llama.cpp
npm run desktop:start             # lance l'app (serveur http://localhost:3000 par défaut)
```

Ouvrez http://localhost:3000 et **connectez votre wallet** (Phantom ou Solflare, réglé sur Devnet). La première signature crée votre compte : pas de mot de passe ni de compte e-mail. Donnez-vous ensuite les droits de super administrateur :

```bash
npm run admin:promote -- <adresse publique de votre wallet>
```

- **E-mail** : facultatif, il sert uniquement aux reçus et aux rappels (Tableau de bord → Sécurité). Sans SMTP, les e-mails ne sont pas envoyés : ils apparaissent sur http://localhost:3000/dev/mailbox, page inaccessible en production.
- **IA de démonstration** : `npx tsx scripts/demo-local.ts create <modèle.gguf> <dossier>` crée un créateur de démonstration et un projet ; publiez-le avec la CLI, puis validez-le avec `… approve <dossier>`. L'offre est gratuite et marquée « démonstration ».
- **Paiements** : renseignez `PLATFORM_TREASURY_ADDRESS` (adresse publique de la trésorerie) pour activer les paiements Solana Devnet. Voir [docs/GUIDE.md](docs/GUIDE.md).

## Publier une IA

Depuis l'app de bureau (onglet Publier : choisir un ou plusieurs `.gguf`, régler le comportement, essayer, remplir la fiche), ou en ligne de commande avec la CLI `aimarket`. La CLI tient en un seul fichier (Node.js 20+, aucune dépendance), téléchargeable sur `/cli/aimarket.mjs` :

```bash
node aimarket.mjs login            # ouvre le navigateur : on approuve avec son wallet
node aimarket.mjs init --local     # IA exécutée sur le PC des acheteurs
node aimarket.mjs deploy --submit  # chiffrement local, envoi avec reprise, contrôles, validation
```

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
| `cargo test --manifest-path programs/aimarket/Cargo.toml` | Tests du programme Solana (Anchor) |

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
