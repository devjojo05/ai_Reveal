# Services externes et clés à prévoir

Aucune clé n'est nécessaire pour développer : sans elles, l'application fonctionne (comptes, catalogue, Studio, offres gratuites, démonstrations avec Ollama) et chaque intégration absente est signalée. Les services suivants seront demandés au fil des phases ; tant qu'ils ne sont pas configurés, l'interface affiche « Configuration requise » et aucune opération n'est simulée.

| Service | Phase | Variables | Où l'obtenir | Indispensable ? |
|---|---|---|---|---|
| **SMTP** (Brevo, Postmark, Resend, Amazon SES…) | 1 | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Compte chez le fournisseur ; domaine d'envoi vérifié (SPF, DKIM) | Non (e-mail facultatif : reçus et rappels) |
| **PostgreSQL managé** (Neon, Supabase, RDS…) | 10 | `DATABASE_URL` | | Oui en production |
| **Stockage objet** (S3, Cloudflare R2) | à venir | — | | Pas encore utilisé : les médias sont des URL https |
| **Redis** | — | — | | Non requis : file de tâches et limitation de débit dans PostgreSQL |
| **RPC Solana** (Helius, QuickNode, Triton) | 7 | `SOLANA_RPC_URL`, `NEXT_PUBLIC_SOLANA_CLUSTER` | Le RPC public Devnet suffit pour commencer | Oui pour Solana |
| **Wallet de trésorerie** de la plateforme | 7 | `PLATFORM_TREASURY_ADDRESS` (adresse publique uniquement) | Wallet matériel ou multisig (Squads) recommandé | Oui pour Solana |
| **Fournisseurs IA partenaires** (OpenAI, Anthropic, Together…) | 6 | Nom libre déclaré dans Administration → fournisseurs (ex. `OPENAI_API_KEY`) | Consoles des fournisseurs | Seulement pour l'offre « hébergée par la plateforme » |

Les clés des créateurs (leurs propres fournisseurs IA) ne sont **pas** des variables d'environnement : elles sont saisies dans le Creator Studio, chiffrées (AES-256-GCM avec `ENCRYPTION_KEY`) et ne quittent jamais le serveur.

**Jamais** de clé privée de wallet ni de seed phrase dans `.env` ou dans la base.
