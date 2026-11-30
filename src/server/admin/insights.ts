import { db } from "../db";

export async function todo() {
  const [packages, products, program, payouts, commissions, reports, disputes, stuck, toVerify] = await Promise.all([
    db.modelPackage.count({ where: { status: "IN_REVIEW" } }),
    db.product.count({ where: { status: "PENDING_REVIEW" } }),
    db.programApplication.count({ where: { status: "PENDING" } }),
    db.payoutRequest.count({ where: { status: "REQUESTED" } }),
    db.affiliateCommission.count({ where: { status: "AVAILABLE" } }),
    db.report.count({ where: { status: "OPEN" } }),
    db.dispute.count({ where: { status: "OPEN" } }),
    db.product.count({ where: { status: "DRAFT", versions: { none: {} }, createdAt: { lt: new Date(Date.now() - 3_600_000) } } }),
    db.product.count({ where: toVerifyWhere }),
  ]);
  return { packages, products, program, payouts, commissions, reports, disputes, stuck, toVerify };
}

const toVerifyWhere = { status: "PUBLISHED" as const, activeVersion: { is: { manualVerifiedAt: null, OR: [{ package: { is: null } }, { package: { is: { status: "APPROVED" as const } } }] } } };

export async function verificationQueue() {
  const select = {
    id: true,
    name: true,
    slug: true,
    salesCount: true,
    creator: { select: { handle: true, displayName: true } },
    activeVersion: { select: { id: true, version: true, createdAt: true, manualVerifiedAt: true, package: { select: { runtime: true, status: true } } } },
  };
  const [pending, verified] = await Promise.all([
    db.product.findMany({ where: toVerifyWhere, orderBy: [{ salesCount: "desc" }, { createdAt: "asc" }], take: 200, select }),
    db.product.findMany({ where: { status: "PUBLISHED", activeVersion: { is: { manualVerifiedAt: { not: null } } } }, orderBy: { activeVersion: { manualVerifiedAt: "desc" } }, take: 30, select }),
  ]);
  return { pending, verified };
}

export async function search(q: string) {
  const s = q.trim().slice(0, 100);
  if (s.length < 2) return { users: [], products: [], orders: [] };
  const ci = { contains: s, mode: "insensitive" as const };
  const [users, products, orders] = await Promise.all([
    db.user.findMany({
      where: { OR: [{ id: s }, { displayName: ci }, { email: ci }, { wallets: { some: { address: { startsWith: s } } } }, { creator: { handle: ci } }] },
      take: 20,
      select: { id: true, displayName: true, status: true, email: true, wallets: { select: { address: true }, take: 1 }, creator: { select: { handle: true } } },
    }),
    db.product.findMany({ where: { OR: [{ id: s }, { name: ci }, { slug: ci }] }, take: 20, select: { id: true, name: true, status: true, slug: true, creator: { select: { handle: true } } } }),
    db.order.findMany({ where: { OR: [{ id: s }, { providerRef: s }, { solanaReference: s }] }, take: 10, select: { id: true, status: true, total: true, currency: true, createdAt: true, product: { select: { name: true } } } }),
  ]);
  return { users, products, orders };
}

export async function userDetail(id: string) {
  const user = await db.user.findUnique({
    where: { id },
    include: {
      roles: true,
      wallets: true,
      creator: { include: { products: { orderBy: { createdAt: "desc" }, select: { id: true, name: true, status: true, salesCount: true } } } },
      programApplications: true,
      referralCode: true,
      _count: { select: { referrals: true } },
    },
  });
  if (!user) return null;
  const [orders, sessions, actions, entitlements] = await Promise.all([
    db.order.findMany({ where: { buyerId: id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, status: true, total: true, currency: true, createdAt: true, product: { select: { name: true } } } }),
    db.session.findMany({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, take: 5, select: { lastSeenAt: true, userAgent: true } }),
    db.auditLog.findMany({ where: { OR: [{ actorId: id }, { targetId: id }] }, orderBy: { createdAt: "desc" }, take: 20, select: { action: true, createdAt: true, actorId: true } }),
    db.entitlement.count({ where: { userId: id, revokedAt: null } }),
  ]);
  return { user, orders, sessions, actions, entitlements };
}

export type Diagnosis = { tone: "ok" | "wait" | "problem"; fr: string; en: string };

