import { authed } from "@/server/http";
import { recheckProof } from "@/server/program/program";

export const POST = authed({ permission: "admin.access", elevated: true }, async ({ params }) => {
  const a = await recheckProof(params.id!);
  return { proofUrl: a.proofUrl };
});
