/** Client HTTP de l'API ai_Reveal (clé API en Bearer, réponses { data } / { error }). */

export const CLI_VERSION: string = typeof __CLI_VERSION__ === "string" ? __CLI_VERSION__ : "dev";
declare const __CLI_VERSION__: string;

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

/** Messages lisibles pour les erreurs les plus courantes ; sinon le code est affiché. */
const MESSAGES: Record<string, string> = {
  storage_full: "Le serveur manque d'espace disque (il garde toujours une marge libre, 5 Go par défaut) : l'envoi est refusé.\n      → Sur votre propre serveur : libérez de la place sur le disque, ou réglez MIN_FREE_DISK_GB dans .env. Sinon : réessayez plus tard.",
  storage_quota_exceeded: "Quota de stockage de votre compte atteint.\n      → Supprimez d'anciennes versions refusées (aimarket versions rm <version>) ou hébergez les fichiers chez vous (\"hosting\": { \"baseUrl\": \"https://…\" }).",
  offset_mismatch: "Envoi désynchronisé : relancez la commande, l'envoi reprendra au bon endroit.",
  package_distributed: "Cette version a déjà été distribuée : elle ne change plus.\n      → Augmentez \"version\" dans aimarket.json (ex. 1.0.1).",
  version_not_found: "Version introuvable : aimarket versions liste les versions.",
  package_not_approved: "Seule une version validée et signée peut être redistribuée (aimarket versions).",
  content_refused: "Contenu refusé par la vérification automatique : retirez le passage signalé ci-dessous.",
  unauthorized: "Non connecté ou clé révoquée. Lancez : aimarket login",
  scope_missing: "Cette clé n'a pas le périmètre « studio ». Lancez : aimarket login",
  forbidden: "Action non autorisée pour ce compte (ouvrez d'abord votre boutique).",
  not_a_creator: "Ce compte n'a pas encore de boutique : ajoutez \"store\" dans aimarket.json.",
  validation: "Certains champs sont invalides",
  handle_taken: "Cet identifiant de boutique est déjà pris.\n      → Changez \"store.handle\" dans aimarket.json (ex. \"mon-atelier-2\"), puis relancez.",
  not_ready: "Le produit n'est pas prêt à être publié",
  plan_has_customers: "Cette offre a déjà des clients : son prix ne peut plus changer (créez une nouvelle offre).",
  rate_limited: "Trop de requêtes, réessayez dans un instant.",
  file_too_large: "Image trop lourde (5 Mo maximum).",
  file_type_not_allowed: "Format d'image refusé (PNG, JPEG, GIF ou WEBP uniquement).",
  unsafe_url: "Adresse refusée par le serveur (réseau interne ou non sécurisée).",
  no_access_or_quota: "Accès requis ou quota épuisé pour cette IA.",
  api_disabled: "L'accès API n'est pas activé pour ce produit.",
  not_configured: "L'IA n'a pas encore de version active.",
  provider_error: "Le fournisseur de l'IA a renvoyé une erreur.",
  provider_unreachable: "Fournisseur de l'IA injoignable.",
  timeout: "L'IA a mis trop de temps à répondre.",
  network: "Serveur injoignable",
  product_not_local: "Ce produit n'est pas une IA locale : retirez « local » ou créez un autre produit.",
  delivery_locked: "Le mode d'exécution (local ou plateforme) ne change plus après la première version.",
  usage_not_for_local: "Le paiement à l'usage n'est pas possible pour une IA locale.",
  signing_not_configured: "La plateforme n'a pas encore configuré la signature des paquets (Configuration requise).",
  upload_incomplete: "Envoi incomplet : relancez aimarket deploy pour reprendre.",
  package_not_uploading: "Cette version n'accepte plus d'envoi : incrémentez « version ».",
};

export function describe(err: unknown): string {
  if (err instanceof ApiError) {
    const base = MESSAGES[err.code] ?? `Erreur ${err.code} (HTTP ${err.status})`;
    const details = err.details && Object.keys(err.details).length
      ? `\n${Object.entries(err.details).map(([k, v]) => `    ${k} : ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n")}`
      : "";
    return base + details;
  }
  return err instanceof Error ? err.message : String(err);
}

export class Api {
  constructor(public readonly base: string, private readonly apiKey: string | null) {}

  async request<T>(method: string, path: string, body?: unknown, opts: { auth?: boolean; raw?: BodyInit; headers?: Record<string, string> } = {}): Promise<T> {
    const headers: Record<string, string> = { "user-agent": `aimarket-cli/${CLI_VERSION}`, accept: "application/json", ...opts.headers };
    if (opts.auth !== false) {
      if (!this.apiKey) throw new ApiError("unauthorized", 401);
      headers.authorization = `Bearer ${this.apiKey}`;
    }
    let payload: BodyInit | undefined = opts.raw;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, { method, headers, body: payload });
    } catch (e) {
      throw new ApiError("network", 0, { url: this.base, cause: e instanceof Error ? e.message : String(e) });
    }
    const json = (await res.json().catch(() => null)) as { data?: T; error?: { code: string; details?: Record<string, unknown> } } | null;
    if (!res.ok) throw new ApiError(json?.error?.code ?? `http_${res.status}`, res.status, json?.error?.details);
    return json?.data as T;
  }

  get<T>(path: string) {
    return this.request<T>("GET", path);
  }
  post<T>(path: string, body?: unknown, auth = true) {
    return this.request<T>("POST", path, body ?? {}, { auth });
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>("PATCH", path, body);
  }
  put<T>(path: string, body: unknown) {
    return this.request<T>("PUT", path, body);
  }
}
