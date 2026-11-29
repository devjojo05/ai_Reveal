import { NextResponse, type NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { brand } from "@/config/brand";
import { getConnection, isValidAddress, prepareSolanaPayment, solanaConfigured } from "@/server/payments/solana";
import { verifyPayToken } from "@/server/payments/pay-link";
import { rateLimit } from "@/server/rate-limit";
import { buildPaymentTransaction } from "@/lib/solana-tx";

/**
 * Solana Pay, « transaction request » : le QR affiché par l'app de bureau contient cette adresse.
 * GET  → libellé et icône affichés par le wallet mobile ;
 * POST { account } → transaction à signer (virements créateur + plateforme, référence, mémo),
 * payée par le wallet qui scanne. Le serveur vérifie ensuite la transaction finalisée par sa référence.
 */
const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" };

async function authorizedOrder(req: NextRequest, id: string) {
  if (!verifyPayToken(id, req.nextUrl.searchParams.get("t"))) return null;
  const order = await db.order.findUnique({ where: { id }, include: { product: { select: { name: true } }, plan: { select: { name: true } } } });
  return order && order.provider === "SOLANA" && order.status === "PENDING" ? order : null;
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await authorizedOrder(req, id))) return NextResponse.json({ error: "not_found" }, { status: 404, headers: cors });
  return NextResponse.json({ label: brand.name, icon: `${env().APP_URL}/icon.png` }, { headers: cors });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await rateLimit(`solpay:${id}`, 30, 60_000)).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: cors });
  const order = await authorizedOrder(req, id);
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404, headers: cors });
  if (!solanaConfigured()) return NextResponse.json({ error: "solana_not_configured" }, { status: 503, headers: cors });
  const body = (await req.json().catch(() => null)) as { account?: unknown } | null;
  if (typeof body?.account !== "string" || !isValidAddress(body.account)) return NextResponse.json({ error: "account_invalid" }, { status: 400, headers: cors });
  const expected = await prepareSolanaPayment(order.id, order.buyerId);
  const payer = new PublicKey(body.account);
  const tx = buildPaymentTransaction(payer, expected);
  tx.feePayer = payer;
  tx.recentBlockhash = (await getConnection().getLatestBlockhash("finalized")).blockhash;
  const transaction = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  return NextResponse.json({ transaction, message: `${order.product.name} — ${order.plan.name}` }, { headers: cors });
}
