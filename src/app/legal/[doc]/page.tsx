import { notFound } from "next/navigation";
import { brand } from "@/config/brand";
import { getDictionary } from "@/i18n/server";
import { getSetting } from "@/server/settings";
import { formatBps } from "@/lib/money";
import { intlLocale } from "@/i18n";
import { Alert } from "@/components/ui/primitives";
import { Container } from "@/components/ui/kit";

/**
 * Modèles de CGU et de politique de confidentialité, alignés sur le
 * fonctionnement réel de la plateforme. À faire valider par un juriste.
 */
export default async function LegalPage({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  if (doc !== "terms" && doc !== "privacy") notFound();
  const [{ t, locale }, bps, refundDays] = await Promise.all([getDictionary(), getSetting("commission.standard_bps"), getSetting("refunds.window_days")]);
  const rate = formatBps(bps, intlLocale(locale));
  const n = brand.name;

  const sections: [string, string][] =
    doc === "terms"
      ? [
          ["Objet", `${n} est une place de marché mettant en relation des créateurs qui publient des intelligences artificielles (« IA ») et des utilisateurs qui les achètent ou s'y abonnent. ${n} agit comme intermédiaire technique et de paiement.`],
          ["Comptes", "L'inscription exige une adresse e-mail valide. Vous êtes responsable de la confidentialité de vos identifiants. La double authentification est disponible et recommandée."],
          ["Créateurs", `Les créateurs fixent librement leurs prix et garantissent détenir les droits sur les IA, modèles et contenus publiés, ainsi que leur conformité au droit applicable (dont le règlement européen sur l'IA). Les publications peuvent être soumises à validation. ${n} prélève une commission de ${rate} sur chaque vente ; les frais de paiement et de réseau sont détaillés séparément.`],
          ["Achats et abonnements", `Les abonnements se renouvellent jusqu'à résiliation ; l'accès reste ouvert jusqu'à la fin de la période payée. Chaque offre comporte un quota ou se paie à l'usage. Un remboursement peut être demandé dans un délai de ${refundDays} jours via la procédure de litige.`],
          ["Paiements en crypto-actifs", "Les paiements Solana sont signés dans le wallet de l'utilisateur : la plateforme ne détient jamais vos clés privées et ne vous demandera jamais votre phrase secrète. Un paiement n'est réputé effectué qu'après finalisation sur la blockchain. Les paiements en crypto-actifs ne dispensent d'aucune obligation légale ou fiscale."],
          ["Utilisation des IA", "Il est interdit d'utiliser les IA à des fins illégales, frauduleuses ou nuisibles. Les sorties d'une IA sont produites par le modèle du créateur et peuvent être inexactes : vérifiez-les avant tout usage important."],
          ["Signalements", "Tout contenu illicite ou portant atteinte à des droits peut être signalé depuis la fiche produit ; l'équipe de modération traite chaque signalement."],
          ["Responsabilité", `${n} met en œuvre les moyens raisonnables pour assurer la disponibilité du service, sans garantie d'absence d'interruption.`],
        ]
      : [
          ["Responsable du traitement", `${n} (coordonnées à compléter : raison sociale, adresse, contact du délégué à la protection des données).`],
          ["Données collectées", "Compte (e-mail, nom affiché, mot de passe haché), achats et factures, adresses de wallet publiques que vous liez, journaux d'utilisation des IA (horodatage, statut, volumes) — le contenu de vos échanges avec les IA n'est pas conservé par la plateforme."],
          ["Finalités et bases légales", "Exécution du contrat (compte, achats, accès aux IA), obligations légales (comptabilité, fiscalité), intérêt légitime (sécurité, prévention de la fraude, limitation des abus)."],
          ["Destinataires", "Prestataires techniques : hébergeur, envoi d'e-mails (si vous avez renseigné une adresse), fournisseurs IA du créateur ou partenaires (le contenu de vos messages leur est transmis pour produire la réponse). Aucune donnée personnelle n'est écrite sur la blockchain."],
          ["Durées de conservation", "Données de compte : durée du compte. Pièces comptables : 10 ans (anonymisées en cas de suppression du compte). Journaux de sécurité : 12 mois."],
          ["Vos droits", "Accès, rectification, portabilité (export JSON depuis Sécurité), effacement (suppression du compte depuis Sécurité), opposition et limitation. Réclamation possible auprès de la CNIL."],
          ["Sécurité", "Mots de passe hachés (scrypt), sessions révocables, secrets chiffrés (AES-256-GCM), double authentification, limitation de débit et journal d'audit."],
        ];

  return (
    <Container size="md">
      <h1 className="text-2xl font-semibold tracking-tight">{doc === "terms" ? t.legal.terms : t.legal.privacy}</h1>
      <Alert tone="warning" className="mt-4">{t.legal.draft}</Alert>
      <div className="mt-8 flex flex-col gap-6">
        {sections.map(([h, body], i) => (
          <section key={h}>
            <h2 className="font-medium">{i + 1}. {h}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
          </section>
        ))}
      </div>
    </Container>
  );
}
