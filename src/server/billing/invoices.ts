import { brand } from "@/config/brand";
import type { Tx } from "./ledger";

/**
 * Émet la facture d'une commande payée. Numérotation séquentielle continue
 * par année (exigence légale : pas de trou), attribuée de façon atomique.
 */
export async function issueInvoice(tx: Tx, orderId: string) {
  const existing = await tx.invoice.findUnique({ where: { orderId } });
  if (existing) return existing;
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { buyer: true, creator: true, product: true, plan: true },
  });
  const year = (order.paidAt ?? new Date()).getUTCFullYear();
  const [counter] = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "InvoiceCounter" ("year", "value") VALUES (${year}, 1)
    ON CONFLICT ("year") DO UPDATE SET "value" = "InvoiceCounter"."value" + 1
    RETURNING "value"`;
  const number = `AIM-${year}-${String(counter!.value).padStart(6, "0")}`;

  const lines = [
    {
      label: `${order.product.name} — ${order.plan.name}`,
      quantity: order.quantity,
      unitAmount: order.plan.priceAmount.toString(),
      amount: order.subtotal.toString(),
    },
    ...(order.discount > 0n ? [{ label: "Réduction", quantity: 1, unitAmount: (-order.discount).toString(), amount: (-order.discount).toString() }] : []),
  ];
  return tx.invoice.create({
    data: {
      number,
      orderId,
      userId: order.buyerId,
      currency: order.currency,
      total: order.total,
      lines,
      parties: {
        marketplace: brand.name,
        seller: { name: order.creator.displayName, store: `@${order.creator.handle}` },
        buyer: { name: order.buyer.displayName, email: order.buyer.email },
        paymentMethod: order.provider,
        paymentReference: order.providerRef,
      },
      issuedAt: order.paidAt ?? new Date(),
    },
  });
}