export async function productDetail(id: string) {
  const product = await db.product.findUnique({
    where: { id },
    include: {
      creator: { select: { handle: true, userId: true, payoutWallet: true } },
      plans: { select: { name: true, kind: true, priceAmount: true, currency: true, active: true } },
      versions: { orderBy: { createdAt: "desc" }, take: 10, include: { package: { select: { status: true, reviewNote: true, createdAt: true, files: { select: { size: true } } } } } },
    },
  });
  if (!product) return null;
  const [revenue, reports, installs] = await Promise.all([
    db.order.groupBy({ by: ["currency"], where: { productId: id, status: "PAID" }, _sum: { total: true }, _count: true }),
    db.report.findMany({ where: { targetId: id, status: "OPEN" }, select: { reason: true, createdAt: true } }),
    db.entitlement.count({ where: { productId: id, revokedAt: null } }),
  ]);
  return { product, revenue, reports, installs, diagnosis: diagnose(product) };
}

function diagnose(p: { status: string; activeVersionId: string | null; creator: { payoutWallet: string | null }; plans: { kind: string; active: boolean }[]; versions: { status: string; package: { status: string; reviewNote: string | null } | null }[] }): Diagnosis {
  const last = p.versions[0];
  const pkg = last?.package;
  if (p.status === "PUBLISHED") {
    if (p.plans.some((x) => x.active && x.kind !== "FREE") && !p.creator.payoutWallet) return { tone: "problem", fr: "En ligne, mais les offres payantes ne peuvent pas être achetées : le créateur n'a pas de wallet de réception.", en: "Live, but paid plans can't be bought: the creator has no payout wallet." };
    return { tone: "ok", fr: "En ligne et visible par tout le monde.", en: "Live and visible to everyone." };
  }
  if (p.status === "SUSPENDED") return { tone: "problem", fr: "Suspendu par l'administration. Bouton « Remettre en ligne » pour le republier.", en: "Suspended by the administration. Use \"Put back online\" to republish it." };
  if (p.status === "REJECTED") return { tone: "problem", fr: "Refusé. Le créateur doit corriger puis renvoyer une version.", en: "Rejected. The creator must fix and send a new version." };
  if (p.status === "PENDING_REVIEW") return { tone: "wait", fr: "En attente d'une décision de l'administration (onglet Produits).", en: "Waiting for an admin decision (Products tab)." };
  if (!last) return { tone: "problem", fr: "Aucune version n'est arrivée : l'envoi s'est arrêté avant la fin (connexion coupée, ou espace disque du serveur insuffisant). Le créateur doit republier.", en: "No version arrived: the upload stopped before the end (connection lost, or not enough server disk space). The creator must publish again." };
  if (!pkg) return { tone: "wait", fr: "Version créée, mais aucun fichier n'a encore été reçu.", en: "Version created, but no file received yet." };
  const notes: Record<string, Diagnosis> = {
    UPLOADING: { tone: "problem", fr: "Envoi des fichiers inachevé. Le créateur peut relancer la publication : elle reprend où elle s'était arrêtée.", en: "File upload unfinished. The creator can restart publishing: it resumes where it stopped." },
    CHECKING: { tone: "wait", fr: "Vérification automatique en cours.", en: "Automatic verification in progress." },
    IN_REVIEW: { tone: "wait", fr: "Un contrôle n'a pas pu être fait automatiquement : à décider dans l'onglet IA locales.", en: "A check couldn't run automatically: decide in the Local AI tab." },
    CHECK_FAILED: { tone: "problem", fr: `Refusé par la vérification automatique${pkg.reviewNote ? ` : ${pkg.reviewNote}` : "."}`, en: `Rejected by automatic verification${pkg.reviewNote ? `: ${pkg.reviewNote}` : "."}` },
    REJECTED: { tone: "problem", fr: `Version refusée${pkg.reviewNote ? ` : ${pkg.reviewNote}` : "."}`, en: `Version rejected${pkg.reviewNote ? `: ${pkg.reviewNote}` : "."}` },
    REVOKED: { tone: "problem", fr: "Version retirée.", en: "Version withdrawn." },
    APPROVED: { tone: "problem", fr: "Version validée mais le produit n'est pas publié : la case « Publier dès que la vérification est réussie » était décochée. Le créateur peut le publier depuis le Studio.", en: "Version approved but the product isn't published: \"Publish as soon as verification succeeds\" was unchecked. The creator can publish it from the Studio." },
  };
  return notes[pkg.status] ?? { tone: "wait", fr: "Brouillon.", en: "Draft." };
}
