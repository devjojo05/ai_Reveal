import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink, FileBox, ShieldCheck, Upload } from "lucide-react";
import type { Nav } from "../App";
import { call, copy, num } from "../lib";
import { Badge, Button, Card, FounderBadge, PageTitle, VerificationBadge } from "../ui";
import { FitBadge, fitText, type Fit } from "../compat";
import { useToast } from "../toast";
import { t } from "../i18n";

const SECTIONS = (): [string, string][] => [
  ["facons", t("Pour vous ou pour les autres", "For you or for others")],
  ["trouver", t("1. Trouver un modèle", "1. Find a model")],
  ["essayer", t("2. L'essayer chez vous", "2. Try it at home")],
  ["publier", t("3. Le publier", "3. Publish it")],
  ["verification", t("4. Ce que la plateforme vérifie", "4. What the platform checks")],
  ["badges", t("Les badges", "The badges")],
  ["refus", t("5. Corriger un refus", "5. Fix a rejection")],
  ["versions", t("6. Mettre à jour", "6. Update")],
  ["web", t("7. Un modèle en code (JS / WASM)", "7. A code model (JS / WASM)")],
  ["faq", t("Questions fréquentes", "FAQ")],
  ["cli", t("Développeurs : ligne de commande", "Developers: command line")],
];

const SIZES: { model: string; q: string; gb: number }[] = [
  { model: "1 – 3 B (Qwen2.5 1.5B, Llama 3.2 3B)", q: "Q4_K_M", gb: 2.5 },
  { model: "7 – 8 B (Mistral 7B, Llama 3.1 8B, Qwen2.5 7B)", q: "Q4_K_M", gb: 5.5 },
  { model: "7 – 8 B", q: "Q8_0", gb: 9 },
  { model: "12 – 14 B (Mistral Nemo, Qwen2.5 14B)", q: "Q4_K_M", gb: 9.5 },
  { model: "24 – 32 B (Mistral Small, Qwen2.5 32B)", q: "Q4_K_M", gb: 20 },
  { model: "70 B (Llama 3.3 70B)", q: "Q4_K_M", gb: 43 },
];

