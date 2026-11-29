# Guide pas à pas

## 1. Publier votre première IA

1. **Connectez votre wallet** sur `/login` (Phantom ou Solflare, réglé sur Devnet) et signez le message de connexion : aucune transaction, aucun frais. Votre compte est créé à la première signature.
2. **Ouvrez votre boutique** : `/studio` → choisissez un identifiant. Votre boutique sera à l'adresse `/@identifiant`.
3. **Branchez votre IA** dans `/studio/connectors` :
   - *API compatible OpenAI* : OpenAI, Mistral, Groq, Together, ou un modèle local avec Ollama (`http://localhost:11434/v1`, modèle `llama3.2`), vLLM, LM Studio…
   - *Anthropic* : votre clé API Claude. Modèle par défaut : `claude-opus-5-5`.
   - *Mon serveur* : votre propre serveur ou GPU. Il reçoit `POST { input, config }`, signé par l'en-tête `AIM-Signature`, et répond `{ output, usage? }`.
   - *Fournisseur partenaire* : un fournisseur fourni par la plateforme (configuré par l'administrateur).

   Votre clé est chiffrée côté serveur et n'est plus jamais affichée.
4. **Créez le produit** dans `/studio/products`. Dans l'éditeur :
   - *Moteur IA* : créez la version 1.0, choisissez le connecteur et écrivez les instructions système.
   - *Tarifs* : ajoutez une ou plusieurs offres (gratuite, abonnement, paiement unique, crédits). Chaque offre a un quota de requêtes : l'usage illimité est refusé pour maîtriser les coûts. Les prix sont uniquement en **USDC ou en SOL** : tout se paie sur Solana.
   - *Tester* : essayez votre IA. Ces essais ne sont pas facturés.
   - *Publication* : soumettez le produit. Si la validation est activée, un administrateur l'approuve dans `/admin/products`.
5. **Personnalisez la boutique** dans `/studio/store` : logo, bannière, couleur, présentation. Votre **wallet de réception** est, par défaut, celui avec lequel vous vous êtes connecté ; vous pouvez le changer (adresse publique uniquement).

## 2. Activer les paiements (Solana Devnet)

1. Installez **Phantom** ou **Solflare**, créez un wallet et passez-le sur **Devnet** dans ses réglages.
2. Créez un second wallet qui servira de **trésorerie de la plateforme**. Copiez son adresse publique dans `PLATFORM_TREASURY_ADDRESS`.
3. Obtenez des SOL de test sur https://faucet.solana.com, et des USDC Devnet sur https://faucet.circle.com.
4. Redémarrez l'application. Les offres en SOL ou USDC deviennent payables.

Ce qui se passe au paiement :
- La transaction, signée dans votre wallet, verse directement la part du créateur et la commission de la plateforme.
- Le serveur vérifie la transaction **finalisée** sur la blockchain (montants, destinataires, clé de référence) avant d'ouvrir l'accès.
- Le worker retrouve aussi les paiements dont la page a été fermée.

**Personne ne vous demandera jamais votre phrase secrète (seed phrase).**

## 3. Recevoir vos gains

Votre part de chaque vente arrive **directement sur votre wallet**, dans la même transaction que le paiement du client. La commission de la plateforme part, elle, vers la trésorerie. Il n'y a donc rien à retirer : l'historique des ventes reçues, avec le lien vers chaque transaction, est dans `/studio/payouts`.

## 4. Utiliser une IA via l'API

1. Ouvrez l'accès développeur (automatique pour les créateurs), puis créez une clé dans `/developers`.
2. Appelez l'IA :

```bash
curl -X POST http://localhost:3000/api/v1/products/<slug>/run \
  -H "Authorization: Bearer aim_…" -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Bonjour"}]}'
```

Chaque appel consomme une unité de votre offre (quota ou crédits). Sans offre active, la réponse est `402`.
