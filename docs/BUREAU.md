# L'application de bureau ai_Reveal (Windows)

ai_Reveal s'utilise désormais depuis une application pour Windows. On y choisit une IA, puis elle se télécharge, se vérifie et s'exécute **sur le PC** : les échanges ne passent pas par le serveur, et l'IA fonctionne hors ligne. Le site web se limite à la présentation, au téléchargement, aux pages de signature du wallet et à l'administration.

## Pour l'utilisateur

1. **Installer.** Téléchargez `ai_Reveal-Setup-<version>.exe` sur `/download` et vérifiez l'empreinte SHA-256 affichée. L'installateur n'est pas encore signé par un certificat de signature de code : Windows peut afficher l'avertissement SmartScreen (« Informations complémentaires », puis « Exécuter quand même »).
2. **Se connecter.** L'app affiche un code. On l'approuve avec son wallet, au choix :
   - dans le navigateur (Phantom, Solflare) ;
   - en scannant le QR avec un wallet mobile.

   L'app reçoit une clé révocable. Elle ne demande jamais la phrase de récupération et n'a jamais accès au wallet.
3. **Choisir une IA** dans le Catalogue. Chaque IA porte un badge :
   - **orange**, « Vérifiée automatiquement » : la plateforme a chargé et testé le modèle pour de vrai, exécuté le code sans réseau, relu le contenu et la licence ;
   - **coche bleue**, « Vérifiée par l'équipe » : un administrateur l'a examinée en plus.

   La fiche indique la taille du téléchargement, le modèle, la mémoire nécessaire comparée à celle du PC, les variantes (avec celle **conseillée pour ce PC**), la fiche du modèle (licence, modèle de base, langues, usage prévu, limites) et les modes proposés.
4. **Obtenir ou acheter.** Une offre gratuite est obtenue immédiatement. Une offre payante se règle en SOL ou en USDC :
   - soit dans le navigateur (page `/pay/…`) ;
   - soit par QR Solana Pay depuis un téléphone.

   L'accès s'ouvre quand la transaction est **finalisée** sur Solana (environ 30 secondes), jamais avant.
5. **Installer puis lancer** depuis la Bibliothèque. Seule la variante choisie est téléchargée (on peut en changer). Le téléchargement reprend après une coupure. L'empreinte de chaque fichier est vérifiée, et un fichier modifié est refusé et supprimé.
6. **Converser.** Suggestions de départ, choix du mode (personnalité prévue par le développeur), réglages qu'il autorise (température, longueur…), nouvelle conversation, réponses JSON mises en forme.
7. **Renouveler un abonnement.** En crypto, rien n'est prélevé automatiquement :
   - le bouton « Renouveler » apparaît dans la Bibliothèque 7 jours avant l'échéance ;
   - un e-mail de rappel part 3 jours avant, si une adresse vérifiée est renseignée ;
   - après l'échéance, l'IA reste 60 jours dans la Bibliothèque pour être renouvelée, mais ne se lance plus.

