import { spawn } from "node:child_process";
import { access, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Api, ApiError, CLI_VERSION, describe } from "./api";
import { loadConfig, normalizeUrl, resolveTarget, saveConfig } from "./config";
import { deploy, loadState, prepare } from "./deploy";
import { packageLabel } from "./report";
import { loadManifest, ManifestError, MANIFEST_FILE, PRODUCT_TYPES, toDecimal } from "./manifest";
import { bold, dim, kv, line, ok, table, title, warn } from "./ui";
import { human, inspectGguf, prettyModelName } from "./inspect";

/**
 * aimarket — publier et gérer ses IA depuis son ordinateur.
 * Usage : aimarket <commande> [options]   (aimarket help)
 */

interface Args {
  cmd: string;
  pos: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1]!.startsWith("--") && ["url", "key", "limit", "days", "name", "file", "dir", "price"].includes(k)) flags[k] = argv[++i]!;
      else flags[k] = true;
    } else if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else pos.push(a);
  }
  return { cmd: pos.shift() ?? (flags.version ? "version" : "help"), pos, flags };
}

const HELP = `${bold("aimarket")} ${dim(`v${CLI_VERSION}`)} — publier et gérer vos IA depuis votre ordinateur

${bold("Compte")}
  aimarket login [--url URL]       connexion par le navigateur (votre wallet), sans mot de passe
  aimarket login --key aim_…       ou avec une clé API créée dans l'espace développeur
  aimarket whoami                  compte connecté
  aimarket logout                  oublie la clé de ce serveur

${bold("Projet")}  ${dim("(dans le dossier de votre IA)")}
  aimarket init --local modele.gguf   crée le projet à partir du fichier (nom, licence, contexte lus dedans)
               [--price 4.90]       ajoute une offre payante (sinon : gratuite)
  aimarket init [--name NOM]       IA exécutée par la plateforme (connecteur)
  aimarket validate                vérifie tout sur votre PC (fichier GGUF, licence, champs), sans rien envoyer
  aimarket publish                 vérifie, chiffre, envoie, puis publie après la vérification du serveur
  aimarket doctor                  diagnostic : Node, serveur, connexion, projet, avec la correction à faire
  aimarket deploy [--submit]       synchronise boutique, connecteur ou modèle, fiche, version, offres
                                   --no-wait : sans attendre les contrôles du modèle
  aimarket status                  état du produit (version active, offres, vérification)
  aimarket versions                versions d'une IA locale : décision, badge, installations
  aimarket versions rm <version>   supprime une version jamais distribuée (refusée, envoi abandonné)
  aimarket rollback <version>      redistribue une version précédente déjà validée
  aimarket test "message"          teste votre IA (sans consommer de quota)
  aimarket logs [--limit 20]       dernières exécutions
  aimarket stats [--days 30]       ventes, revenus, abonnés
  aimarket submit | unpublish      publier / dépublier
  aimarket open                    ouvre la fiche dans le navigateur

${bold("Utiliser une IA")}
  aimarket run <slug> "message"    appelle une IA de la marketplace (selon votre offre)
  aimarket products                vos produits

${bold("Options")}
  --url URL     serveur (défaut : AIMARKET_URL, puis le dernier utilisé, puis ${"http://localhost:3000"})
  --dir DOSSIER dossier du projet (défaut : dossier courant)
  NO_COLOR=1    sortie sans mise en forme      AIMARKET_API_KEY  clé à utiliser (CI)
`;

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
  } catch {
    /* pas de navigateur : l'URL est affichée */
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function login(a: Args) {
  const { url, cfg } = await resolveTarget(a.flags.url as string | undefined);
  let apiKey = typeof a.flags.key === "string" ? a.flags.key.trim() : null;

  if (!apiKey) {
    const anon = new Api(url, null);
    const start = await anon.post<{ deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresIn: number; interval: number }>(
      "/api/v1/cli/device",
      { clientName: `${os.hostname()} (${process.platform})` },
      false,
    );
    title("Connexion à ai_Reveal");
    line(`  1. Ouvrez ${bold(start.verificationUriComplete)}`);
    line(`  2. Connectez votre wallet, vérifiez le code ${bold(start.userCode)} et autorisez.`);
    line(dim("     Votre wallet reste dans le navigateur : la CLI reçoit seulement une clé révocable."));
    line();
    if (!a.flags["no-browser"]) openBrowser(start.verificationUriComplete);
    let interval = start.interval * 1000;
    const deadline = Date.now() + start.expiresIn * 1000;
    process.stdout.write(dim("  En attente de votre autorisation"));
    while (Date.now() < deadline) {
      await sleep(interval);
      try {
        const r = await anon.post<{ status: string; apiKey?: string }>("/api/v1/cli/token", { deviceCode: start.deviceCode }, false);
        if (r.status === "approved" && r.apiKey) {
          apiKey = r.apiKey;
          break;
        }
        if (r.status === "denied") throw new Error("Connexion refusée dans le navigateur.");
        if (r.status === "expired") throw new Error("Demande expirée : relancez aimarket login.");
        process.stdout.write(dim("."));
      } catch (e) {
        if (e instanceof ApiError && e.code === "slow_down") interval += 2000;
        else throw e;
      }
    }
    line();
    if (!apiKey) throw new Error("Délai dépassé : relancez aimarket login.");
  }

  const me = await new Api(url, apiKey).get<{ displayName: string; wallet: string | null; roles: string[] }>("/api/v1/me");
  cfg.profiles[url] = { apiKey, wallet: me.wallet, displayName: me.displayName };
  cfg.current = url;
  await saveConfig(cfg);
  ok(`Connecté en tant que ${bold(me.displayName)}${me.wallet ? dim(` (${me.wallet})`) : ""}`);
  line(dim(`  Clé enregistrée dans ~/.aimarket/config.json pour ${url}`));
}

async function logout(a: Args) {
  const cfg = await loadConfig();
  const url = normalizeUrl((a.flags.url as string) || cfg.current || "");
  const profile = url ? cfg.profiles[url] : undefined;
  let revoked = false;
  if (profile) {
    // La clé est révoquée sur le serveur, pas seulement oubliée sur ce poste.
    revoked = await new Api(url, profile.apiKey).post("/api/v1/me/api-key/revoke").then(() => true, () => false);
    delete cfg.profiles[url];
    if (cfg.current === url) delete cfg.current;
    await saveConfig(cfg);
  }
  ok(revoked ? "Déconnecté : la clé a été révoquée sur le serveur." : "Déconnecté. Serveur injoignable : révoquez la clé dans l'espace développeur.");
}

async function client(a: Args) {
  const { url, apiKey } = await resolveTarget(a.flags.url as string | undefined);
  if (!apiKey) throw new Error(`Non connecté à ${url}. Lancez : aimarket login`);
  return new Api(url, apiKey);
}

const projectDir = (a: Args) => path.resolve((a.flags.dir as string) || process.cwd());

async function requireProduct(a: Args) {
  const dir = projectDir(a);
  const state = await loadState(dir);
  if (!state.productId) throw new Error("Ce dossier n'est pas encore déployé. Lancez : aimarket deploy");
  return { dir, productId: state.productId };
}

async function init(a: Args) {
  const dir = projectDir(a);
  const exists = async (f: string) => access(path.join(dir, f)).then(() => true, () => false);
  if ((await exists(MANIFEST_FILE)) && !a.flags.force) throw new Error(`${MANIFEST_FILE} existe déjà dans ${dir}.\n      → Modifiez-le, ou recommencez avec --force pour l'écraser.`);
  // IA locale : « aimarket init --local mon-modele.gguf », ou le seul .gguf du dossier.
  let modelFile = a.pos[0];
  const local = Boolean(a.flags.local) || Boolean(modelFile && /\.gguf$/i.test(modelFile));
  if (local && !modelFile) {
    const ggufs = (await readdir(dir)).filter((f) => /\.gguf$/i.test(f));
    if (ggufs.length === 1) modelFile = ggufs[0];
    else if (ggufs.length > 1) throw new Error(`Plusieurs fichiers .gguf dans ce dossier (${ggufs.join(", ")}).\n      → Indiquez lequel : aimarket init --local ${ggufs[0]}\n      → Ou gardez-les tous comme variantes : voir « variants » dans aimarket.json (aimarket help)`);
  }
  let summary: Awaited<ReturnType<typeof inspectGguf>> | null = null;
  if (local && modelFile) {
    const abs = path.resolve(dir, modelFile);
    if (!(await exists(path.relative(dir, abs)))) throw new Error(`Fichier introuvable : ${abs}\n      → Placez le .gguf dans ${dir}, ou donnez son chemin complet.`);
    summary = await inspectGguf(abs);
  }
  const modelName = summary?.name ? prettyModelName(summary.name) : null;
  const name = (a.flags.name as string) || modelName || path.basename(dir);
  const handle = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 22).replace(/-+$/, "") || "ma-boutique";
  let price = typeof a.flags.price === "string" ? a.flags.price.replace(",", ".") : null;
  if (price && !/^\d+(\.\d{1,6})?$/.test(price)) throw new Error(`Prix invalide : ${price}
      → Exemple : --price 4.90 (en USDC)`);
  // Licence non commerciale lue dans le fichier : pas d'offre payante (la vérification la refuserait).
  if (price && summary?.license && /(nc|non[-_ ]?commercial|research)/i.test(summary.license)) {
    warn(`Licence « ${summary.license} » non commerciale : offre payante ignorée, l'IA sera gratuite.`);
    price = null;
  }
  const common = {
    $schema: `${(await resolveTarget(a.flags.url as string | undefined)).url}/cli/aimarket.schema.json`,
    name,
    tagline: local ? `${name}, sur votre PC et hors ligne` : "Une phrase claire qui donne envie d'essayer",
    description: "file:README.md",
    type: local ? "LLM" : "ASSISTANT",
    features: local ? ["Fonctionne hors ligne", "Vos échanges restent sur votre PC"] : ["Première fonctionnalité", "Deuxième fonctionnalité"],
    tags: [],
    store: { handle: `${handle}-studio`.slice(0, 30), name: `${name} Studio`.slice(0, 60) },
  };
  const ctx = summary?.contextLength ? Math.min(summary.contextLength, 8192) : 8192;
  const manifest = local
    ? {
        ...common,
        local: {
          runtime: "llama.cpp",
          model: modelFile ? `./${path.relative(dir, path.resolve(dir, modelFile)).replaceAll("\\", "/")}` : "./model.gguf",
          card: {
            license: summary?.license ?? "À-COMPLÉTER",
            ...(summary?.baseModel ? { baseModel: summary.baseModel } : {}),
            languages: ["fr"],
            intendedUse: "Assistant de conversation.",
            limitations: "Peut se tromper : vérifiez les informations importantes.",
          },
          config: {
            contextSize: ctx,
            systemPrompt: "file:prompt.md",
            temperature: 0.7,
            userAdjustable: ["temperature", "maxTokens"],
            starters: ["Présente-toi en une phrase."],
          },
        },
        version: "1.0.0",
        plans: price ? [{ name: "Essai", kind: "FREE" }, { name: "Licence", kind: "ONE_TIME", currency: "USDC", price }] : [{ name: "Gratuit", kind: "FREE" }],
      }
    : {
        ...common,
        demo: true,
        api: true,
        connector: { kind: "OPENAI_COMPATIBLE", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", secretEnv: "OPENAI_API_KEY" },
        version: "1.0.0",
        config: { systemPrompt: "file:prompt.md", maxTokens: 800 },
        plans: [
          { name: "Gratuit", kind: "FREE", requestQuota: 20 },
          { name: "Pro", kind: "SUBSCRIPTION", currency: "USDC", price: "9.90", interval: "MONTH", requestQuota: 1000, apiAccess: true },
        ],
      };
  await writeFile(path.join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  if (!(await exists("prompt.md"))) await writeFile(path.join(dir, "prompt.md"), "Tu es un assistant utile. Réponds de façon claire, précise et concise, en français sauf si l'utilisateur écrit dans une autre langue.\n", "utf8");
  if (!(await exists("README.md"))) await writeFile(path.join(dir, "README.md"), `${name} est un assistant qui fonctionne entièrement sur votre PC, sans connexion.\n\nCe qu'il fait bien :\n- …\n\nSes limites :\n- …\n`, "utf8");
  if (!local && !(await exists(".env.example"))) await writeFile(path.join(dir, ".env.example"), "# Copiez ce fichier en .env et mettez-y votre clé. .env n'est jamais envoyé tel quel :\n# la clé part chiffrée vers le connecteur, jamais dans aimarket.json.\nOPENAI_API_KEY=\n", "utf8");
  // .aimarket/ (identifiants locaux) et .env (secrets) ne doivent jamais être versionnés.
  const gitignore = await readFile(path.join(dir, ".gitignore"), "utf8").catch(() => "");
  const missing = [".aimarket/", ".env"].filter((l) => !gitignore.split(/\r?\n/).includes(l));
  if (missing.length) await writeFile(path.join(dir, ".gitignore"), `${gitignore}${gitignore && !gitignore.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`, "utf8");

  if (local) {
    ok(`Projet créé dans ${dir}`);
    if (summary) {
      kv([
        ["modèle", `${modelFile} · ${human(summary.sizeBytes)}`],
        ["lu dans le fichier", [summary.architecture, summary.quantization, summary.contextLength ? `contexte ${summary.contextLength}` : null].filter(Boolean).join(" · ")],
        ["licence", summary.license ? `${summary.license} (lue dans le fichier, vérifiez-la sur la page du modèle)` : "inconnue : remplacez « À-COMPLÉTER » dans aimarket.json"],
        ["offre", price ? `essai gratuit + licence à ${price} USDC` : "gratuite (ajoutez --price 4.90 pour vendre)"],
      ]);
    }
    line();
    line(bold("Ensuite, dans l'ordre :"));
    line(`  1. Relisez ${bold("README.md")} (description vue par les acheteurs) et ${bold("prompt.md")} (instructions du modèle).`);
    if (!summary?.license) line(`  2. Dans ${bold(MANIFEST_FILE)}, remplacez "À-COMPLÉTER" par la licence du modèle (ex. "apache-2.0").`);
    else line(`  2. Vérifiez la licence « ${summary.license} » sur la page du modèle.`);
    line(`  3. ${bold("aimarket publish")}   (vérifie tout sur votre PC, chiffre, envoie, puis la plateforme vérifie et publie)`);
    if (!modelFile) line(dim("  Aucun .gguf trouvé : placez-le ici puis indiquez-le dans « local.model » (ou relancez aimarket init --local mon-modele.gguf --force)."));
    line(dim("  Votre éditeur (VS Code…) explique chaque champ d'aimarket.json grâce à « $schema »."));
  } else {
    ok(`${MANIFEST_FILE}, prompt.md, README.md et .env.example créés`);
    line(dim("  1. Copiez .env.example en .env et ajoutez votre clé (ou changez de connecteur)"));
    line(dim("  2. Modifiez aimarket.json, prompt.md et README.md"));
    line(dim("  3. aimarket publish"));
    line(dim("  IA exécutée sur le PC des acheteurs : aimarket init --local mon-modele.gguf"));
  }
}

/** Diagnostic : Node, serveur, connexion, projet, modèle, espace disque — avec la correction à faire. */
async function doctor(a: Args) {
  const rows: [string, boolean, string][] = [];
  const major = Number(process.versions.node.split(".")[0]);
  rows.push(["Node.js", major >= 20, major >= 20 ? process.versions.node : `${process.versions.node} : version 20 ou plus requise → https://nodejs.org`]);
  const { url, apiKey } = await resolveTarget(a.flags.url as string | undefined);
  const reach = await fetch(`${url}/api/v1/health`).then((r) => r.ok, () => false);
  rows.push(["serveur", reach, reach ? url : `${url} injoignable → vérifiez l'adresse (--url) et votre connexion`]);
  let me: { displayName: string } | null = null;
  if (apiKey && reach) me = await new Api(url, apiKey).get<{ displayName: string }>("/api/v1/me").catch(() => null);
  rows.push(["connexion", Boolean(me), me ? `connecté (${me.displayName})` : "non connecté → aimarket login"]);
  const dir = projectDir(a);
  let manifestOk = false;
  let detail = "";
  try {
    const m = await loadManifest(dir, (a.flags.file as string) || undefined);
    const p = await prepare(dir, m);
    manifestOk = true;
    detail = `${m.name} v${m.version}${p.models?.length ? ` · ${p.models.map((x) => `${x.path} ${x.summary.quantization ?? ""}`).join(", ")}` : ""}`;
    for (const w of p.warnings ?? []) rows.push(["à faire", true, w]);
  } catch (e) {
    detail = e instanceof ManifestError ? e.issues.join("\n      ") : (e as Error).message;
  }
  rows.push(["projet", manifestOk, manifestOk ? detail : detail]);
  title("Diagnostic");
  for (const [k, okay, d] of rows) line(`  ${okay ? "✓" : "✗"} ${k.padEnd(10)} ${d}`);
  if (rows.some(([, okay]) => !okay)) process.exitCode = 1;
  else line(dim("\n  Tout est prêt : aimarket publish"));
}

async function validate(a: Args) {
  const dir = projectDir(a);
  const m = await loadManifest(dir, (a.flags.file as string) || undefined);
  const p = await prepare(dir, m);
  ok(`${MANIFEST_FILE} valide`);
  for (const w of p.warnings ?? []) warn(w);
  kv([
    ["IA", `${m.name} (${m.type})`],
    ["version", m.version],
    ...(m.connector
      ? ([
          ["connecteur", `${m.connector.kind}${m.connector.model ? ` · ${m.connector.model}` : ""}`],
          ["secret", m.connector.secretEnv && p.secret ? `${m.connector.secretEnv} trouvé (jamais affiché)` : "aucun"],
        ] as [string, string][])
      : ([
          ["exécution", `sur le PC de l'acheteur · ${m.local!.runtime}`],
          ["fichiers", (p.localFiles ?? []).map((f) => `${f.path} (${human(f.size)}${f.url ? ", hébergé chez vous" : ""})`).join(", ")],
          ...(p.models ?? []).map((x) => [`  ${x.path}`, [x.summary.architecture, x.summary.quantization, x.summary.contextLength ? `contexte ${x.summary.contextLength}` : null, x.summary.hasChatTemplate ? "modèle de conversation inclus" : "sans modèle de conversation"].filter(Boolean).join(" · ")] as [string, string]),
        ] as [string, string][])),
    ["offres", m.plans.map((x) => (x.kind === "FREE" ? `${x.name} (gratuit)` : `${x.name} (${x.price} ${x.currency})`)).join(", ")],
    ["images", String((m.logo ? 1 : 0) + m.media.length)],
  ]);
  line(dim("  Rien n'a été envoyé. Ensuite : aimarket publish"));
}

interface ProductDetail {
  id: string; slug: string; name: string; status: string; delivery: string; rejectionReason: string | null; activeVersionId: string | null;
  versions: { id: string; version: string; status: string; package: { status: string; reviewNote: string | null; checks: { name: string; status: string; detail: string }[] } | null }[];
  plans: { name: string; kind: string; currency: string; priceAmount: string; interval: string | null; requestQuota: number | null; active: boolean }[];
}

async function status(a: Args) {
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const p = await api.get<ProductDetail>(`/api/v1/studio/products/${productId}`);
  title(p.name);
  kv([
    ["statut", p.status + (p.rejectionReason ? ` — ${p.rejectionReason}` : "")],
    ["version active", p.versions.find((v) => v.id === p.activeVersionId)?.version],
    ["fiche", `${api.base}/p/${p.slug}`],
  ]);
  const latest = p.versions[0];
  if (p.delivery === "LOCAL" && latest?.package) {
    line();
    kv([
      [`paquet ${latest.version}`, packageLabel(latest.package.status) + (latest.package.reviewNote ? ` — ${latest.package.reviewNote}` : "")],
    ]);
    for (const c of latest.package.checks) line(`  ${c.status === "ok" ? "✓" : c.status === "failed" ? "✗" : "·"} ${c.name} ${dim(c.detail)}`);
  }
  line();
  table(["offre", "modèle", "prix", "quota", "état"], p.plans.map((x) => [
    x.name, x.kind, x.kind === "FREE" ? "gratuit" : `${toDecimal(x.priceAmount, x.currency)} ${x.currency}${x.interval === "YEAR" ? "/an" : x.interval === "MONTH" ? "/mois" : ""}`,
    p.delivery === "LOCAL" ? "illimité (local)" : x.requestQuota ?? "crédits", x.active ? "active" : "désactivée",
  ]));
}

interface LocalVersions {
  product: { id: string; name: string; status: string };
  owners: number;
  devices: number;
  versions: {
    id: string; version: string; status: string; active: boolean; createdAt: string; verification: "auto" | "manual" | null;
    package: { id: string; status: string; reviewNote: string | null; decidedBy: "automatic" | "admin" | null; installs: number; checks: { ok: number; warning: number; failed: number; skipped: number } } | null;
  }[];
}

async function versions(a: Args) {
  const api = await client(a);
  const { productId } = await requireProduct(a);
  if (a.pos[0] === "rm") {
    const wanted = a.pos[1];
    if (!wanted) throw new Error("Usage : aimarket versions rm <version>");
    const list = await api.get<LocalVersions>(`/api/v1/studio/products/${productId}/packages`);
    const v = list.versions.find((x) => x.version === wanted);
    if (!v?.package) throw new Error(`Version ${wanted} introuvable (ou sans paquet)`);
    await api.request("DELETE", `/api/v1/studio/packages/${v.package.id}`);
    return ok(`Version ${wanted} supprimée`);
  }
  const list = await api.get<LocalVersions>(`/api/v1/studio/products/${productId}/packages`);
  title(list.product.name);
  kv([["propriétaires", list.owners], ["appareils installés", list.devices]]);
  line();
  table(
    ["version", "état", "décision", "badge", "contrôles", "installations", "date"],
    list.versions.map((v) => [
      `${v.active ? "● " : "  "}${v.version}`,
      v.package ? packageLabel(v.package.status) : v.status,
      v.package?.decidedBy === "automatic" ? "automatique" : v.package?.decidedBy === "admin" ? "administrateur" : "—",
      v.verification === "manual" ? "vert (équipe)" : v.verification === "auto" ? "orange (auto)" : "—",
      v.package ? `${v.package.checks.ok} ok${v.package.checks.warning ? ` · ${v.package.checks.warning} à surveiller` : ""}${v.package.checks.failed ? ` · ${v.package.checks.failed} échec(s)` : ""}` : "—",
      v.package?.installs ?? "—",
      v.createdAt.slice(0, 10),
    ]),
  );
  const held = list.versions.find((v) => v.package?.status === "IN_REVIEW" || v.package?.status === "CHECK_FAILED");
  if (held?.package?.reviewNote) {
    line();
    line(dim(`${held.version} : ${held.package.reviewNote}`));
  }
  line(dim("  ● version distribuée · aimarket rollback <version> pour revenir à une version validée"));
}

async function rollback(a: Args) {
  const version = a.pos[0];
  if (!version) throw new Error("Usage : aimarket rollback <version>");
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const r = await api.post<{ active: string; changed: boolean }>(`/api/v1/studio/products/${productId}/rollback`, { version });
  ok(r.changed ? `Version ${r.active} redistribuée : les apps des acheteurs la reçoivent à leur prochaine synchronisation` : `La version ${r.active} est déjà la version distribuée`);
}

async function products(a: Args) {
  const api = await client(a);
  const list = await api.get<{ slug: string; name: string; status: string; salesCount: number; usersCount: number; activeVersion: { version: string } | null }[]>("/api/v1/studio/products");
  if (!list.length) return line(dim("Aucun produit. Lancez : aimarket init"));
  table(["produit", "slug", "statut", "version", "ventes", "utilisateurs"], list.map((p) => [p.name, p.slug, p.status, p.activeVersion?.version, p.salesCount, p.usersCount]));
}

function printOutput(out: { type: string; text?: string; data?: unknown }) {
  line(out.type === "text" ? (out.text ?? "") : JSON.stringify(out.data, null, 2));
}

async function testCmd(a: Args) {
  const message = a.pos.join(" ").trim();
  if (!message) throw new Error('Usage : aimarket test "votre message"');
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const r = await api.post<{ output: { type: string; text?: string; data?: unknown }; usage: { inputTokens?: number; outputTokens?: number } }>(
    `/api/v1/studio/products/${productId}/test`, { messages: [{ role: "user", content: message }] },
  );
  printOutput(r.output);
  if (r.usage.inputTokens != null) line(dim(`\n${r.usage.inputTokens} jetons en entrée · ${r.usage.outputTokens ?? 0} en sortie · aucun quota consommé (le coût du fournisseur reste à votre charge)`));
}

async function run(a: Args) {
  const [slug, ...rest] = a.pos;
  const message = rest.join(" ").trim();
  if (!slug || !message) throw new Error('Usage : aimarket run <slug> "votre message"');
  const api = await client(a);
  const r = await api.post<{ output: { type: string; text?: string; data?: unknown }; usage: { units: number } }>(`/api/v1/products/${encodeURIComponent(slug)}/run`, { messages: [{ role: "user", content: message }] });
  printOutput(r.output);
  line(dim(`\n${r.usage.units} unité(s) consommée(s)`));
}

async function logs(a: Args) {
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const limit = Number(a.flags.limit ?? 20) || 20;
  const events = await api.get<{ createdAt: string; status: string; units: number; latencyMs: number; errorCode: string | null; isPlayground: boolean }[]>(`/api/v1/studio/products/${productId}/usage?limit=${limit}`);
  if (!events.length) return line(dim("Aucune exécution pour le moment."));
  table(["date", "statut", "unités", "latence", "origine", "erreur"], events.map((e) => [
    new Date(e.createdAt).toLocaleString("fr-FR"), e.status, e.units, `${e.latencyMs} ms`, e.isPlayground ? "test/démo" : "client", e.errorCode,
  ]));
}

async function stats(a: Args) {
  const api = await client(a);
  const days = Number(a.flags.days ?? 30) || 30;
  const s = await api.get<{ salesCount: number; newCustomers: number; activeSubscribers: number; revenue: { currency: string; gross: string; net: string; commissions: string }[]; mrr: { currency: string; mrr: string }[]; usage: Record<string, { count: number }> }>(`/api/v1/studio/analytics?days=${days}`);
  title(`Vos ${days} derniers jours`);
  kv([
    ["ventes", s.salesCount],
    ["nouveaux clients", s.newCustomers],
    ["abonnés actifs", s.activeSubscribers],
    ["exécutions", s.usage.OK?.count ?? 0],
    ["erreurs", s.usage.ERROR?.count ?? 0],
  ]);
  for (const r of s.revenue) {
    line();
    kv([[`brut ${r.currency}`, toDecimal(r.gross, r.currency)], [`net ${r.currency}`, toDecimal(r.net, r.currency)], [`commissions ${r.currency}`, toDecimal(r.commissions, r.currency)]]);
  }
  for (const m of s.mrr) kv([[`revenu mensuel récurrent ${m.currency}`, toDecimal(m.mrr, m.currency)]]);
}

async function submit(a: Args, unpublish = false) {
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const r = await api.post<{ status: string }>(`/api/v1/studio/products/${productId}/${unpublish ? "unpublish" : "submit"}`);
  ok(`Statut : ${r.status}`);
}

async function open(a: Args) {
  const api = await client(a);
  const { productId } = await requireProduct(a);
  const p = await api.get<{ slug: string }>(`/api/v1/studio/products/${productId}`);
  const url = `${api.base}/p/${p.slug}`;
  openBrowser(url);
  line(url);
}

async function whoami(a: Args) {
  const api = await client(a);
  const me = await api.get<{ displayName: string; wallet: string | null; email: string | null; roles: string[] }>("/api/v1/me");
  kv([["compte", me.displayName], ["wallet", me.wallet], ["e-mail", me.email], ["rôles", me.roles.join(", ")], ["serveur", api.base]]);
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.flags.help || a.cmd === "help") return line(HELP);
  switch (a.cmd) {
    case "version": return line(CLI_VERSION);
    case "login": return login(a);
    case "logout": return logout(a);
    case "whoami": return whoami(a);
    case "init": return init(a);
    case "validate": return validate(a);
    case "deploy": {
      const api = await client(a);
      const dir = projectDir(a);
      const m = await loadManifest(dir, (a.flags.file as string) || undefined);
      await deploy(api, m, { dir, submit: Boolean(a.flags.submit), dryRun: Boolean(a.flags["dry-run"]), noWait: Boolean(a.flags["no-wait"]) });
      return;
    }
    case "publish": {
      // validate + deploy --submit en une commande : tout est vérifié sur le PC avant le moindre envoi.
      const api = await client(a);
      const dir = projectDir(a);
      const m = await loadManifest(dir, (a.flags.file as string) || undefined);
      await deploy(api, m, { dir, submit: true, dryRun: false, noWait: Boolean(a.flags["no-wait"]) });
      return;
    }
    case "doctor": return doctor(a);
    case "status": return status(a);
    case "versions": return versions(a);
    case "rollback": return rollback(a);
    case "products": return products(a);
    case "test": return testCmd(a);
    case "run": return run(a);
    case "logs": return logs(a);
    case "stats": return stats(a);
    case "submit": return submit(a);
    case "unpublish": return submit(a, true);
    case "open": return open(a);
    default:
      warn(`Commande inconnue : ${a.cmd}`);
      line(HELP);
      process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  if (e instanceof ManifestError) {
    warn(`${e.issues.length} problème(s) à corriger dans ${MANIFEST_FILE} (rien n'a été envoyé) :`);
    e.issues.forEach((i, n) => process.stderr.write(`\n  ${n + 1}. ${i}\n`));
    process.stderr.write("\n  Corrigez, puis relancez la même commande. Aide sur chaque champ : ouvrez aimarket.json dans VS Code, ou aimarket doctor.\n");
  } else {
    warn(describe(e));
  }
  process.exitCode = 1;
});
