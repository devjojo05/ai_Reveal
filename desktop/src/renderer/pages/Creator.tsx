import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { Nav } from "../App";
import { call } from "../lib";
import { Button, Card, PageTitle } from "../ui";
import { lang, locale, t } from "../i18n";

interface Rates {
  settings: { enabled: boolean; standardCommissionBps: number; founder: { left: number; commissionBps: number; months: number } };
}

const pct = (bps: number) => `${(bps / 100).toLocaleString(locale())}${lang() === "fr" ? " %" : "%"}`;

export function Creator({ nav }: { nav: Nav }) {
  const [rates, setRates] = useState<Rates | null>(null);
  useEffect(() => void call<Rates>("program:get").then(setRates, () => undefined), []);
  const s = rates?.settings;
  const commission = s ? pct(s.standardCommissionBps) : "10 %";

  const steps: [string, string][] = [
    [
      t("Ayez un modèle", "Have a model"),
      t(
        "Le plus simple : un fichier .gguf. C'est le format qu'on trouve partout sur Hugging Face. Vous pouvez partir d'un modèle libre (licence Apache 2.0 ou MIT) et lui donner votre touche avec des instructions.",
        "The easiest is a .gguf file. It's the format you find everywhere on Hugging Face. You can start from an open model (Apache 2.0 or MIT licence) and make it yours with instructions.",
      ),
    ],
    [
      t("Ajoutez-le et essayez-le", "Add it and try it"),
      t("Glissez le fichier dans l'app. Elle le lit, le fait tourner sur votre PC, et vous voyez tout de suite comment il répond.", "Drop the file into the app. It reads it, runs it on your PC, and you see right away how it answers."),
    ],
    [
      t("Écrivez la fiche", "Write the listing"),
      t("Un nom, une phrase d'accroche, ce qu'il sait faire. Puis le prix : gratuit, achat unique ou abonnement, en USDC ou en SOL.", "A name, a one-line pitch, what it does. Then the price: free, one-time or subscription, in USDC or SOL."),
    ],
    [
      t("Publiez", "Publish"),
      t("Le fichier est chiffré avant de partir. La plateforme le charge et le teste en quelques minutes. Si quelque chose ne va pas, vous savez quoi corriger.", "The file is encrypted before it leaves. The platform loads and tests it in a few minutes. If something is wrong, you're told what to fix."),
    ],
    [
      t("Encaissez", "Get paid"),
      t(
        `Chaque vente arrive directement sur votre wallet. La plateforme garde ${commission}${s && s.founder.left > 0 ? `, ou ${pct(s.founder.commissionBps)} si vous faites partie des créateurs fondateurs` : ""}.`,
        `Every sale goes straight to your wallet. The platform keeps ${commission}${s && s.founder.left > 0 ? `, or ${pct(s.founder.commissionBps)} if you're one of the founding creators` : ""}.`,
      ),
    ],
  ];

  return (
    <div className="fade-in flex max-w-3xl flex-col gap-8">
      <PageTitle title={t("Devenir créateur", "Become a creator")} subtitle={t("Pas besoin de ligne de commande ni de serveur. Il vous faut un wallet (Phantom ou Solflare) et un modèle.", "No command line, no server. You need a wallet (Phantom or Solflare) and a model.")} />

      <ol className="flex flex-col">
        {steps.map(([title, text], i) => (
          <li key={title} className="grid grid-cols-[3rem_1fr] gap-4 border-t border-line-soft py-5 first:border-t-0 first:pt-0">
            <span className="text-3xl font-semibold tabular-nums leading-none">{i + 1}</span>
            <div>
              <h2 className="font-semibold">{title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => nav.go({ name: "add" })}>{t("Ajouter mon modèle", "Add my model")} <ArrowRight className="size-4" aria-hidden /></Button>
        {s?.enabled && s.founder.left > 0 && (
          <Button variant="outline" onClick={() => nav.go({ name: "program" })}>
            {t(`Créateurs fondateurs : encore ${s.founder.left} places`, `Founding creators: ${s.founder.left} seats left`)}
          </Button>
        )}
      </div>

      <Card className="p-5 text-sm">
        <h2 className="font-semibold">{t("Bon à savoir", "Good to know")}</h2>
        <dl className="mt-3 grid grid-cols-[11rem_1fr] gap-x-4 gap-y-3">
          <dt className="font-medium">{t("Licence", "Licence")}</dt>
          <dd className="text-muted-foreground">{t("Pour vendre, la licence du modèle doit l'autoriser. Une licence « non commerciale » (NC) limite aux offres gratuites.", "To sell, the model's licence must allow it. A \"non-commercial\" (NC) licence limits you to free plans.")}</dd>
          <dt className="font-medium">{t("Vos droits", "Your rights")}</dt>
          <dd className="text-muted-foreground">{t("Vous restez propriétaire de votre travail. Vous pouvez retirer une version ou en publier une nouvelle quand vous voulez.", "You keep ownership of your work. You can withdraw a version or publish a new one whenever you like.")}</dd>
          <dt className="font-medium">{t("Les acheteurs", "Buyers")}</dt>
          <dd className="text-muted-foreground">{t("Ils téléchargent le modèle chiffré et l'utilisent sur leur PC, même hors ligne. La copie est rendue difficile, pas impossible.", "They download the encrypted model and use it on their PC, even offline. Copying is made hard, not impossible.")}</dd>
          <dt className="font-medium">{t("Les badges", "Badges")}</dt>
          <dd className="text-muted-foreground">{t("Orange : testé automatiquement. Vert : vérifié en plus par l'équipe.", "Orange: tested automatically. Green: also checked by the team.")}</dd>
        </dl>
      </Card>

      <p className="text-sm text-muted-foreground">
        {t("Plus de détails, étape par étape :", "More details, step by step:")}{" "}
        <button className="underline underline-offset-2" onClick={() => nav.go({ name: "guide", section: "publier" })}>{t("le guide", "the guide")}</button>
      </p>
    </div>
  );
}
