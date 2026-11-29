import { spawn } from "node:child_process";
import path from "node:path";
import type { CheckResult } from "./checks";

/**
 * Vérification approfondie d'un modèle GGUF par le vrai moteur llama.cpp (scripts/verify-model.mjs),
 * dans un processus séparé : environnement sans aucun secret, délai maximal, arrêt forcé au-delà.
 * Un plantage du moteur sur ce fichier est un refus (il ferait aussi planter l'app des acheteurs) ;
 * un délai dépassé ou un moteur absent met le paquet en attente d'un administrateur.
 */

export interface ModelVerifyRequest {
  modelPath: string;
  contextSize?: number;
  systemPrompt?: string;
  prompt: string;
  jsonSchema?: unknown;
  maxLoadBytes: number;
  timeoutMs: number;
}

export interface ModelVerifyInfo {
  architecture?: string | null;
  name?: string | null;
  license?: string | null;
  baseModel?: string | null;
  languages?: string[] | null;
  hasChatTemplate?: boolean;
  trainContextSize?: number | null;
  minRamGb?: number;
  minVramGb?: number;
  typeDescription?: string;
  tokensPerSecond?: number | null;
  chatWrapper?: string | null;
  sample?: string;
  sizeBytes?: number;
}

export interface ModelVerifyOutput {
  checks: CheckResult[];
  info: ModelVerifyInfo;
}

export type ModelVerifier = (req: ModelVerifyRequest) => Promise<ModelVerifyOutput>;

/** Variables transmises au processus de vérification : de quoi trouver Node et les pilotes, rien d'autre. */
const SAFE_ENV = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "LANG", "REVIEW_GPU", "VULKAN_SDK", "CUDA_PATH", "LD_LIBRARY_PATH"];

export function verifierEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of SAFE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  return env;
}

export const runModelVerifier: ModelVerifier = (req) =>
  new Promise((resolve) => {
    const script = path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "verify-model.mjs");
    const child = spawn(process.execPath, [script], { cwd: process.cwd(), env: verifierEnv() as unknown as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, req.timeoutMs);
    child.stdout.on("data", (d) => {
      if (out.length < 4 * 1024 * 1024) out += d;
    });
    child.stderr.on("data", (d) => {
      err = (err + d).slice(-4000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ checks: [{ name: "model:engine", status: "skipped", detail: `Configuration requise : vérificateur impossible à lancer (${e.message})`, hold: true }], info: {} });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const line = out.split("\n").reverse().find((l) => l.startsWith("@@RESULT "));
      if (line) {
        try {
          const parsed = JSON.parse(line.slice(9)) as ModelVerifyOutput;
          return resolve(parsed);
        } catch {
          /* sortie illisible : traitée comme un arrêt */
        }
      }
      if (timedOut) {
        return resolve({ checks: [{ name: "model:verify", status: "skipped", detail: `vérification plus longue que le délai du serveur (${Math.round(req.timeoutMs / 60_000)} min)`, hold: true }], info: {} });
      }
      const last = err.trim().split("\n").filter(Boolean).slice(-2).join(" ; ").slice(0, 300);
      resolve({ checks: [{ name: "model:verify", status: "failed", detail: `le moteur llama.cpp s'est arrêté en lisant ce modèle (code ${code ?? signal})${last ? ` : ${last}` : ""}` }], info: {} });
    });
    child.stdin.end(JSON.stringify(req));
  });

/** Délai accordé selon la taille du fichier : 5 min + 3 min par Go, 90 min au plus. */
export function verifyTimeoutMs(sizeBytes: number) {
  return Math.min(90, 5 + 3 * Math.ceil(sizeBytes / 2 ** 30)) * 60_000;
}
