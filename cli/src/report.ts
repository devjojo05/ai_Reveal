import { bold, dim, line, ok, step, warn } from "./ui";

/**
 * Comptes rendus d'un déploiement : affichés dans le terminal par la CLI, ou transmis à
 * l'interface par l'app de bureau (même code de publication, deux présentations).
 */
export interface Reporter {
  step(message: string): void;
  ok(message: string): void;
  warn(message: string): void;
  progress(label: string, done: number, total: number): void;
  summary(s: { name: string; status: string; packageStatus: string | null; url: string; studio: string; submitHint: boolean }): void;
}

const human = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} Go` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

const PACKAGE_LABEL: Record<string, string> = {
  UPLOADING: "envoi en cours",
  CHECKING: "vérification automatique en cours",
  CHECK_FAILED: "refusé par la vérification automatique",
  IN_REVIEW: "en attente d'un administrateur",
  APPROVED: "validé et signé (distribué)",
  REJECTED: "refusé",
  REVOKED: "retiré",
};
export const packageLabel = (s: string) => PACKAGE_LABEL[s] ?? s;

let lastProgress = { label: "", at: 0, pct: -1 };

export const consoleReporter: Reporter = {
  step,
  ok,
  warn,
  progress(label, done, total) {
    const pct = total ? Math.floor((done / total) * 100) : 100;
    const text = `  ${label}  ${String(pct).padStart(3)} %  ${dim(`${human(done)} / ${human(total)}`)}`;
    if (process.stdout.isTTY) {
      process.stdout.write(`\r${text}\x1b[K`);
      if (done >= total) process.stdout.write("\n");
      return;
    }
    // Hors terminal (CI) : une ligne tous les 10 %.
    if (label !== lastProgress.label || pct >= lastProgress.pct + 10 || done >= total) {
      line(text);
      lastProgress = { label, at: Date.now(), pct };
    }
  },
  summary(s) {
    line();
    ok(`${s.name} déployé`);
    line(`  ${dim("statut")}   ${s.status}`);
    if (s.packageStatus) line(`  ${dim("paquet")}   ${packageLabel(s.packageStatus)}`);
    line(`  ${dim("fiche")}    ${s.url}`);
    if (s.submitHint) line(`  ${dim("ensuite")}  aimarket deploy --submit   (publication)`);
    if (s.packageStatus === "IN_REVIEW") line(dim(`  Un contrôle n'a pas pu être fait automatiquement : un administrateur décidera. Suivi : ${bold("aimarket status")}`));
    if (s.packageStatus === "CHECKING") line(dim(`  Vérification automatique en cours (modèle chargé et testé pour de vrai). Suivi : ${bold("aimarket status")}`));
  },
};
