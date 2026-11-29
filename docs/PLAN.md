# État d'avancement

Légende : ✅ fait et testé · 🔌 fait, à valider avec les vrais identifiants du service · ⏳ non fait (limite connue)

Tests automatisés : **99 unitaires et d'intégration (vraie base PostgreSQL), 20 de bout en bout (serveur HTTP de production, connexion par vraies signatures ed25519)**. Les 32 pages authentifiées ont aussi été contrôlées avec une vraie session, et les pages principales vérifiées sur captures d'écran.

## Phase 1 : Fondations ✅
Next.js 16, TypeScript strict, Tailwind 4, PostgreSQL et Prisma. Design system clair (traits noirs fins, accents de couleur validés) avec mode sombre en option, FR/EN, **connexion par wallet Solana** (signature d'un message, sans mot de passe ni compte e-mail), e-mail facultatif vérifié par lien, sessions révocables, rôles et permissions, CSRF, limitation de débit, verrouillage, en-têtes de sécurité (dont CSP), journal d'audit.

## Phase 2 : Marketplace ✅
- Recherche plein texte PostgreSQL, catégories, filtres par type, modèle commercial et prix.
- Tris : popularité, ventes, nouveautés, tendances, note bayésienne, prix.
- Recommandations, favoris, historique.
- Avis réservés aux clients (donc tous vérifiés), signalements.
- Fiche produit complète : médias, offres, démonstration interactive, documentation, extrait d'API.

## Phase 3 : Creator Studio ✅
- Compte vendeur (e-mail vérifié obligatoire) et produits.
- Connecteurs : compatible OpenAI, Anthropic, serveur du créateur signé HMAC, fournisseur partenaire. Clés chiffrées.
- Versions avec retour arrière, offres, médias (URL), test par le créateur.
- Validation par l'administration (désactivable), dépublication, statistiques.

## Phase 4 : Boutiques ✅
- `/@handle` : logo, bannière, couleur, présentation.
- Promotions automatiques et codes de réduction (pourcentage ou montant, dates, nombre d'utilisations).
- Gestion des clients et programme d'affiliation propre au créateur.
- 🔌 Domaine personnalisé : vérification DNS TXT et routage par le proxy (à valider avec un vrai domaine).

## Phase 5 : Facturation ✅ / 🔌
- ✅ Les quatre modèles commerciaux : abonnement mensuel ou annuel avec essai gratuit, paiement unique (licence permanente ou à durée), crédits à l'usage, freemium.
- ✅ Quotas mensuels et crédits consommés de façon atomique ; une unité est rendue si l'IA échoue.
- ✅ Registre en partie double, avec clés d'idempotence et comptes créés atomiquement.
- ✅ Factures numérotées sans trou, remboursements avec contre-passation, litiges.
- ✅ **Paiements uniquement en crypto** (SOL, USDC sur Solana) : Stripe et le paiement par carte ont été retirés le 2026-11-28 à la demande du propriétaire. Les abonnements sont prépayés et renouvelés par l'abonné (une blockchain ne peut pas débiter un wallet sans signature). Les remboursements exigent la signature de la transaction de retour.

## Phase 6 : Infrastructure IA ✅
- Couche d'exécution par connecteurs, routage, quotas, limitation par utilisateur et par clé.
- Journalisation de l'usage sans stocker le contenu des échanges.
- Coût réel par appel pour les fournisseurs partenaires (tarif par jeton), imputé chaque jour au créateur.
- Protection SSRF, délais maximaux, démonstrations plafonnées par jour.

## Phase 7 : Solana ✅ / 🔌
- ✅ Paiements SOL et USDC non custodial : la part du créateur va directement sur son wallet.
- ✅ Vérification on-chain : transaction finalisée, montants, destinataires, clé de référence, signature non réutilisable.
- ✅ Rattrapage des paiements par le worker.
- ✅ Liaison de wallet par signature ed25519, affichage des soldes réels.
- 🔌 Parcours wallet complet (Phantom, Solflare) : la logique de vérification est testée sur des transactions types, mais un vrai paiement Devnet reste à faire, avec `PLATFORM_TREASURY_ADDRESS` renseigné.
- ⏳ Programme Anchor `programs/aimarket` (paiement réparti, registre de licences) : écrit et tests unitaires inclus, mais **non compilé ni déployé** sur cette machine, faute des outils C++ de Visual Studio ou de WSL. L'application n'en dépend pas : elle utilise des virements directs vérifiés, à l'effet équivalent. Voir `programs/README.md`.

## Phase 8 : Tableaux de bord ✅
- Utilisateur : accès, achats, abonnements (résilier, reprendre, renouveler), factures, utilisation, crédits, wallet, favoris, sécurité.
- Créateur : chiffre d'affaires, net, commissions, frais, ventes, nouveaux clients, conversion, MRR/ARR, abonnés, exécutions, coûts d'infrastructure, graphique quotidien, performance par produit, retraits.

## Phase 9 : Administration et affiliation ✅
- Indicateurs globaux et contrôle d'équilibre du registre.
- Réglages : commission, affiliation, quotas de démonstration, validation, retraits, remboursements.
- Utilisateurs : suspension, rôles. Produits : validation, refus, suspension, mise en avant.
- Transactions, remboursements, retraits, signalements, litiges, catégories, fournisseurs IA (coût par jeton, état de la clé), commissions d'affiliation, journal d'audit.
- Affiliation : liens `/r/CODE`, attribution à l'inscription uniquement, commissions bloquées pendant la fenêtre de remboursement et annulées en cas de remboursement.

## Phase 10 : Production ✅ / 🔌
- ✅ Appareils connectés et révocables. La double authentification et les mots de passe ont été retirés : la signature du wallet est le facteur d'authentification.
- ✅ Export RGPD, suppression du compte avec anonymisation, pages CGU et confidentialité (modèles).
- ✅ CSP et HSTS, worker avec verrou PostgreSQL, guide de déploiement.
- 🔌 SMTP : à valider avec un vrai fournisseur.

## Phase 11 : CLI développeurs et socle technique ✅
- ✅ CLI `aimarket` (un fichier, Node.js 20+) : `login`, `init`, `validate`, `deploy [--submit]`, `status`, `test`, `logs`, `stats`, `products`, `run`, `submit`, `unpublish`, `open`, `whoami`, `logout`. Testée de bout en bout contre le vrai serveur (`tests/e2e/cli.test.ts`).
- ✅ Manifeste `aimarket.json` validé localement avec les mêmes règles que le serveur : crypto uniquement, quota obligatoire, versions figées, secrets jamais dans le manifeste.
- ✅ Connexion de la CLI par le navigateur (« device flow ») : code court vérifié et approuvé avec la session wallet, clé remise une seule fois.
- ✅ Clés API à périmètre : `run` (utiliser les IA), `studio` (publier) ; jamais l'administration.
- ✅ Téléversement d'images (logos, médias) : format contrôlé par le contenu, SVG refusé, 5 Mo, stockage disque (`UPLOAD_DIR`).
- ✅ Rappels de renouvellement par e-mail, 3 jours avant l'échéance (un par période).
- ✅ Signal de vie du worker, visible dans `/api/v1/health` et l'administration ; purge des demandes de connexion expirées.
- ✅ Identifiant de requête (`x-request-id`) dans chaque réponse et chaque erreur journalisée.
- ✅ Design noir et blanc : les états se distinguent par le trait (plein, pointillé, épais) et une icône, jamais par une couleur.

## Phase 12 : application de bureau et IA locales ✅ / 🔌
- ✅ App de bureau Windows (Electron) : connexion par wallet (navigateur ou QR mobile), catalogue, fiche avec configuration conseillée, obtention et paiement (lien signé ou QR Solana Pay), bibliothèque, téléchargement avec reprise et vérification, exécution locale, publication, appareils, réglages. Testée de bout en bout, aussi en version empaquetée (installateur NSIS de 138 Mo).
- ✅ Moteur llama.cpp intégré (Vulkan, CUDA si présent, processeur), testé avec un vrai modèle (Qwen2.5 0,5B) sur RTX 3060.
- ✅ IA en JavaScript ou WebAssembly en bac à sable Chromium : réseau bloqué, aucun accès au système (vérifié).
- ✅ Paquets chiffrés par blocs (AES-256-GCM), hébergés par la plateforme (envoi avec reprise) ou chez le développeur (adresse https vérifiée).
- ✅ Contrôles automatiques : intégrité complète, format GGUF, antivirus (Microsoft Defender ou ClamAV), API sensibles. Validation dans `/admin/packages`, puis signature ed25519.
- ✅ Clé de contenu remise chiffrée pour chaque appareil (X25519), licence signée valable 30 jours hors ligne, 3 appareils par compte, retrait des paquets révoqués.
- ✅ Renouvellement des abonnements depuis l'app, avec rappel par e-mail.
- ✅ Site réduit à la vitrine, au téléchargement, aux pages de signature et à l'administration.
- 🔌 Installateur non signé (pas de certificat de signature de code). ✅ Mises à jour proposées par l'app depuis la 1.2.0 (annonce signée, installateur vérifié). QR mobile : serveur public en https requis.

## Phase 13 : durcissement de la sécurité ✅
- ✅ Failles corrigées : détournement du wallet de réception par une clé de la CLI ; liaison d'un wallet pirate avec une session volée ; actions sensibles sans confirmation.
- ✅ Confirmation par signature du wallet (15 minutes) pour l'administration, les clés API, les webhooks, l'autorisation d'un terminal, l'e-mail, les wallets, l'export et la suppression du compte.
- ✅ Alertes de sécurité par e-mail. Adresse IP tronquée affichée à l'autorisation d'un terminal. Clés révoquées sur le serveur à la déconnexion.
- ✅ CSP à nonce sans `'unsafe-inline'` pour les scripts ; en-têtes d'isolation ; cookie `__Host-` en production.
- ✅ Requêtes sortantes protégées contre le « DNS rebinding » ; quotas de stockage, contrôle de l'espace disque, limites de fréquence.
- ✅ Rotation de la clé de chiffrement (`npm run keys:rotate`) et identifiants de clé dans les signatures (plusieurs clés de confiance dans l'app).
- ✅ App de bureau : fusibles Electron, débogage refusé dans l'app installée, permissions et navigation bloquées, bac à sable étanche (vérifié sur 4 voies de sortie), horloge reculée détectée, publication limitée aux fichiers choisis.
- 🔌 Dépendances : 3 familles de vulnérabilités sans impact dans notre usage, corrigées seulement par des changements de version majeurs (Prisma 7, @solana/kit), à planifier.

## Phase 14 : vérification automatique et options des développeurs (version 1.1) ✅ / 🔌
- ✅ Vérification automatique à la place de la validation manuelle : modèle chargé par le vrai moteur llama.cpp dans un processus isolé (tenseurs, tokeniseur, génération, schéma JSON, ressources mesurées) ; IA en code exécutée dans Chromium sans réseau (toute tentative de connexion vaut refus) ; règles de contenu ; licence comparée aux offres ; essai réel du connecteur des IA exécutées par la plateforme.
- ✅ Décision : publication automatique (badge orange), refus avec les raisons, ou attente d'un administrateur si un contrôle indispensable n'a pas pu avoir lieu. Vérification manuelle facultative (badge vert). Réglages `review.*` dans `/admin/packages`.
- ✅ Options des développeurs : variantes (plusieurs GGUF, la bonne est conseillée selon le PC et seule elle est téléchargée), valeurs de génération, réglages laissés à l'utilisateur, modes, suggestions, réponses JSON imposées, fiche du modèle, essai local dans l'app avant publication, versions (remplacement d'une version refusée, suppression, retour arrière), installations par version.
- ✅ App de bureau et CLI 1.1.0.
- 🔌 Relecture des fiches par Claude : `ANTHROPIC_API_KEY` à configurer sur le serveur (sinon règles automatiques seules, ou attente si `review.ai_policy` vaut `required`).
- 🔌 En production : faire tourner la vérification des modèles sous un compte sans droits ou dans un conteneur, avec ClamAV et Chromium installés (`CLAMSCAN_PATH`, `CHROME_PATH`).

## Limites connues (non faites)

| Sujet | Situation |
|---|---|
| TVA et fiscalité | Les factures n'appliquent **aucune TVA**. Obligatoire avant toute vente réelle, même payée en crypto (TVA sur services numériques, guichet OSS) : à faire avec un expert-comptable. |
| Téléversement de fichiers | Images stockées sur le disque du serveur (`UPLOAD_DIR`). Avec plusieurs serveurs : volume partagé, ou stockage objet (S3, R2) à brancher. Le formulaire web des médias accepte des adresses https ; le téléversement direct passe par la CLI. |
| Offres premium de la plateforme | Abonnements premium créateurs, boutiques premium, emplacements publicitaires : non faits. Seule la mise en avant (30 j) par l'administration existe. |
| Comptes entreprise | Le rôle existe, mais pas de gestion d'équipe : le nombre d'utilisateurs autorisés d'une offre est affiché, pas appliqué. |
| Conversion de devises | Prix en USDC ou SOL, sans conversion en euros affichée. |
| Sorties non textuelles | Les IA image, audio ou vidéo passent par le connecteur « mon serveur ». La démonstration affiche le JSON renvoyé, sans lecteur d'image ni d'audio. |
| E-mails transactionnels | Vérification de l'adresse et rappels de renouvellement. Pas encore de reçu par e-mail (les factures sont dans le tableau de bord). |
| Traductions | Quelques libellés de l'administration ne sont qu'en français. |
| Redis | Non utilisé : la limitation de débit et la file de tâches reposent sur PostgreSQL, ce qui suffit à cette échelle. |
| Renouvellement automatique | Impossible en crypto sans signature : l'abonné renouvelle lui-même (bouton « Renouveler »), après un rappel par e-mail 3 jours avant l'échéance s'il a une adresse vérifiée. |
| Distribution de la CLI | Téléchargée depuis le serveur (`/cli/aimarket.mjs`). Pas encore publiée sur npm ni signée. |
| App de bureau | Windows uniquement, installateur non signé (mises à jour signées proposées par l'app depuis la 1.2.0). Protection des modèles dissuasive : déchiffrés pendant l'exécution. Pas de moteur natif image (stable-diffusion.cpp) ni parole (whisper.cpp) : ces IA passent par le bac à sable `web`. |
| Fonctions encore web | Factures, statistiques et promotions du Studio, retraits, clés API et webhooks : pages web conservées (non liées publiquement) en attendant l'app. |
