# Architecture

## Vue d'ensemble

Un monolithe modulaire Next.js (App Router), plus simple à exploiter qu'un ensemble de micro-services au démarrage, et découpé pour pouvoir extraire des services plus tard (exécution IA, indexeur Solana, worker de facturation).

```
Navigateur ── pages React (rendu serveur) ──┐
          └── fetch JSON ─► /api/v1/* (REST)├─► src/server/* (logique métier) ─► PostgreSQL (Prisma)
Clients API (Bearer aim_…) ─────────────────┘            │
Wallet Solana ─► transaction signée dans le wallet ─► RPC Solana ◄── vérification (finalized)
Connecteurs IA ◄── src/server/ai (OpenAI-compatible, Anthropic SDK, serveur créateur HMAC, partenaires)
Worker (scripts/worker.ts) ─► expirations, rattrapage Solana, webhooks sortants, coûts d'infra, affiliation
```

## Modules métier (`src/server`)

| Module | Rôle | Fichiers clés |
|---|---|---|
| `auth` | Comptes, sessions, OAuth, 2FA | `service.ts`, `sessions.ts`, `oauth.ts`, `../account/` |
| `catalog` | Recherche, fiches, avis, favoris, recommandations | `catalog.ts` |
| `studio` | Compte créateur, produits, connecteurs, versions, offres, promotions, domaine, retraits, statistiques | `studio.ts`, `analytics.ts` |
| `billing` | Commandes, encaissement idempotent, droits d'accès, abonnements, factures, remboursements, **registre** | `orders.ts`, `entitlements.ts`, `ledger.ts`, `refunds.ts` |
| `payments` | Solana uniquement : préparation du paiement, vérification on-chain, wallets | `solana.ts` |
| `ai` | Exécution, pilotes de connecteurs, protection SSRF, coûts | `run.ts`, `connectors.ts`, `url-guard.ts`, `infra-billing.ts` |
| `developers` | Clés API, webhooks sortants signés | `api-keys.ts`, `events.ts` |
| `affiliate` | Codes, attribution, commissions | `affiliate.ts` |
| `admin` | Modération, utilisateurs, retraits, litiges, fournisseurs, statistiques | `admin.ts` |

## Flux d'argent (registre en partie double)

Une vente de montant brut B, avec commission c, frais F et affiliation A :

```
DÉBIT  clearing:<prestataire>         B − F
DÉBIT  expense:payment_fees            F
CRÉDIT creator:<id>:payable            B − c·B − F − affiliation créateur
CRÉDIT platform:commission             c·B − A
CRÉDIT affiliate:<id>:payable          A (+ affiliation créateur)
CRÉDIT platform:fee_recovery           F
```

- **Solana** : une seconde écriture solde immédiatement la dette envers le créateur, payé directement on-chain.
- **Remboursement** : contre-passation exacte (`reverse`).
- **Retrait** : DÉBIT `creator:payable` / CRÉDIT `cash:payouts`.
- **Contrôle** : chaque écriture est vérifiée équilibrée, et `trialBalance()` contrôle l'ensemble du registre (badge dans l'administration).

| Couche | Dossier | Règle |
|---|---|---|
| Pages et composants | `src/app`, `src/components` | Aucune logique métier ; lisent via `src/server`, écrivent via l'API |
| API REST | `src/app/api/v1/**/route.ts` | Fines : validation, contrôle d'accès, appel du service, réponse JSON |
| Services métier | `src/server/**` | Indépendants de Next.js quand c'est possible, donc testables directement |
| Logique pure | `src/lib/**` | Sans E/S : argent, rôles, validation ; partagée client/serveur |
| Données | `prisma/schema.prisma` | Une migration par phase |

## Stack

| Besoin | Choix | Pourquoi |
|---|---|---|
| Web | Next.js 16, React 19, TypeScript strict | Rendu serveur, API et interface dans un seul projet |
| Style | Tailwind CSS 4, composants au format shadcn/ui (`components.json`) | Design system cohérent ; `npx shadcn add` reste utilisable |
| Base | PostgreSQL + Prisma 6 | Transactions ACID indispensables au registre financier |
| Base locale | `embedded-postgres` | Aucun Docker ni installation pour développer |
| Tests | Vitest (unitaires, intégration sur vraie base, e2e HTTP) | |
| Auth | Implémentation maison (sessions en base) | Contrôle total ; pas de dépendance à un service tiers |
| Blockchain (phase 7) | `@solana/web3.js`, Wallet Adapter, Anchor | |
| Cache, files (phases 5-6) | Redis + BullMQ | Interfaces prévues : la limitation de débit est déjà derrière une fonction remplaçable |

## Conventions transverses

- **Argent** : entiers en unités mineures (`bigint`), jamais de `float`. Taux en points de base (1000 bps = 10 %). Voir `src/lib/money.ts` : la répartition vérifie l'invariant `brut = frais + plateforme + affiliation + créateur`.
- **Secrets** : jamais côté client. Jetons (session, e-mail, reset) stockés hachés (SHA-256). Secrets réutilisables (clés API des créateurs) chiffrés en AES-256-GCM (`src/server/crypto/secrets.ts`).
- **Erreurs d'API** : format unique `{ "error": { "code", "details?", "retryAfter?" } }` ; les codes sont traduits côté interface.
- **i18n** : dictionnaires `src/i18n/fr.ts` (référence) et `en.ts`, mêmes clés (vérifié par test). Langue : cookie, sinon `Accept-Language`.
- **Thème** : sombre par défaut, clair en option (cookie `theme`).
- **Audit** : toute opération sensible passe par `audit()` (`AuditLog`).
- **Rôles** : `src/lib/rbac.ts` est l'unique source des permissions. Les pages réservées renvoient 404 aux non-autorisés.
- **États explicites** : un service externe non configuré affiche « Configuration requise » ; aucune fonctionnalité n'est simulée.

## Authentification : connexion par wallet (« Sign-In With Solana »)

- Pas de mot de passe ni de compte tiers : le compte est l'adresse du wallet (`WalletLink`), et l'e-mail est facultatif.
- Le serveur émet un message unique (domaine, adresse, nonce, date, 5 min). Le wallet le signe (`signMessage`, sans transaction), puis le serveur vérifie la signature ed25519 et consomme le nonce de façon atomique : pas de rejeu possible. Le compte est créé à la première connexion. Code : `src/server/auth/service.ts`.
- *Historique* : la phase 1 utilisait un mot de passe scrypt, retiré depuis.
- Session : jeton aléatoire de 256 bits dans un cookie `HttpOnly; SameSite=Lax; Secure` (en production), hash en base, 30 jours, révocable.
- CSRF : toute requête modifiant des données doit porter un en-tête `Origin` de la même origine.
- Anti-bruteforce : limites par IP et par e-mail, verrouillage 15 min après 10 échecs, temps de réponse égalisé pour les e-mails inconnus.
- Mot de passe oublié : réponse identique que le compte existe ou non ; lien à usage unique (1 h) ; toutes les sessions sont fermées après changement.
- Vérification e-mail : lien de 48 h, consommé par POST depuis la page (les scanners de liens ne la déclenchent pas).
