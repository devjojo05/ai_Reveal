# Publier ses IA depuis son ordinateur : la CLI `aimarket`

La CLI publie et met à jour une IA à partir d'un dossier de votre ordinateur. Un fichier `aimarket.json` décrit l'IA et ses offres ; `aimarket deploy` synchronise tout.

Deux sortes d'IA :

- **IA locale** : le modèle est téléchargé et exécuté sur le PC de l'acheteur, dans l'app de bureau. Voir [IA locales](#ia-locales) ci-dessous, et [BUREAU.md](BUREAU.md).
- **IA exécutée par la plateforme** : un connecteur vers votre API ou votre fournisseur (sections 4 et suivantes).

La même publication est possible depuis l'app de bureau, onglet Publier, avec le même moteur.

- Un seul fichier, `aimarket.mjs` : il faut **Node.js 20 ou plus récent**, sans aucune dépendance à installer.
- Connexion par le navigateur avec votre wallet. La CLI ne voit jamais votre wallet : elle reçoit une clé API révocable.
- Les secrets (clé OpenAI, Anthropic…) restent dans votre fichier `.env`. Ils ne sont jamais écrits dans `aimarket.json`.

## En 5 minutes : publier un modèle .gguf

Dans le dossier qui contient le fichier `.gguf` (PowerShell sous Windows ; Node.js 20 ou plus) :

```powershell
Invoke-WebRequest https://VOTRE-SERVEUR/cli/aimarket.mjs -OutFile aimarket.mjs
node aimarket.mjs login
node aimarket.mjs init --local mon-modele-Q4_K_M.gguf
node aimarket.mjs validate
node aimarket.mjs publish
```

| Commande | Ce qu'elle fait |
|---|---|
| `login` | Signature avec votre wallet dans le navigateur |
| `init --local mon-modele-Q4_K_M.gguf` | Lit le nom, la licence et le contexte dans le fichier |
| `validate` | Vérifie tout sur votre PC ; rien n'est envoyé |
| `publish` | Chiffre, envoie, vérifie, publie |

- `init --local fichier.gguf` lit l'en-tête du modèle et pré-remplit `aimarket.json` : nom, licence (`general.license`), modèle de base, contexte (au plus 8 192). Sans fichier indiqué, le seul `.gguf` du dossier est utilisé. `--price 4.90` ajoute une offre payante en USDC (ignorée, avec un avertissement, si la licence lue est non commerciale).
- `validate` contrôle aussi, avant tout envoi : que chaque fichier est un vrai GGUF, que le contexte demandé ne dépasse pas celui du modèle, qu'une licence non commerciale n'est pas vendue, et qu'il y a assez de place sur le disque pour le chiffrement.
- `publish` = `deploy --submit`.
- `doctor` vérifie Node.js, le serveur, la connexion, le projet et le modèle, et indique la correction pour chaque point.
- Chaque erreur cite le champ, la cause et un exemple correct ; une faute de frappe propose le bon nom (`« temprature » : vouliez-vous dire « temperature » ?`) ; une erreur de syntaxe JSON donne la ligne, la colonne et la cause probable (virgule en trop, guillemets simples…).
- `aimarket.json` commence par `"$schema"` : VS Code complète et explique chaque champ, et souligne les erreurs avant même la CLI.

## 1. Installer

Téléchargez la CLI depuis le serveur (lien aussi présent dans l'espace développeur, `/developers`) :

Sous macOS ou Linux :

```bash
curl -fsSLo aimarket.mjs https://VOTRE-SERVEUR/cli/aimarket.mjs
```

Étape facultative, pour taper simplement `aimarket` :

```bash
chmod +x aimarket.mjs && sudo mv aimarket.mjs /usr/local/bin/aimarket
```

Sous Windows (PowerShell) :

```powershell
Invoke-WebRequest https://VOTRE-SERVEUR/cli/aimarket.mjs -OutFile aimarket.mjs
```

Sans l'étape facultative, remplacez `aimarket` par `node aimarket.mjs` dans les exemples ci-dessous. En local, le serveur est `http://localhost:3000`. La CLI est reconstruite par `npm run dev`, `npm run build` ou `npm run cli:build`.

## 2. Se connecter

```bash
aimarket login --url https://VOTRE-SERVEUR
```

1. La CLI affiche un code (ex. `KQ7M-3XHD`) et ouvre la page `/cli/authorize` dans votre navigateur.
2. Connectez votre wallet sur cette page, vérifiez que le code est identique, puis cliquez sur **Autoriser ce terminal**.
3. La CLI reçoit une clé API dédiée, nommée « CLI · nom de l'ordinateur ». Elle est enregistrée dans `~/.aimarket/config.json`, dans votre dossier personnel.

La demande expire au bout de 10 minutes. La clé n'est remise qu'une fois ; le serveur n'en garde ensuite qu'une empreinte. Vous pouvez la révoquer à tout moment dans `/developers`.

Autres possibilités :

- `aimarket login --key aim_…` utilise une clé créée à la main dans `/developers`. Cochez alors « Publier et gérer mes IA (studio) ».
- `--no-browser` affiche l'adresse sans ouvrir le navigateur (machine distante, SSH).
- Les variables `AIMARKET_URL` et `AIMARKET_API_KEY` remplacent la configuration, ce qui sert en intégration continue.

`aimarket whoami` affiche le compte connecté ; `aimarket logout` oublie la clé de ce serveur.

## 3. Créer le projet

```bash
mkdir mon-ia && cd mon-ia
aimarket init --name "Mon assistant juridique"
```

| Fichier | Rôle | À versionner ? |
|---|---|---|
| `aimarket.json` | Le manifeste : fiche, connecteur, version, offres, images | Oui |
| `README.md` | Description publique (référencée par `"description": "file:README.md"`) | Oui |
| `prompt.md` | Instructions système du modèle (`"systemPrompt": "file:prompt.md"`) | Oui |
| `.env.example` | Modèle du fichier des secrets | Oui |
| `.env` | Vos secrets (ex. `OPENAI_API_KEY=sk-…`) | **Jamais** |
| `.aimarket/state.json` | Identifiants côté serveur, images déjà envoyées | Non |
| `.aimarket/build/` | IA locale : fichiers chiffrés et **clé de chiffrement** de chaque version | **Jamais** |

`init` ajoute `.env` et `.aimarket/` au `.gitignore`.

## 4. Le manifeste `aimarket.json`

```json
{
  "name": "Mon assistant juridique",
  "tagline": "Des réponses claires sur le droit du travail",
  "description": "file:README.md",
  "type": "ASSISTANT",
  "category": "business",
  "logo": "logo.png",
  "features": ["Réponses sourcées", "Modèles de courriers"],
  "tags": ["droit", "rh"],
  "documentation": "file:DOCS.md",
  "demo": true,
  "api": true,
  "store": { "handle": "juridique-studio", "name": "Juridique Studio" },
  "connector": { "kind": "OPENAI_COMPATIBLE", "baseUrl": "https://api.openai.com/v1", "model": "gpt-4o-mini", "secretEnv": "OPENAI_API_KEY" },
  "version": "1.0.0",
  "changelog": "Première version",
  "config": { "systemPrompt": "file:prompt.md", "maxTokens": 800, "temperature": 0.3 },
  "plans": [
    { "name": "Gratuit", "kind": "FREE", "requestQuota": 20 },
    { "name": "Pro", "kind": "SUBSCRIPTION", "currency": "USDC", "price": "9.90", "interval": "MONTH", "requestQuota": 1000, "apiAccess": true }
  ],
  "media": ["captures/accueil.png", { "src": "https://exemple.com/demo.mp4", "kind": "VIDEO", "alt": "Démonstration" }]
}
```

Un champ inconnu est refusé, ce qui évite les fautes de frappe silencieuses.

### Fiche

| Champ | Règle |
|---|---|
| `name` | 2 à 80 caractères ; donne l'adresse de la fiche (`/p/mon-assistant-juridique`) |
| `tagline` | 5 à 160 caractères |
| `description` | 20 à 20 000 caractères, texte ou `file:chemin` |
| `type` | `AGENT`, `CHATBOT`, `LLM`, `IMAGE`, `VIDEO`, `AUDIO`, `VOICE`, `CODE`, `PRODUCTIVITY`, `AUTOMATION`, `API`, `CUSTOM_MODEL`, `ASSISTANT`, `WORKFLOW` |
| `category` | Identifiant d'une catégorie (`writing`, `code`, `business`, `marketing`, `education`, `image-video`, `audio-voice`, `agents`, `data`, `support` avec les catégories de démarrage) ; une catégorie inconnue est refusée avec la liste à jour |
| `features`, `tags` | 20 fonctionnalités et 10 mots-clés au maximum |
| `demo` | Démonstration gratuite sur la fiche (limitée par jour et par visiteur) |
| `api` | Appels par clé API autorisés pour les clients dont l'offre le permet |
| `store` | Utilisé une seule fois, pour ouvrir votre boutique si le compte n'en a pas : `handle` (3 à 30 caractères : a-z, 0-9, -) et `name` |

### Connecteur : où tourne votre IA

| `kind` | Champs | Usage |
|---|---|---|
| `OPENAI_COMPATIBLE` | `baseUrl`, `model`, `secretEnv` (facultatif) | OpenAI, Mistral, Groq, OpenRouter, ou votre serveur vLLM/Ollama exposé en https |
| `ANTHROPIC` | `secretEnv` (obligatoire), `model` | API Claude |
| `HTTP_WEBHOOK` | `baseUrl`, `secretEnv` (facultatif) | Votre propre serveur (images, audio, agents…) |
| `PLATFORM_PROVIDER` | `provider`, `model` (facultatif) | Fournisseur partenaire de la plateforme : son coût vous est refacturé chaque jour |

- **Secret** : `secretEnv` donne le nom de la variable, jamais sa valeur. La CLI lit la valeur dans l'environnement, puis dans `.env`. Elle l'envoie une fois en HTTPS ; le serveur la chiffre (AES-256-GCM) et ne la renvoie jamais. Elle n'est renvoyée que si elle change (la CLI compare une empreinte locale).
- **Adresses** : le serveur refuse les adresses internes (localhost, réseau privé). Un modèle qui tourne sur votre machine doit donc être exposé en https pour être utilisé en production.
- `timeoutMs` : délai maximal d'une réponse, de 1 000 à 120 000 ms (60 000 par défaut).

### Version

`version` (ex. `1.0.0`) fige la configuration du modèle : `config` (instructions système, modèle, `maxTokens`, `temperature`) et le connecteur utilisé.

- Version nouvelle : elle est créée et activée immédiatement.
- Version existante, même configuration : rien ne change.
- Version existante, configuration différente : le déploiement est **refusé**. Incrémentez `version`, ce qui garde un historique fiable (et permet de revenir en arrière depuis le Studio).

### Offres

Tous les prix sont en **USDC ou SOL** : la plateforme n'accepte que les paiements en crypto.

| `kind` | Champs propres | Exemple |
|---|---|---|
| `FREE` | `requestQuota` (1 000 au maximum) | `{ "name": "Gratuit", "kind": "FREE", "requestQuota": 20 }` |
| `SUBSCRIPTION` | `price`, `interval` (`MONTH` ou `YEAR`), `requestQuota`, `trialDays` (0 à 90) | `{ "name": "Pro", "kind": "SUBSCRIPTION", "price": "9.90", "interval": "MONTH", "requestQuota": 1000 }` |
| `ONE_TIME` | `price`, `requestQuota`, `licenseDays` (facultatif) | `{ "name": "Licence", "kind": "ONE_TIME", "price": "49", "requestQuota": 5000, "licenseDays": 365 }` |
| `USAGE` | `price` par unité, `unitName`, `minQuantity` | `{ "name": "À l'usage", "kind": "USAGE", "currency": "SOL", "price": "0.001", "minQuantity": 100 }` |

Champs communs facultatifs : `currency` (`USDC` par défaut), `description`, `features`, `apiAccess`, `seats`, `includedUnits`.

- **Pas d'usage illimité** : toute offre, sauf à l'usage, a un quota (`requestQuota` ou `includedUnits`). Vos coûts restent ainsi maîtrisés.
- Les prix s'écrivent en texte décimal (`"9.90"`) et sont convertis sans arrondi : 6 décimales au plus en USDC, 9 en SOL.
- Les offres sont reconnues par leur **nom**. Une offre retirée du manifeste est **désactivée**, jamais supprimée : ses clients gardent leur accès.
- Le prix, la devise et la périodicité d'une offre déjà vendue ne peuvent plus changer : créez une nouvelle offre, sous un autre nom.
- Les abonnements ne se renouvellent pas tout seuls (un paiement en crypto demande une signature). L'abonné reçoit un rappel par e-mail trois jours avant l'échéance s'il a renseigné une adresse vérifiée.

### Images et vidéos

- `logo` et `media` acceptent des **fichiers locaux** PNG, JPEG, GIF ou WEBP de 5 Mo au plus. Ils sont envoyés au serveur, puis réutilisés tant qu'ils ne changent pas.
- Le format est contrôlé par le contenu du fichier, pas par son nom. Le SVG est refusé, car il peut contenir du script.
- Les vidéos (`.mp4`, `.webm`) doivent être des adresses https.
- 12 médias au maximum ; l'ordre du manifeste est l'ordre d'affichage.


## IA locales

Une IA locale est **exécutée sur le PC de l'acheteur**, dans l'app de bureau. Elle ne coûte rien à la plateforme à chaque utilisation : il n'y a donc **pas de quota obligatoire**. En revanche, le paiement à l'usage (`USAGE`) n'est pas possible ; utilisez `FREE`, `ONE_TIME` ou `SUBSCRIPTION`.

```bash
aimarket init --local
```

```json
{
  "name": "Mon assistant",
  "tagline": "Tourne sur votre PC, hors ligne",
  "description": "file:README.md",
  "type": "LLM",
  "local": {
    "runtime": "llama.cpp",
    "variants": [
      { "src": "./mon-modele-Q4_K_M.gguf", "label": "Léger (Q4)" },
      { "src": "./mon-modele-Q8_0.gguf", "label": "Précis (Q8)" }
    ],
    "hosting": "platform",
    "card": {
      "license": "apache-2.0",
      "baseModel": "Mistral 7B Instruct",
      "languages": ["fr", "en"],
      "intendedUse": "Assistant de rédaction",
      "limitations": "Peut se tromper sur les faits récents."
    },
    "config": {
      "contextSize": 8192,
      "systemPrompt": "file:prompt.md",
      "temperature": 0.7,
      "topP": 0.9,
      "repeatPenalty": 1.1,
      "maxTokens": 1024,
      "userAdjustable": ["temperature", "maxTokens"],
      "presets": [
        { "id": "redaction", "label": "Rédaction", "systemPrompt": "file:prompt.md" },
        { "id": "bref", "label": "Réponses brèves", "systemPrompt": "Réponds en deux phrases.", "temperature": 0.4 }
      ],
      "starters": ["Aide-moi à écrire un e-mail poli.", "Résume ce texte :"]
    }
  },
  "version": "1.0.0",
  "plans": [
    { "name": "Essai", "kind": "FREE" },
    { "name": "Licence", "kind": "ONE_TIME", "currency": "USDC", "price": "4.90" }
  ]
}
```

`local` remplace `connector`. Un manifeste contient l'un ou l'autre, jamais les deux.

| Champ | Rôle |
|---|---|
| `runtime` | `llama.cpp` (modèle texte GGUF) ou `web` (IA en JavaScript ou WebAssembly, exécutée en bac à sable sans réseau) |
| `model` | `llama.cpp` : chemin d'un fichier `.gguf` (un seul fichier) |
| `variants` | `llama.cpp` : jusqu'à 8 fichiers `.gguf` du même modèle (quantifications), chacun avec un nom (`label`). L'app de l'acheteur conseille la variante la plus précise qui tient sur sa carte graphique (sinon en mémoire), et ne télécharge que celle-ci. L'acheteur peut en changer. `model` et `variants` s'excluent. |
| `files` | `web` : `[{ "path": "index.js", "src": "./index.js" }, { "path": "poids.onnx", "src": "./poids.onnx" }]`. Rôles : `CODE` pour les .js, `MODEL` ou `ASSET` pour le reste. |
| `hosting` | `"platform"` (par défaut), ou `{ "baseUrl": "https://huggingface.co/vous/depot/resolve/main" }` : chaque fichier chiffré est alors attendu à `baseUrl/<nom>.aimenc`. Une adresse par fichier reste possible (`files[].url`, `variants[].url`). |
| `card` | Fiche du modèle, affichée aux acheteurs : `license` (obligatoire dans la fiche), `licenseUrl`, `baseModel`, `languages`, `intendedUse`, `limitations`, `trainingData`. **Une licence non commerciale (CC BY-NC, recherche uniquement…) interdit les offres payantes.** |
| `config` | Voir le tableau suivant. Pour les deux moteurs : `minRamGb`, `minVramGb` (facultatifs : la vérification mesure les besoins réels de chaque variante). `web` : `entry`, `input` (text, messages, image, audio), `output` (text, image, audio, json), `gpu`, `starters`. |

Réglages d'un modèle `llama.cpp` :

| Réglage | Rôle |
|---|---|
| `contextSize` | Taille du contexte (jetons) |
| `systemPrompt` | Instructions (texte ou `file:`) |
| `temperature`, `topP`, `topK`, `minP`, `repeatPenalty`, `maxTokens`, `seed` | Valeurs de génération par défaut |
| `stop` | Jusqu'à 8 textes qui arrêtent la réponse |
| `userAdjustable` | Réglages que l'acheteur peut modifier dans l'app : `temperature`, `topP`, `topK`, `minP`, `repeatPenalty`, `maxTokens`, `seed`, `systemPrompt`. Les autres restent fixés par vous. |
| `presets` | Jusqu'à 12 modes (`id`, `label`, `systemPrompt` en texte ou `file:`, `temperature` facultative). L'acheteur choisit le mode ; la conversation repart de zéro. |
| `starters` | Jusqu'à 6 suggestions affichées quand la conversation est vide |
| `jsonSchema` | Réponses au format JSON imposé (objet du schéma, ou `file:schema.json`). Le moteur garantit une sortie conforme ; l'app l'affiche mise en forme. |

`aimarket deploy` enchaîne :

1. **Chiffrement sur votre PC.** Chaque version reçoit sa propre clé AES-256 (`.aimarket/build/<version>/key`). Un fichier inchangé n'est pas rechiffré.
2. **Envoi** par morceaux de 16 Mo. Si la connexion coupe, relancez `aimarket deploy` : l'envoi reprend où il s'était arrêté. Avec un hébergement chez vous, la CLI indique quel fichier `.aimenc` publier à quelle adresse.
3. **Vérification automatique** sur le serveur, sans attendre personne :
   - **intégrité** : chaque fichier est relu en entier et déchiffré ; tailles et empreintes doivent correspondre ;
   - **format** : un vrai fichier GGUF ;
   - **modèle**, pour chaque variante : chargé par le vrai moteur llama.cpp (le même que dans l'app), **chaque tenseur validé**, tokeniseur testé, **vraie génération** avec votre prompt système et votre première suggestion, respect du schéma JSON s'il est déclaré, mémoire et VRAM nécessaires mesurées ;
   - **IA `web`** : antivirus (Microsoft Defender ou ClamAV), relevé des API sensibles, puis **exécution réelle** dans un navigateur sans réseau, avec une entrée d'exemple du type déclaré. La réponse doit être du type déclaré, et **la moindre tentative de connexion** (fetch, WebSocket, WebRTC, image externe, worker…) **vaut refus** ;
   - **contenu** : la fiche, les prompts, les modes, les suggestions et la fiche du modèle passent des règles automatiques (abus sur mineurs, logiciels malveillants, armes, demande de phrase de récupération, clé secrète oubliée…), puis une relecture par Claude si la plateforme l'a configurée ;
   - **licence** : comparée à vos offres.
4. **Décision** :
   - tout réussi : la version est **signée et distribuée** aux acheteurs, avec le badge **orange** « Vérifiée automatiquement ». L'équipe peut ensuite la vérifier à la main : coche **bleue** « Vérifiée par l'équipe » ;
   - un contrôle échoue : la version est **refusée**, avec les raisons. Corrigez puis relancez `aimarket deploy` : une version jamais distribuée est **remplacée sous le même numéro** ;
   - un contrôle n'a pas pu avoir lieu sur ce serveur (modèle plus gros que la limite de test, navigateur ou antivirus absent…) : la version attend un administrateur.

L'app n'exécute que des paquets signés et refuse tout fichier modifié. `--no-wait` rend la main sans attendre la fin de la vérification (suivi : `aimarket status`).

Une version **déjà distribuée** ne change plus : un autre fichier ou une autre configuration exige d'**incrémenter `version`**.

**Versions** :

| Commande | Ce qu'elle fait |
|---|---|
| `aimarket versions` | État, décision (automatique ou administrateur), badge, installations |
| `aimarket versions rm 1.2.0` | Supprime une version jamais distribuée (refusée, envoi abandonné) |
| `aimarket rollback 1.1.0` | Redistribue une version précédente déjà validée |

**Protection** : les fichiers restent chiffrés sur le disque des acheteurs. Chaque appareil reçoit la clé chiffrée pour lui seul, avec une licence valable 30 jours hors ligne. Pendant l'exécution, le modèle est déchiffré dans le dossier privé de l'app : la protection est dissuasive, pas inviolable.

## 5. Vérifier, déployer, publier

| Commande | Ce qu'elle fait |
|---|---|
| `aimarket validate` | Vérifie tout localement ; rien n'est envoyé |
| `aimarket deploy` | Synchronise (brouillon) |
| `aimarket deploy --submit` | Synchronise, puis publie après la vérification automatique |

`validate` contrôle le manifeste, les limites du serveur, les fichiers `file:`, les images et la présence du secret. Le secret n'est jamais affiché.

`deploy` enchaîne, dans l'ordre :

1. ouverture de la boutique si nécessaire (`store`) ;
2. envoi des images nouvelles ou modifiées ;
3. création ou mise à jour du connecteur (secret chiffré côté serveur) ;
4. création ou mise à jour de la fiche ;
5. version : création et activation, ou contrôle qu'elle n'a pas changé ;
6. offres : création, mise à jour, désactivation des offres retirées ;
7. médias ;
8. avec `--submit` : soumission pour publication.

Relancer `deploy` sans rien changer laisse la fiche, la version et les offres identiques, et ne renvoie aucune image. Les identifiants du serveur sont conservés dans `.aimarket/state.json`. Si vous déployez vers un autre serveur (`--url`), la CLI le signale et crée un nouveau produit.

Avec `--submit`, la fiche passe par la vérification automatique : contenu relu, essai réel du connecteur (une IA exécutée par la plateforme), version validée et signée (une IA locale). Tout réussi : elle est publiée sans attendre personne. Un contrôle impossible sur le serveur : elle attend un administrateur. Il faut au moins une version active, une offre active et un wallet de réception : par défaut, c'est le wallet de connexion. Ensuite, chaque `deploy` met à jour la fiche en ligne.

## 6. Suivre son IA

| Commande | Rôle |
|---|---|
| `aimarket status` | Statut (brouillon, en vérification, publié, refusé avec le motif), version active, offres, détail de chaque contrôle |
| `aimarket versions` | IA locale : versions, décision, badge orange ou bleu, installations ; `versions rm <version>` |
| `aimarket rollback <version>` | IA locale : redistribue une version précédente déjà validée |
| `aimarket test "message"` | Appelle la version active. Aucun quota n'est consommé, mais le coût du fournisseur reste à votre charge. |
| `aimarket logs [--limit 20]` | Dernières exécutions : statut, unités, latence, origine, code d'erreur. Le contenu des échanges n'est jamais stocké. |
| `aimarket stats [--days 30]` | Ventes, nouveaux clients, abonnés actifs, revenus bruts et nets, commissions, revenu mensuel récurrent |
| `aimarket products` | Vos produits |
| `aimarket open` | Ouvre la fiche dans le navigateur |
| `aimarket submit` / `aimarket unpublish` | Publier ou dépublier |
| `aimarket run <slug> "message"` | Utiliser une IA de la marketplace, selon votre offre (quota décompté) |

Options communes :

- `--url` : serveur ;
- `--dir` : dossier du projet ;
- `--file` : autre manifeste que `aimarket.json` ;
- `NO_COLOR=1` : sortie sans mise en forme.

Une erreur fait sortir la commande avec le code 1, ce qui sert dans les scripts.

## 7. Intégration continue

Créez dans `/developers` une clé « Publier et gérer mes IA (studio) », puis enregistrez-la comme secret de votre dépôt. Exemple pour GitHub Actions :

```yaml
name: Publier l'IA
on: { push: { branches: [main] } }
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: curl -fsSLo aimarket.mjs "$AIMARKET_URL/cli/aimarket.mjs"
        env: { AIMARKET_URL: "${{ vars.AIMARKET_URL }}" }
      - run: node aimarket.mjs deploy --submit
        env:
          AIMARKET_URL: ${{ vars.AIMARKET_URL }}
          AIMARKET_API_KEY: ${{ secrets.AIMARKET_API_KEY }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

Sans `.aimarket/state.json` (non versionné), le premier déploiement depuis la CI crée un nouveau produit. Faites le premier déploiement depuis la CI, ou versionnez **uniquement** `.aimarket/state.json` (identifiants et empreinte SHA-256 du secret). Ne versionnez jamais `.aimarket/build/` : il contient les clés de chiffrement de vos modèles.

## 8. Sécurité

- **Périmètres des clés** : `run` (utiliser les IA) et `studio` (publier, modifier, tester). Aucune clé ne donne accès à l'administration. Aucune clé ne peut approuver une connexion de CLI, ni signer un paiement : les paiements se signent dans votre wallet.
- **Hameçonnage** : n'autorisez un terminal que si vous venez de lancer `aimarket login` vous-même. Si quelqu'un vous envoie un lien `/cli/authorize`, refusez.
- **Clé perdue ou ordinateur volé** : révoquez la clé « CLI · … » dans `/developers`. Elle cesse de fonctionner immédiatement.
- `aimarket logout` **révoque la clé sur le serveur**, et ne se contente pas de l'oublier sur le poste.
- La CLI refuse un serveur en http, sauf `localhost` : la clé ne circule jamais en clair.
- Autoriser un terminal exige une signature du wallet de moins de 15 minutes. La page affiche l'adresse IP tronquée de la demande : si ce n'est pas la vôtre, refusez.
- Une clé ne peut pas changer le wallet de réception : le changer exige une session confirmée par le wallet, avec un wallet lié au compte.
- Les demandes de connexion sont limitées en nombre et en fréquence par adresse IP. Le worker purge les demandes expirées.

## Dépannage

| Message | Solution |
|---|---|
| `Non connecté à … Lancez : aimarket login` | Aucune clé pour ce serveur : `aimarket login --url …` |
| `Cette clé n'a pas le périmètre « studio »` | La clé ne permet que `run` : reconnectez-vous avec `aimarket login` |
| `variable OPENAI_API_KEY introuvable` | Ajoutez-la à `.env` ou à l'environnement |
| `la version 1.0.0 existe déjà avec une autre configuration` | Incrémentez `version` dans `aimarket.json` |
| `Cette offre a déjà des clients : son prix ne peut plus changer` | Gardez l'ancienne offre, ou retirez-la (elle sera désactivée) et créez-en une sous un autre nom |
| `Adresse refusée par le serveur` | Le connecteur pointe vers une adresse interne ou non https |
| `Serveur injoignable` | Vérifiez `--url` et votre connexion |
