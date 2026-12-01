# Mise en production

1. **Base** : créez une base PostgreSQL managée, avec sauvegardes automatiques activées. Renseignez `DATABASE_URL`.
2. **Variables** : renseignez dans l'hébergeur celles de la section « Variables d'environnement » du [README](../README.md#variables-denvironnement), avec `APP_URL=https://votre-domaine`.
   - Générez une `ENCRYPTION_KEY` dédiée à la production et conservez-la dans un coffre-fort : la perdre rend illisibles les clés API des créateurs.
   - Ne mettez pas `ALLOW_PRIVATE_URLS=true` en production.
3. **SMTP** : facultatif. La connexion se fait par wallet ; sans SMTP, seuls les e-mails de reçus et de rappels ne partent pas.
4. **Migrations** : lancez `npx prisma migrate deploy` à chaque déploiement, avant de démarrer la nouvelle version.
5. **Application** : `npm ci && npm run build && npm start`, ou un hébergeur compatible Next.js (Vercel, Railway, Render, Fly.io, conteneur Docker).
6. **Worker** : lancez `npm run worker` comme second processus permanent, ou `npm run worker -- --once` toutes les minutes en cron. Un verrou PostgreSQL empêche deux workers de travailler en même temps.
7. **Proxy** : HTTPS obligatoire, avec l'en-tête `X-Forwarded-For` posé par le proxy (voir `docs/SECURITE.md`). Pour les domaines personnalisés, le domaine du créateur doit pointer (CNAME) vers votre hébergeur, avec un certificat TLS par domaine (Vercel, Caddy, Cloudflare for SaaS…).
8. **Premier administrateur** : connectez-vous une fois avec votre wallet, puis lancez `npm run admin:promote -- <adresse de votre wallet>` avec la `DATABASE_URL` de production.
9. **Catégories** : `npm run db:seed` les crée (aucune donnée de démonstration).
10. **Surveillance** : sondez `GET /api/v1/health` (200 si la base répond, 503 sinon), suivez les journaux du worker et vérifiez le badge « Registre équilibré » de l'administration.

## Passage de Solana Devnet à Mainnet (migration contrôlée)

1. Terminez tous les parcours sur Devnet : achat SOL, achat USDC, rattrapage par le worker, remboursement manuel avec signature.
2. Créez la trésorerie Mainnet sur un **wallet matériel ou un multisig** (Squads), puis renseignez son adresse publique.
3. Prenez un RPC fiable (Helius, QuickNode, Triton) : `SOLANA_RPC_URL`.
4. Passez `NEXT_PUBLIC_SOLANA_CLUSTER="mainnet-beta"`. Le mint USDC officiel est sélectionné automatiquement.
5. Demandez aux créateurs de vérifier leur wallet de réception (il doit être sur Mainnet), puis ouvrez d'abord à un petit groupe de créateurs.
6. Validez la conformité juridique avant d'ouvrir à tous : MiCA, LCB-FT, fiscalité (voir `docs/SECURITE.md`).
