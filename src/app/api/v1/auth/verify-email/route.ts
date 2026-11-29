import { assertSameOrigin, ok, readJson, route } from "@/server/http";
import { verifyEmail } from "@/server/auth/service";

/** POST /api/v1/auth/verify-email — { token } */
export const POST = route(async (req) => {
  assertSameOrigin(req);
  await verifyEmail(await readJson(req));
  return ok({ verified: true });
});