**Ajouter un modèle** (onglet Ajouter, ou glisser-déposer n'importe où dans la fenêtre) : l'app reconnaît ce qu'on lui donne et propose la suite (« Utiliser sur ce PC » ou « Publier »), sans ligne de commande.
- Reconnus : un fichier `.gguf` ; plusieurs `.gguf` ou un dossier qui en contient (tailles du même modèle, la bonne est proposée selon la mémoire du PC) ; une archive `.zip` (vérifiée avant extraction : chemins hors du dossier refusés, 64 Go au plus, extraite dans `imports/` du dossier des modèles) ; un projet `aimarket.json` ; un dossier de code JavaScript / WebAssembly (`index.js`, `main.js` ou le `main` de `package.json`).
- **Projets d'IA (GitHub, Hugging Face)** : un .zip ou un dossier avec du code Python et/ou les poids d'origine (`config.json` + `.safetensors`). L'app lit le code et le README (modèle utilisé via `from_pretrained`, tokenizer, réglages `top_k`, `top_p`, `temperature`, `repetition_penalty`, `max_new_tokens`, format de question du type `Question: … Answer:`, licence, description), télécharge le modèle depuis Hugging Face si besoin (empreinte vérifiée, place disque contrôlée) et le **convertit elle-même** pour llama.cpp (`desktop/src/main/convert.ts`, architectures Llama et Mistral avec `tokenizer.model`). Le code Python n'est jamais exécuté. Le format de question est enregistré dans le modèle (`aireveal.prompt.*`) et appliqué par le moteur. Autres architectures : versions prêtes proposées depuis Hugging Face.
- Expliqués avec une solution : fichiers d'origine `.safetensors` / `.bin` (bouton « Chercher la version GGUF » sur Hugging Face), `.onnx` seul, modèle découpé en morceaux, fichier `mmproj`, faux `.gguf`.
- **Lien Hugging Face** : l'adresse de la page du modèle suffit. L'app liste les fichiers GGUF du dépôt, met en tête celui qui convient au PC et vérifie l'empreinte SHA-256 fournie par Hugging Face. Modèles à accès restreint : message clair.
- « Mes modèles » (Bibliothèque) garde les modèles utilisés en privé ; rien n'est publié ni envoyé.

**Devenir créateur** : page en 5 étapes, sans commande (lien depuis Publier, Ajouter, la Bibliothèque et le Programme), avec les taux réels de la plateforme.

**Confort** : recherche rapide `Ctrl+K` (lancer une IA, aller à une page, chercher au catalogue), onglets `Ctrl+1` à `Ctrl+7` (ordre du menu), IA récemment lancées en tête de la Bibliothèque, notifications de fin d'installation et de publication, copie d'une réponse ou de toute la conversation (Markdown), thème clair ou sombre.

**Mises à jour** : au démarrage puis toutes les 6 heures, l'app lit l'annonce publiée par le serveur (`/download/aimarket-desktop.json`). Si une version plus récente existe, un bandeau la propose : nouveautés, taille, « Mettre à jour » ou « Plus tard » (le bandeau revient à la version suivante ; recherche manuelle dans Réglages). L'annonce est **signée par la clé de la plateforme** (même clé que les paquets) : une annonce non signée ou modifiée n'est jamais installée. L'installateur est téléchargé, sa taille et son empreinte SHA-256 vérifiées, puis il est lancé et l'app se ferme.

**Langue** : français ou anglais (choisie selon Windows, modifiable sur l'écran de connexion et dans Réglages). Les messages techniques de la vérification envoyés par le serveur restent en français.

**Sécurité de ce PC** (Réglages) : ce qui est protégé, en clair (paquets signés, clés protégées par Windows, appareil enregistré, app verrouillée) ; bouton **« Effacer toutes les données de cet appareil »** (PC perdu, prêté ou revendu : clé du compte révoquée, appareil retiré, IA et modèles téléchargés supprimés, app redémarrée ; confirmation en tapant EFFACER). Un modèle ajouté par lien peut être vérifié par son empreinte SHA-256 (celle affichée par Hugging Face) : un fichier différent est refusé ; l'empreinte des modèles téléchargés est affichée. Les suppressions (IA, appareil, modèle) demandent confirmation.

**Programme créateur** (onglet du même nom, et bandeau de lancement dans la Bibliothèque, masquable) : deux volets, sur candidature examinée par l'administration (`/admin/program`).
- **Créateur fondateur** : commission réduite sur ses ventes (5 % au lieu de 10 % par défaut) pendant 12 mois, badge « Créateur fondateur » sur ses IA (app et site), places limitées (100 par défaut, compteur réel ; deux validations simultanées ne dépassent jamais la limite).
- **Ambassadeur** (influenceurs) : part majorée sur les achats des personnes amenées (5 % au lieu de 2 %, prise sur la commission de la plateforme) pendant 12 mois ; code personnalisé (4 à 16 lettres ou chiffres) et lien `/r/CODE` ; statistiques réelles (clics, inscriptions, créateurs amenés, achats, commissions en attente, disponibles, versées) ; textes prêts à publier avec la mention « Publicité » ou « Collaboration commerciale ». Les commissions se libèrent après le délai de remboursement et sont versées par l'administration (page Affiliation, qui affiche le wallet).
- **Code de parrainage** : un nouveau compte peut saisir le code d'un ambassadeur dans les 14 jours après l'inscription, avant son premier achat (sans effet sur ses prix ; son propre code est refusé).
- Règles affichées et acceptées à la candidature : mention publicitaire obligatoire, aucune promesse de gain ni présentation comme un produit crypto, pas de spam ni d'achat avec son propre code. Refus motivé visible dans l'app, nouvelle candidature après 30 jours ; e-mail de décision si l'adresse est vérifiée.
- Tous les taux, durées et places se règlent dans `/admin/program` (`program.*`), ainsi que l'ouverture des candidatures.

**Guide** : l'onglet Guide explique pas à pas comment trouver un modèle (avec ce que votre carte graphique peut faire tourner), l'essayer, le publier, comprendre la vérification automatique et corriger un refus, en ligne de commande comme dans l'app.

**Réglages** : accélération détectée (CUDA, Vulkan ou processeur), mémoire, dossier des modèles, appareils du compte (3 au maximum, retirables) et adresse du serveur.

## Pour le développeur

Deux façons de publier, avec le même moteur de publication :

- **Dans l'app**, onglet Publier :
  1. ajouter un ou plusieurs fichiers `.gguf` (plusieurs fichiers = variantes) ou le dossier d'une IA en code ;
  2. régler le comportement : instructions, modes, suggestions, valeurs de génération, réglages laissés à l'utilisateur, schéma JSON ;
  3. remplir la fiche du modèle (licence…) et les offres ;
  4. **« Essayer »** : le modèle se charge sur votre PC avec exactement ces réglages, dans la même interface que chez les acheteurs ;
  5. « Chiffrer et publier ». La section « Vos IA » liste ensuite les versions, leur badge et leurs installations, et permet de redistribuer une version précédente.
- **Depuis un projet existant** : Publier → « Publier un projet existant » (ou glisser le dossier sur la page) : un dossier avec `aimarket.json` est publié tel quel, avec le même moteur que la CLI.
- **En ligne de commande** : `aimarket init --local`, puis `aimarket deploy --submit`. Voir [CLI.md](CLI.md#ia-locales).

La page Publier ne montre que l'essentiel (modèle, fiche, licence, offres) ; modes, réglages de génération, réponses JSON, fiche détaillée et hébergement sont repliés dans « Options avancées ». Ce qui manque est indiqué avant l'envoi. Sur la page Publier, les fichiers `.gguf` peuvent aussi être glissés (ils deviennent des variantes) ou choisis parmi « Mes modèles ».

Dans les deux cas :

1. le modèle est **chiffré sur le PC du développeur** avec une clé propre à la version ;
2. il est envoyé à la plateforme par morceaux, avec reprise, ou publié par le développeur sur son propre hébergement (Hugging Face, son serveur) ;
3. la plateforme le **vérifie automatiquement** : chaque variante est chargée et testée par le vrai moteur (tenseurs, tokeniseur, génération), le code est exécuté dans un navigateur sans réseau, le contenu et la licence sont relus ;
4. tout réussi : la plateforme **signe** le paquet et le distribue (badge orange) ; sinon il est refusé avec les raisons, ou mis en attente d'un administrateur si un contrôle n'a pas pu avoir lieu ;
5. une nouvelle version validée remplace l'ancienne chez les acheteurs, à la synchronisation suivante.

### Deux moteurs

| Moteur | Pour | Exécution |
|---|---|---|
| `llama.cpp` | Modèles texte GGUF : chat, code, assistants | Moteur intégré (node-llama-cpp). Accélération Vulkan (NVIDIA, AMD, Intel) ou processeur ; CUDA si ses bibliothèques sont présentes. |
| `web` | Toute IA écrite en JavaScript ou WebAssembly : vision, audio, images… (transformers.js, onnxruntime-web, WebGPU) | Bac à sable Chromium invisible : aucun réseau, aucun accès aux fichiers ni au système, aucune permission. Le code ne lit que les fichiers de son paquet (`aimpkg://`). |

Une IA `web` exporte `run(input, ctx)` et, si besoin, `load(ctx)`. `ctx.fileUrl("poids.onnx")` donne l'adresse d'un fichier du paquet, `ctx.progress(valeur, message)` affiche l'avancement. `run` renvoie l'une de ces formes :

- `{ type: "text", text }` ;
- `{ type: "image", dataUrl }` ;
- `{ type: "audio", dataUrl }` ;
- `{ type: "json", data }`.

Le code natif (exécutables, Python, DLL) n'est **pas** accepté : seul le moteur intégré, maintenu par la plateforme, exécute du code natif.

## Sécurité

| Risque | Mesure |
|---|---|
| Fichier remplacé ou corrompu | Le manifeste signé (ed25519) par la plateforme fixe l'empreinte de chaque fichier. L'app vérifie la signature avec la clé publique intégrée lors de sa construction et refuse tout écart. |
| Copie du modèle par un tiers | Les fichiers sont chiffrés sur le disque (AES-256-GCM par blocs authentifiés). La clé de contenu n'est remise qu'à un appareil enregistré, chiffrée pour lui seul (X25519). La clé privée de l'appareil est protégée par Windows (DPAPI). |
| Utilisation sans droit | Licence signée, valable 30 jours au plus hors ligne (ou jusqu'à la fin de l'abonnement), renouvelée en ligne. Un remboursement, un abonnement échu ou un paquet retiré empêche le renouvellement. |
| Code malveillant dans une IA | Vérification automatique : empreintes, format, antivirus (ClamAV ou Microsoft Defender), relevé des API sensibles, exécution réelle dans un navigateur sans réseau où toute tentative de connexion vaut refus. Puis exécution en bac à sable sans réseau chez l'acheteur. |
| Modèle corrompu ou piégé | Chargé par le vrai moteur llama.cpp sur le serveur, dans un processus séparé sans aucun secret : tenseurs validés (valeurs invalides refusées), tokeniseur et génération testés. Un fichier qui fait planter le moteur est refusé. |
| Interface piégée | La fenêtre principale est isolée (sandbox, isolation du contexte, CSP stricte, aucune page externe). Elle n'accède au système que par des canaux validés. |
| Liens et paiements | Les liens de paiement sont signés par commande et ne permettent que de payer cette commande. Le paiement exige toujours la signature du wallet. |
| Exécutable modifié ou détourné | Fusibles Electron : pas de mode Node, pas d'inspecteur, archive vérifiée. L'app installée refuse le débogage à distance. |
| Licence prolongée en reculant l'horloge | Détecté hors ligne : il faut se reconnecter pour renouveler. |
| Fuite depuis une IA en code | Réseau bloqué trois fois (filtre, CSP, proxy inexistant), WebRTC sans UDP direct, 5 minutes au plus par exécution, sorties vérifiées. Testé : `fetch`, WebSocket, WebRTC et image externe sont bloqués. |
| Interface détournée vers vos fichiers | La publication ne lit que les fichiers choisis dans la boîte de dialogue. Le serveur doit être en https, sauf en local. |

**Limite assumée** : un modèle exécuté sur un PC est déchiffré pendant son utilisation, dans le dossier privé de l'app, puis supprimé à la fermeture. Une personne déterminée peut le copier à ce moment-là. La protection est **dissuasive, pas inviolable**, ce qui est indiqué aux développeurs.

## Construire l'app

| Commande | Rôle |
|---|---|
| `npm run keys:signing -- --write` | Une seule fois : clé de signature des paquets (serveur) et clé publique (app) |
| `npm run desktop:start` | Construire et lancer en développement |
| `npm run desktop:dist` | Installateur Windows, dans `desktop/release` et `public/download` |

- `desktop/` est un projet séparé (`npm install` dans ce dossier), avec Electron, node-llama-cpp et electron-builder.
- La clé publique `PACKAGE_SIGNING_PUBLIC_KEY` est intégrée à l'app lors de sa construction. Changer la clé de signature du serveur oblige à redistribuer l'app.
- Serveur par défaut de l'app : `AIMARKET_DESKTOP_SERVER`, sinon `APP_URL`. Il reste modifiable dans les Réglages.
- L'installateur embarque l'accélération Vulkan et le processeur (138 Mo). Les bibliothèques CUDA (environ 500 Mo) ne sont pas incluses.
- Nouvelle version : augmentez `version` dans `desktop/package.json`, écrivez les nouveautés dans `desktop/RELEASE_NOTES.md`, puis `npm run desktop:dist` : l'installateur est copié dans `public/download` avec son annonce signée (`PACKAGE_SIGNING_KEY` requise). Les apps installées la proposent d'elles-mêmes.
- Glisser-déposer : le chemin d'un fichier déposé est obtenu par le pont (`webUtils`) à partir du vrai fichier, jamais d'un texte de la page ; seuls ces fichiers, ceux choisis dans une boîte de dialogue et « Mes modèles » peuvent être lus par la publication.
- Tests automatisés de l'app : `AIMARKET_TEST_PICK` (fichiers « choisis » sans boîte de dialogue, app non installée uniquement), `AIMARKET_USER_DATA` (dossier de données séparé), `AIMARKET_NO_EXTERNAL=1` (aucun navigateur ouvert) et `AIMARKET_ALLOW_DEBUG=1` (débogage à distance de l'app installée, réservé aux tests).

## État et limites

- ✅ Version 1.2 (mises à jour de l'app). Testé sur Windows 11 avec une RTX 3060, accélération Vulkan, en développement **et** sur l'application empaquetée : connexion, catalogue, badges, obtention, téléchargement vérifié, licence, déchiffrement, conversation avec un vrai modèle (Qwen2.5 0,5B) avec suggestions, modes et réglages, bac à sable (réseau bloqué vérifié), publication de deux variantes depuis l'app avec essai local, vérification automatique et choix de variante.
- ⚠️ Une fermeture brutale de l'app pendant la première génération a été observée une fois, puis jamais reproduite en six parcours complets. Les rapports de plantage sont désormais conservés en local (`%APPDATA%/ai_Reveal/Crashpad`) avec le journal `logs/main.log` (jamais envoyés).
- 🔌 Paiement par QR mobile : il faut un serveur joignable en https depuis Internet. En local, le paiement passe par le navigateur.
- 🔌 Aucun vrai paiement Devnet n'a encore été testé de bout en bout (trésorerie `PLATFORM_TREASURY_ADDRESS` et wallets approvisionnés requis).
- Pas encore fait :
  - installateur signé, versions macOS et Linux ;
  - moteurs natifs pour l'image (stable-diffusion.cpp) et la parole (whisper.cpp) : ces IA passent pour l'instant par le moteur `web` ;
  - les fonctions de compte encore web (factures, statistiques et promotions du Studio, retraits, clés API) restent sur le site, sans lien public, en attendant leur équivalent dans l'app.