function Code({ children }: { children: string }) {
  const toast = useToast();
  return (
    <div className="group relative">
      <pre className="selectable overflow-x-auto border border-foreground bg-muted p-4 font-mono text-xs leading-relaxed">{children}</pre>
      <button
        className="absolute right-2 top-2 flex items-center gap-1 border border-foreground bg-background px-2 py-1 text-xs opacity-0 transition group-hover:opacity-100"
        onClick={async () => {
          await copy(children);
          toast(t("Copié.", "Copied."), "success");
        }}
      >
        <Copy className="size-3" aria-hidden /> {t("Copier", "Copy")}
      </button>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={`guide-${id}`} className="scroll-mt-6">
      <h2 className="mb-3 text-lg font-semibold tracking-tight">{title}</h2>
      <div className="flex flex-col gap-3 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-3">
    <span className="grid size-6 shrink-0 place-items-center bg-foreground text-xs font-semibold text-background">{n}</span>
    <div className="flex-1">{children}</div>
  </li>
);

export function Guide({ nav, section }: { nav: Nav; section?: string }) {
  const [current, setCurrent] = useState<string>(section ?? "facons");
  const vram = nav.info.gpu?.vramGb ?? null;
  const ram = nav.info.ramGb;
  const sections = SECTIONS();
  const title = (id: string) => sections.find(([k]) => k === id)![1];

  useEffect(() => {
    if (section) document.getElementById(`guide-${section}`)?.scrollIntoView({ behavior: "smooth" });
  }, [section]);

  const go = (id: string) => {
    setCurrent(id);
    document.getElementById(`guide-${id}`)?.scrollIntoView({ behavior: "smooth" });
  };
  const fits = (gb: number) => (vram && gb <= vram * 0.9 ? t("sur la carte graphique", "on the graphics card") : gb <= ram * 0.7 ? t("en mémoire (plus lent)", "in memory (slower)") : null);
  const GB = t("Go", "GB");

  return (
    <div className="fade-in">
      <PageTitle title={t("Guide : ajouter une IA", "Guide: add an AI")} subtitle={t("De zéro à une IA publiée, vérifiée et signée : tout se fait depuis ce PC, en quelques minutes.", "From zero to a published, verified and signed AI: everything happens on this PC, in a few minutes.")} />
      <div className="grid grid-cols-[200px_1fr] gap-10">
        <nav className="sticky top-0 flex h-fit flex-col gap-1 text-sm">
          {sections.map(([id, label]) => (
            <button key={id} onClick={() => go(id)} className={`px-2 py-1.5 text-left ${current === id ? "bg-foreground text-background" : "hover:bg-muted"}`}>
              {label}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 flex-col gap-12">
          <Section id="facons" title={title("facons")}>
            <p>{t("Tout passe par l'onglet Publier : un fichier, un dossier, une archive .zip ou un lien Hugging Face. L'app reconnaît ce que c'est, puis vous choisissez.", "Everything goes through the Publish tab: a file, a folder, a .zip archive or a Hugging Face link. The app recognises what it is, then you choose.")}</p>
            <div className="grid grid-cols-2 gap-3">
              <Card className="p-4">
                <p className="font-medium">{t("Pour vous seul", "Just for you")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("« Utiliser sur ce PC » : le modèle rejoint « Mes modèles ». Rien n'est publié ni envoyé.", "\"Use on this PC\": the model goes to \"My models\". Nothing is published or sent.")}</p>
                <Button size="sm" variant="outline" className="mt-3" onClick={() => nav.go({ name: "add" })}><FileBox className="size-3.5" aria-hidden /> {t("Ajouter", "Add")}</Button>
              </Card>
              <Card className="p-4">
                <p className="font-medium">{t("Pour les autres", "For others")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("« Publier » : une fiche, un prix (ou gratuit), et la plateforme le teste avant de le mettre en ligne.", "\"Publish\": a listing, a price (or free), and the platform tests it before putting it online.")}</p>
                <Button size="sm" variant="outline" className="mt-3" onClick={() => nav.go({ name: "creator" })}><Upload className="size-3.5" aria-hidden /> {t("Devenir créateur", "Become a creator")}</Button>
              </Card>
            </div>
            <p className="text-xs text-muted-foreground">{t("Développeurs : une ligne de commande existe aussi, elle est facultative.", "Developers: there is also a command line, it's optional.")} <button className="underline underline-offset-2" onClick={() => go("cli")}>{t("Voir", "See")}</button></p>
          </Section>

          <Section id="trouver" title={title("trouver")}>
            <p>{t("L'app exécute les modèles de texte au format GGUF (moteur llama.cpp). On en trouve des milliers sur Hugging Face : cherchez le nom du modèle suivi de « GGUF ».", "The app runs text models in GGUF format (llama.cpp engine). There are thousands on Hugging Face: search for the model name followed by \"GGUF\".")}</p>
            <div><Button size="sm" variant="outline" onClick={() => call("app:open", { url: "https://huggingface.co/models?library=gguf&sort=trending" })}><ExternalLink className="size-3.5" aria-hidden /> {t("Modèles GGUF sur Hugging Face", "GGUF models on Hugging Face")}</Button></div>
            <p>
              {t("Un même modèle existe en plusieurs quantifications : Q4_K_M est le bon compromis (léger, de bonne qualité) ; Q5_K_M ou Q8_0 sont plus précis mais plus lourds. Ce que votre PC peut faire tourner", "The same model comes in several quantizations: Q4_K_M is the right trade-off (light, good quality); Q5_K_M or Q8_0 are more precise but heavier. What your PC can run")}{" "}
              ({vram ? `${num(vram)} ${GB} ${t("de mémoire vidéo", "of video memory")}` : t("pas de carte graphique détectée", "no graphics card detected")}, {num(ram)} {GB} {t("de mémoire", "of memory")}) :
            </p>
            <table className="w-full border border-foreground text-xs">
              <thead className="bg-muted text-left"><tr><th className="p-2">{t("Modèle", "Model")}</th><th className="p-2">{t("Quantification", "Quantization")}</th><th className="p-2">{t("Taille environ", "Approx. size")}</th><th className="p-2">{t("Sur ce PC", "On this PC")}</th></tr></thead>
              <tbody>
                {SIZES.map((s) => (
                  <tr key={s.model + s.q} className="border-t border-line-soft">
                    <td className="p-2">{s.model}</td><td className="p-2 font-mono">{s.q}</td><td className="p-2">{num(s.gb)} {GB}</td>
                    <td className="p-2">{fits(s.gb) ? <span className="flex items-center gap-1"><Check className="size-3.5" aria-hidden /> {fits(s.gb)}</span> : <span className="text-muted-foreground">{t("trop gros", "too big")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>{t("Vérifiez la licence sur la page du modèle (onglet « Model card ») : Apache 2.0 et MIT permettent la vente ; une licence « NC » (non commerciale) ou « research only » interdit les offres payantes, et la vérification automatique refuse alors la publication payante.", "Check the licence on the model page (\"Model card\" tab): Apache 2.0 and MIT allow selling; an \"NC\" (non-commercial) or \"research only\" licence forbids paid plans, and automatic verification then rejects a paid publication.")}</p>
            <p className="text-muted-foreground">{t("Le plus simple : collez l'adresse de la page Hugging Face dans l'onglet Ajouter. L'app liste les fichiers, indique celui qui convient à ce PC et vérifie son empreinte au téléchargement.", "The easiest: paste the Hugging Face page address into the Add tab. The app lists the files, points out the one for this PC and checks its fingerprint while downloading.")}</p>
            <p className="text-muted-foreground">{t("Les fichiers .safetensors ou .bin sont les fichiers d'origine : l'app ne les lit pas, il faut la version GGUF du même modèle.", ".safetensors or .bin files are the original files: the app doesn't read them, you need the GGUF version of the same model.")}</p>
          </Section>

          <Section id="essayer" title={title("essayer")}>
            <ol className="flex flex-col gap-3">
              <Step n={1}>{t("Glissez le fichier n'importe où dans la fenêtre, ou onglet Ajouter → « Choisir un fichier ».", "Drop the file anywhere into the window, or Add tab → \"Choose a file\".")}</Step>
              <Step n={2}>{t("Pas encore téléchargé ? Collez l'adresse de la page Hugging Face, puis « Télécharger » sur le fichier conseillé.", "Not downloaded yet? Paste the Hugging Face page address, then \"Download\" on the suggested file.")}</Step>
              <Step n={3}>{t("« Utiliser sur ce PC » : la conversation s'ouvre, avec tous les réglages (température, longueur, instructions…). Rien ne part sur Internet.", "\"Use on this PC\": the conversation opens, with every setting (temperature, length, instructions…). Nothing goes online.")}</Step>
            </ol>
            <p className="text-muted-foreground">{t("Un modèle personnel n'est pas vérifié par la plateforme : l'app l'indique. Il n'est visible que par vous.", "A personal model is not verified by the platform: the app says so. Only you can see it.")}</p>
          </Section>

          <Section id="publier" title={title("publier")}>
            <ol className="flex flex-col gap-3">
              <Step n={1}>{t("Ce que vous publiez : un fichier, un dossier ou une archive (glissez-les sur la page Publier). Plusieurs tailles du même modèle : chaque acheteur reçoit celle qui convient à son PC.", "What you publish: a file, a folder or an archive (drop them onto the Publish page). Several sizes of the same model: each buyer gets the one that suits their PC.")}</Step>
              <Step n={2}>{t("La fiche : nom, accroche, description, instructions, suggestions de départ, licence.", "The listing: name, tagline, description, instructions, starter suggestions, licence.")}</Step>
              <Step n={3}>{t("« Essayer » à côté d'un fichier : le modèle se charge sur votre PC avec exactement ces réglages. Ajustez jusqu'à ce que ce soit bien.", "\"Try\" next to a file: the model loads on your PC with exactly these settings. Adjust until it feels right.")}</Step>
              <Step n={4}>{t("Les offres : gratuite, achat unique ou abonnement, en USDC ou SOL. Une offre payante demande un wallet de réception.", "The plans: free, one-time or subscription, in USDC or SOL. A paid plan needs a payout wallet.")}</Step>
              <Step n={5}>{t("Facultatif, dans « Options avancées » : modes, réglages de génération, réglages laissés à l'utilisateur, réponses JSON, fiche du modèle détaillée, hébergement chez vous.", "Optional, in \"Advanced options\": modes, generation settings, settings left to the user, JSON answers, detailed model card, self-hosting.")}</Step>
              <Step n={6}>{t("« Chiffrer et publier » : le modèle est chiffré sur votre PC, envoyé avec reprise en cas de coupure, puis vérifié automatiquement. Ce qui manque est indiqué au-dessus du bouton.", "\"Encrypt and publish\": the model is encrypted on your PC, uploaded with resume if interrupted, then verified automatically. Anything missing is shown above the button.")}</Step>
            </ol>
            <div><Button size="sm" onClick={() => nav.go({ name: "publish" })}><Upload className="size-3.5" aria-hidden /> {t("Ouvrir Publier", "Open Publish")}</Button></div>
          </Section>

          <Section id="verification" title={title("verification")}>
            <p>{t("Aucune attente : dès l'envoi terminé, la plateforme contrôle votre version, généralement en moins d'une minute.", "No waiting: as soon as the upload ends, the platform checks your version, usually in under a minute.")}</p>
            <ul className="flex flex-col gap-2">
              {[
                [t("Intégrité", "Integrity"), t("chaque fichier relu et déchiffré, empreintes comparées", "every file re-read and decrypted, fingerprints compared")],
                [t("Modèle", "Model"), t("chargé par le vrai moteur llama.cpp, chaque tenseur validé, tokeniseur testé, vraie génération avec vos instructions, mémoire mesurée pour chaque variante", "loaded by the real llama.cpp engine, every tensor validated, tokenizer tested, real generation with your instructions, memory measured for each variant")],
                [t("Code (IA web)", "Code (web AI)"), t("antivirus, puis exécution dans un navigateur sans réseau : la moindre tentative de connexion vaut refus", "antivirus, then execution in a browser with no network: any connection attempt means rejection")],
                [t("Contenu", "Content"), t("fiche, instructions, modes et suggestions relus (logiciels malveillants, arnaques, demande de phrase de récupération, clé secrète oubliée…)", "listing, instructions, modes and suggestions reviewed (malware, scams, recovery-phrase requests, forgotten secret keys…)")],
                [t("Licence", "Licence"), t("comparée à vos offres", "compared with your plans")],
              ].map(([a, b]) => (
                <li key={a} className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong>{a}</strong> : {b}.</span></li>
              ))}
            </ul>
            <p>
              {t("Tout est bon : la version est signée et publiée avec le badge", "All good: the version is signed and published with the badge")} <VerificationBadge level="auto" />.{" "}
              {t("L'équipe peut ensuite l'examiner : badge", "The team can then review it: badge")} <VerificationBadge level="manual" /> <button className="underline underline-offset-2" onClick={() => go("badges")}>{t("ce que veulent dire les badges", "what the badges mean")}</button>.{" "}
              {t("Si un contrôle ne peut pas se faire sur le serveur (modèle de plus de 16 Go par exemple), la version attend un administrateur.", "If a check cannot run on the server (a model over 16 GB for example), the version waits for an admin.")}
            </p>
          </Section>

          <Section id="badges" title={title("badges")}>
            <p>{t("Ces petites étiquettes apparaissent sur les cartes du catalogue, les fiches et la bibliothèque.", "These small labels appear on catalog cards, listings and in the library.")}</p>
            <dl className="flex flex-col gap-4">
              {([
                [<VerificationBadge key="a" level="auto" />, t("Contrôlée par la plateforme avant sa mise en ligne : modèle réellement chargé et testé, code exécuté sans accès au réseau, fiche et licence relues. Toutes les IA du catalogue ont au moins ce badge.", "Checked by the platform before going online: model really loaded and tested, code run with no network access, listing and licence reviewed. Every AI in the catalog has at least this badge.")],
                [<VerificationBadge key="m" level="manual" />, t("La coche bleue : en plus du contrôle automatique, un membre de l'équipe a examiné cette version à la main (essai, fiche, licence, créateur). Une nouvelle version repart en orange jusqu'au prochain examen.", "The blue check: on top of the automatic check, a team member reviewed this version by hand (trial, listing, licence, creator). A new version goes back to orange until the next review.")],
                [<FounderBadge key="f" />, t("Un des premiers créateurs d'ai_Reveal (programme créateur, 100 places).", "One of ai_Reveal's first creators (creator program, 100 seats).")],
                [<Badge key="d" tone="dashed">{t("Démonstration", "Demo")}</Badge>, t("Une IA d'exemple publiée par l'équipe pour essayer l'app.", "A sample AI published by the team to try the app.")],
              ] as const).map(([badge, text], i) => (
                <div key={i} className="grid grid-cols-[190px_1fr] items-start gap-3">
                  <dt>{badge}</dt>
                  <dd className="text-muted-foreground">{text}</dd>
                </div>
              ))}
              {(["gpu", "cpu", "tight", "too_big"] as Fit[]).map((f) => (
                <div key={f} className="grid grid-cols-[190px_1fr] items-start gap-3">
                  <dt><FitBadge fit={f} /></dt>
                  <dd className="text-muted-foreground">{fitText(f).long} {t("Calculé avec la mémoire de ce PC.", "Worked out from this PC's memory.")}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="refus" title={title("refus")}>
            <p>{t("Le détail de chaque contrôle s'affiche à la fin de la publication (et dans « Vos IA » → Versions). Une version refusée se renvoie sous le même numéro après correction.", "Every check's details are shown at the end of publishing (and in \"Your AIs\" → Versions). A rejected version can be resent under the same number once fixed.")}</p>
            <table className="w-full border border-foreground text-xs">
              <thead className="bg-muted text-left"><tr><th className="p-2">{t("Message", "Message")}</th><th className="p-2">{t("Que faire", "What to do")}</th></tr></thead>
              <tbody>
                {[
                  ["model:load — found tensors with invalid data", t("Fichier corrompu : retéléchargez-le ou reconvertissez le modèle.", "Corrupted file: download it again or reconvert the model.")],
                  ["model:load — not within the file bounds", t("Fichier incomplet (téléchargement interrompu) : retéléchargez-le.", "Incomplete file (interrupted download): download it again.")],
                  ["model:generate", t("Le modèle ne produit pas de texte valide : essayez une autre quantification.", "The model does not produce valid text: try another quantization.")],
                  ["model:json_schema", t("Simplifiez le schéma JSON ou indiquez-le dans les instructions.", "Simplify the JSON schema or describe it in the instructions.")],
                  ["sandbox:network", t("Votre code appelle Internet : intégrez les fichiers dans le paquet (ctx.fileUrl).", "Your code calls the Internet: include the files in the package (ctx.fileUrl).")],
                  ["policy:license", t("Licence non commerciale : proposez une offre gratuite, ou choisissez un modèle sous licence commerciale.", "Non-commercial licence: offer a free plan, or choose a model with a commercial licence.")],
                  ["policy:rules", t("Retirez le passage signalé de la fiche ou des instructions.", "Remove the flagged passage from the listing or instructions.")],
                  ["integrity", t("Hébergé chez vous : le fichier publié n'est pas celui chiffré par l'app ; republiez le .aimenc indiqué.", "Self-hosted: the published file is not the one encrypted by the app; publish the listed .aimenc again.")],
                ].map(([m, f]) => (
                  <tr key={m} className="border-t border-line-soft"><td className="p-2 font-mono">{m}</td><td className="p-2">{f}</td></tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section id="versions" title={title("versions")}>
            <p>{t("Gardez le même nom et augmentez le numéro de version (1.0.0 → 1.1.0). La nouvelle version est vérifiée, puis remplace l'ancienne chez les acheteurs à leur prochaine synchronisation. Un problème ? « Vos IA » → Versions → « Redistribuer cette version » sur une version précédente.", "Keep the same name and increase the version number (1.0.0 → 1.1.0). The new version is verified, then replaces the old one for buyers at their next sync. A problem? \"Your AIs\" → Versions → \"Redistribute this version\" on a previous version.")}</p>
          </Section>

          <Section id="web" title={title("web")}>
            <p>{t("Pour la vision, l'audio, les images… (transformers.js, onnxruntime-web, WebGPU) : votre code tourne dans un bac à sable sans réseau. Il exporte run (et load si besoin) :", "For vision, audio, images… (transformers.js, onnxruntime-web, WebGPU): your code runs in a sandbox with no network. It exports run (and load if needed):")}</p>
            <Code>{`// index.js
let weights;
export async function load(ctx) {
  ctx.progress(0.2, "Loading weights…");
  weights = await (await fetch(ctx.fileUrl("weights.bin"))).arrayBuffer();
}
export async function run(input, ctx) {
  return { type: "text", text: String(input).toUpperCase() };
  // { type: "image", dataUrl }, { type: "audio", dataUrl }, { type: "json", data }
}`}</Code>
            <p>{t("Publier → « Un dossier » : l'app reconnaît le code (index.js, main.js ou le « main » de package.json). Les fichiers sont lus avec ctx.fileUrl(), sans adresse Internet.", "Publish → \"A folder\": the app recognises the code (index.js, main.js or package.json's \"main\"). Files are read with ctx.fileUrl(), with no Internet address.")}</p>
          </Section>

          <Section id="faq" title={title("faq")}>
            {[
              [t("Mon modèle est-il protégé ?", "Is my model protected?"), t("Il est chiffré sur votre PC avant l'envoi, reste chiffré chez les acheteurs et n'est déchiffré que pendant l'utilisation. La protection est dissuasive, pas inviolable.", "It is encrypted on your PC before upload, stays encrypted on buyers' PCs and is only decrypted while in use. The protection is a deterrent, not unbreakable.")],
              [t("Combien de temps prend la vérification ?", "How long does verification take?"), t("Quelques secondes à quelques minutes selon la taille : le modèle est réellement chargé et testé.", "A few seconds to a few minutes depending on size: the model is really loaded and tested.")],
              [t("Puis-je publier un modèle d'image ou de parole ?", "Can I publish an image or speech model?"), t("Oui, en IA « web » (JS / WASM). Les moteurs natifs dédiés ne sont pas encore intégrés.", "Yes, as a \"web\" AI (JS / WASM). Dedicated native engines are not built in yet.")],
              [t("Faut-il une carte graphique ?", "Do I need a graphics card?"), t("Non : le moteur fonctionne aussi sur le processeur, plus lentement. L'app conseille la variante adaptée à chaque PC.", "No: the engine also runs on the processor, more slowly. The app recommends the right variant for each PC.")],
              [t("Mon PC est perdu ou revendu ?", "My PC was lost or sold?"), t("Depuis un autre appareil : Réglages → Appareils du compte → Retirer. Sur le PC lui-même : Réglages → Effacer toutes les données.", "From another device: Settings → Account devices → Remove. On the PC itself: Settings → Erase all data.")],
            ].map(([q, a]) => (
              <details key={q} className="border border-foreground p-3">
                <summary className="cursor-pointer font-medium">{q}</summary>
                <p className="mt-2 text-muted-foreground">{a}</p>
              </details>
            ))}
          </Section>

          <Section id="cli" title={title("cli")}>
            <p>{t("Cinq commandes, dans l'ordre, depuis le dossier qui contient votre fichier .gguf (PowerShell sous Windows). Prérequis : Node.js 20 ou plus (nodejs.org).", "Five commands, in order, from the folder that contains your .gguf file (PowerShell on Windows). Requirement: Node.js 20 or later (nodejs.org).")}</p>
            <ol className="flex flex-col gap-4">
              <Step n={1}>
                <p className="mb-2">{t("Télécharger la CLI (un seul fichier) dans ce dossier :", "Download the CLI (a single file) into this folder:")}</p>
                <Code>{`cd C:\\chemin\\vers\\mon-modele
Invoke-WebRequest ${nav.info.serverUrl}/cli/aimarket.mjs -OutFile aimarket.mjs`}</Code>
              </Step>
              <Step n={2}>
                <p className="mb-2">{t("Se connecter : une page s'ouvre, signez avec votre wallet, vérifiez le code, autorisez.", "Sign in: a page opens, sign with your wallet, check the code, approve.")}</p>
                <Code>{`node aimarket.mjs login`}</Code>
              </Step>
              <Step n={3}>
                <p className="mb-2">{t("Créer le projet à partir du fichier : le nom, la licence et le contexte sont lus dans le .gguf. Ajoutez --price pour vendre (en USDC), sinon l'IA est gratuite.", "Create the project from the file: name, licence and context are read from the .gguf. Add --price to sell (in USDC), otherwise the AI is free.")}</p>
                <Code>{`node aimarket.mjs init --local mon-modele-Q4_K_M.gguf --price 4.90`}</Code>
                <p className="mt-2 text-muted-foreground">{t("Trois fichiers sont créés : aimarket.json (la fiche et les réglages), README.md (la description vue par les acheteurs) et prompt.md (les instructions du modèle). Relisez-les ; dans VS Code, chaque champ d'aimarket.json est expliqué au survol.", "Three files are created: aimarket.json (listing and settings), README.md (the description buyers see) and prompt.md (the model's instructions). Review them; in VS Code, every field of aimarket.json is explained on hover.")}</p>
              </Step>
              <Step n={4}>
                <p className="mb-2">{t("Vérifier sur votre PC, sans rien envoyer (fichier GGUF, licence, champs, espace disque) :", "Check on your PC, without sending anything (GGUF file, licence, fields, disk space):")}</p>
                <Code>{`node aimarket.mjs validate     # ${t("ou : node aimarket.mjs doctor (diagnostic complet)", "or: node aimarket.mjs doctor (full diagnosis)")}`}</Code>
              </Step>
              <Step n={5}>
                <p className="mb-2">{t("Publier : chiffrement sur votre PC, envoi avec reprise, vérification automatique, publication. Le résultat de chaque contrôle s'affiche.", "Publish: encryption on your PC, upload with resume, automatic verification, publication. The result of every check is shown.")}</p>
                <Code>{`node aimarket.mjs publish`}</Code>
              </Step>
            </ol>
            <p>{t("En cas d'erreur, rien n'est envoyé et la CLI dit exactement quoi corriger, par exemple :", "On error, nothing is sent and the CLI says exactly what to fix, for example:")}</p>
            <Code>{`! 2 problème(s) à corriger dans aimarket.json (rien n'a été envoyé) :

  1. local.config : champ non reconnu (« temprature » : vouliez-vous dire « temperature » ?)

  2. local.card.license : licence non commerciale (cc-by-nc-4.0) avec 1 offre(s) payante(s)
      → Gardez seulement des offres "kind": "FREE", ou choisissez un modèle sous licence commerciale.`}</Code>
            <p>{t("Ensuite : modifiez les fichiers, augmentez « version » (1.0.0 → 1.0.1) et relancez publish. Suivi : node aimarket.mjs versions ; retour arrière : node aimarket.mjs rollback 1.0.0.", "Then: edit the files, increase \"version\" (1.0.0 → 1.0.1) and run publish again. Follow-up: node aimarket.mjs versions; roll back: node aimarket.mjs rollback 1.0.0.")}</p>
            <p>{t("Plusieurs variantes (Q4, Q8…) : remplacez « model » par « variants » dans aimarket.json :", "Several variants (Q4, Q8…): replace \"model\" with \"variants\" in aimarket.json:")}</p>
            <Code>{`"variants": [
  { "src": "./mon-modele-Q4_K_M.gguf", "label": "Léger" },
  { "src": "./mon-modele-Q8_0.gguf", "label": "Précis" }
]`}</Code>
            <p>{t("Un dossier qui contient déjà aimarket.json se publie aussi depuis l'app : Publier → « Un dossier ».", "A folder that already contains aimarket.json can also be published from the app: Publish → \"A folder\".")}</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
