/**
 * Documentation de chaque champ d'aimarket.json : utilisée pour les messages d'erreur précis de la
 * CLI (« quoi corriger, avec un exemple ») et pour l'aide dans l'éditeur (schéma JSON).
 * Les indices de tableau sont remplacés par « * » (plans.0.price → plans.*.price).
 */
export interface FieldDoc {
  help: string;
  example?: string;
}

export const FIELDS: Record<string, FieldDoc> = {
  name: { help: "Nom de l'IA affiché aux acheteurs, 2 à 80 caractères.", example: '"name": "Assistant juridique"' },
  tagline: { help: "Accroche d'une phrase, 5 à 160 caractères.", example: '"tagline": "Répond à vos questions de droit du travail, hors ligne"' },
  description: { help: "Description complète (20 caractères au moins) ; « file:README.md » lit le fichier.", example: '"description": "file:README.md"' },
  type: { help: "Catégorie de l'IA.", example: '"type": "LLM"' },
  category: { help: "Identifiant d'une catégorie du catalogue (facultatif)." },
  logo: { help: "Image PNG, JPEG, GIF ou WEBP (5 Mo max) : chemin local ou adresse https.", example: '"logo": "./logo.png"' },
  features: { help: "Points forts affichés sur la fiche (20 max).", example: '"features": ["Fonctionne hors ligne"]' },
  tags: { help: "Mots-clés de recherche (10 max, 30 caractères chacun).", example: '"tags": ["droit", "rh"]' },
  documentation: { help: "Documentation longue (texte ou « file: »)." },
  store: { help: "Votre boutique, créée au premier envoi si le compte n'en a pas.", example: '"store": { "handle": "mon-atelier", "name": "Mon atelier" }' },
  "store.handle": { help: "Identifiant de la boutique : 3 à 30 caractères, a-z, 0-9 et -.", example: '"handle": "mon-atelier"' },
  "store.name": { help: "Nom affiché de la boutique, 2 à 60 caractères." },
  local: { help: "IA exécutée sur le PC de l'acheteur. Exclusif de « connector »." },
  "local.runtime": { help: "« llama.cpp » pour un modèle texte .gguf, « web » pour une IA en JavaScript/WASM.", example: '"runtime": "llama.cpp"' },
  "local.model": { help: "Chemin du fichier .gguf, relatif au dossier du projet.", example: '"model": "./mon-modele-Q4_K_M.gguf"' },
  "local.variants": { help: "Plusieurs .gguf du même modèle (8 max) ; l'acheteur reçoit celui qui convient à son PC. Remplace « model ».", example: '"variants": [{ "src": "./q4.gguf", "label": "Léger" }, { "src": "./q8.gguf", "label": "Précis" }]' },
  "local.variants.*.src": { help: "Chemin du fichier .gguf de cette variante.", example: '"src": "./q4.gguf"' },
  "local.variants.*.label": { help: "Nom de la variante vu par l'acheteur (60 caractères max).", example: '"label": "Léger (Q4)"' },
  "local.files": { help: "IA « web » : fichiers du paquet (code, poids).", example: '"files": [{ "path": "index.js", "src": "./index.js" }]' },
  "local.files.*.path": { help: "Nom dans le paquet : lettres, chiffres, . _ - et /.", example: '"path": "index.js"' },
  "local.files.*.src": { help: "Fichier sur votre ordinateur.", example: '"src": "./dist/index.js"' },
  "local.hosting": { help: "« platform » (par défaut) ou { \"baseUrl\": \"https://…\" } pour héberger les fichiers chiffrés vous-même." },
  "local.card": { help: "Fiche du modèle affichée aux acheteurs.", example: '"card": { "license": "apache-2.0", "languages": ["fr"] }' },
  "local.card.license": { help: "Licence du modèle (voir sa page Hugging Face). Une licence non commerciale (cc-by-nc…) interdit les offres payantes.", example: '"license": "apache-2.0"' },
  "local.card.languages": { help: "Langues prises en charge (codes de 2 lettres).", example: '"languages": ["fr", "en"]' },
  "local.config": { help: "Réglages d'exécution." },
  "local.config.contextSize": { help: "Taille du contexte en jetons, de 512 à 262 144 (sans dépasser celle du modèle).", example: '"contextSize": 8192' },
  "local.config.systemPrompt": { help: "Instructions du modèle (texte ou « file:prompt.md »).", example: '"systemPrompt": "file:prompt.md"' },
  "local.config.temperature": { help: "Créativité, de 0 (précis) à 2 (créatif).", example: '"temperature": 0.7' },
  "local.config.topP": { help: "Entre 0 et 1.", example: '"topP": 0.9' },
  "local.config.topK": { help: "Entier de 1 à 1000.", example: '"topK": 40' },
  "local.config.minP": { help: "Entre 0 et 1.", example: '"minP": 0.05' },
  "local.config.repeatPenalty": { help: "Entre 1 et 2 (1.1 évite les répétitions).", example: '"repeatPenalty": 1.1' },
  "local.config.maxTokens": { help: "Longueur maximale d'une réponse, de 1 à 32 768 jetons.", example: '"maxTokens": 1024' },
  "local.config.seed": { help: "Entier positif : même graine = même réponse.", example: '"seed": 42' },
  "local.config.stop": { help: "Jusqu'à 8 textes qui arrêtent la réponse (50 caractères max).", example: '"stop": ["###"]' },
  "local.config.userAdjustable": { help: "Réglages modifiables par l'acheteur : temperature, topP, topK, minP, repeatPenalty, maxTokens, seed, systemPrompt.", example: '"userAdjustable": ["temperature", "maxTokens"]' },
  "local.config.presets": { help: "Modes au choix de l'acheteur (12 max).", example: '"presets": [{ "id": "bref", "label": "Réponses brèves", "systemPrompt": "Réponds en deux phrases." }]' },
  "local.config.presets.*.id": { help: "Identifiant du mode : a-z, 0-9 et - (32 caractères max).", example: '"id": "bref"' },
  "local.config.starters": { help: "Suggestions affichées quand la conversation est vide (6 max, 200 caractères).", example: '"starters": ["Résume ce texte :"]' },
  "local.config.jsonSchema": { help: "Réponses au format JSON imposé : schéma d'un objet, ou « file:schema.json ».", example: '"jsonSchema": { "type": "object", "properties": { "résumé": { "type": "string" } } }' },
  "local.config.minVramGb": { help: "Mémoire vidéo conseillée en Go (facultatif : la vérification la mesure).", example: '"minVramGb": 6' },
  "local.config.entry": { help: "IA « web » : fichier JavaScript d'entrée.", example: '"entry": "index.js"' },
  "local.config.input": { help: "IA « web » : text, messages, image ou audio." },
  "local.config.output": { help: "IA « web » : text, image, audio ou json." },
  connector: { help: "IA exécutée par la plateforme (fournisseur d'IA, votre serveur). Exclusif de « local »." },
  "connector.kind": { help: "OPENAI_COMPATIBLE, ANTHROPIC, HTTP_WEBHOOK ou PLATFORM_PROVIDER." },
  "connector.secretEnv": { help: "NOM de la variable d'environnement qui contient la clé (jamais la clé elle-même).", example: '"secretEnv": "OPENAI_API_KEY"' },
  version: { help: "Numéro de version : 1.0 ou 1.0.0. Augmentez-le à chaque changement d'une version déjà distribuée.", example: '"version": "1.0.0"' },
  changelog: { help: "Nouveautés de cette version (5 000 caractères max)." },
  plans: { help: "Offres (au moins une, 20 max).", example: '"plans": [{ "name": "Gratuit", "kind": "FREE" }]' },
  "plans.*.name": { help: "Nom de l'offre, unique (60 caractères max).", example: '"name": "Licence"' },
  "plans.*.kind": { help: "FREE (gratuit), ONE_TIME (achat unique), SUBSCRIPTION (abonnement) ; USAGE (à l'usage) seulement pour une IA exécutée par la plateforme." },
  "plans.*.price": { help: "Prix en texte avec un point, en USDC ou SOL.", example: '"price": "4.90"' },
  "plans.*.currency": { help: "USDC ou SOL uniquement (paiements en crypto).", example: '"currency": "USDC"' },
  "plans.*.interval": { help: "Abonnement : MONTH ou YEAR.", example: '"interval": "MONTH"' },
  "plans.*.requestQuota": { help: "IA exécutée par la plateforme : nombre de requêtes inclus (pas d'usage illimité).", example: '"requestQuota": 1000' },
  media: { help: "Images ou vidéos de la fiche (12 max)." },
};

export function fieldDoc(path: (string | number)[]): FieldDoc | undefined {
  const key = path.map((p) => (typeof p === "number" ? "*" : p)).join(".");
  return FIELDS[key] ?? FIELDS[key.split(".").slice(0, -1).join(".")];
}
