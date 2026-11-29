import { app } from "electron";
import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { deploy } from "../../../cli/src/deploy";
import { parseManifest } from "../../../cli/src/manifest";
import type { Reporter } from "../../../cli/src/report";
import { api } from "./session";
import { listPersonal } from "./personal";
import type { PublishForm } from "../shared/ipc";

const slug = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ia";

async function listFiles(root: string, rel = ""): Promise<{ path: string; src: string }[]> {
  const out: { path: string; src: string }[] = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, r)));
    else if (entry.isFile()) out.push({ path: r, src: path.join(root, ...r.split("/")) });
  }
  return out;
}

export async function publish(form: PublishForm, report: Reporter) {
  const dir = path.join(app.getPath("userData"), "projects", slug(form.name));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "README.md"), form.description, "utf8");
  if (form.systemPrompt) await writeFile(path.join(dir, "prompt.md"), form.systemPrompt, "utf8");

  const card = form.card?.license?.trim()
    ? Object.fromEntries(Object.entries({ ...form.card, languages: form.card.languages?.filter(Boolean) }).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)))
    : undefined;
  const starters = form.starters?.map((x) => x.trim()).filter(Boolean);
  let local: Record<string, unknown>;
  if (form.runtime === "llama.cpp") {
    const variants = form.variants ?? [];
    if (!variants.length) throw new Error("model_missing");
    for (const v of variants) if (!(await stat(v.path).catch(() => null))?.isFile()) throw new Error("model_missing");
    let jsonSchema: Record<string, unknown> | undefined;
    if (form.jsonSchema?.trim()) {
      try {
        jsonSchema = JSON.parse(form.jsonSchema) as Record<string, unknown>;
      } catch {
        throw new Error("json_schema_invalid");
      }
    }
    const g = form.generation ?? {};
    const config = Object.fromEntries(
      Object.entries({
        contextSize: form.contextSize,
        systemPrompt: form.systemPrompt ? "file:prompt.md" : undefined,
        temperature: g.temperature, topP: g.topP, topK: g.topK, minP: g.minP, repeatPenalty: g.repeatPenalty, maxTokens: g.maxTokens, seed: g.seed,
        stop: g.stop?.length ? g.stop : undefined,
        userAdjustable: form.userAdjustable?.length ? form.userAdjustable : undefined,
        presets: form.presets?.filter((p) => p.label.trim() && p.systemPrompt.trim()).length ? form.presets.filter((p) => p.label.trim() && p.systemPrompt.trim()) : undefined,
        starters: starters?.length ? starters : undefined,
        jsonSchema,
        minVramGb: form.minVramGb || undefined,
      }).filter(([, v]) => v !== undefined),
    );
    const personal = listPersonal();
    const originOf = (p: string) => personal.find((m) => path.resolve(m.path) === path.resolve(p))?.origin;
    const withSource = variants.map((v) => ({ v, source: v.fromSource !== false ? originOf(v.path) : undefined }));
    local = {
      runtime: "llama.cpp",
      ...(variants.length === 1 && !withSource[0]!.source
        ? { model: variants[0]!.path }
        : { variants: withSource.map(({ v, source }) => ({ src: v.path, label: v.label.trim() || path.basename(v.path, ".gguf"), ...(source ? { source } : {}) })) }),
      ...(form.hostingBaseUrl ? { hosting: { baseUrl: form.hostingBaseUrl } } : {}),
      ...(card ? { card } : {}),
      config,
    };
  } else {
    if (!form.folder) throw new Error("folder_missing");
    const files = await listFiles(form.folder);
    if (files.length > 50) throw new Error("too_many_files");
    local = {
      runtime: "web",
      files,
      ...(form.hostingBaseUrl ? { hosting: { baseUrl: form.hostingBaseUrl } } : {}),
      ...(card ? { card } : {}),
      config: { entry: form.entry ?? "index.js", input: form.input ?? "text", output: form.output ?? "text", ...(starters?.length ? { starters } : {}), ...(form.minVramGb ? { minVramGb: form.minVramGb } : {}) },
    };
  }

  const raw = {
    name: form.name,
    tagline: form.tagline,
    description: "file:README.md",
    type: form.type,
    ...(form.store ? { store: form.store } : {}),
    local,
    version: form.version,
    ...(form.changelog ? { changelog: form.changelog } : {}),
    plans: form.plans.map((p) => ({ name: p.name, kind: p.kind, currency: p.currency ?? "USDC", ...(p.kind === "FREE" ? {} : { price: p.price }), ...(p.kind === "SUBSCRIPTION" ? { interval: p.interval ?? "MONTH" } : {}) })),
  };
  await writeFile(path.join(dir, "aimarket.json"), `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  const manifest = parseManifest(raw);
  return deploy(api(), manifest, { dir, submit: form.submit, dryRun: false }, report);
}

export async function copyInto(dir: string, file: string) {
  const target = path.join(dir, path.basename(file));
  await copyFile(file, target);
  return target;
}
