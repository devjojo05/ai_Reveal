import { assertSameOrigin, ok, readJson, route } from "@/server/http";
import { verifyEmail } from "@/server/auth/service";

export const POST = route(async (req) => {
  assertSameOrigin(req);
  await verifyEmail(await readJson(req));
  return ok({ verified: true });
});
