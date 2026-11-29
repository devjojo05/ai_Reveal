import { NextResponse } from "next/server";
import { apiError, route } from "@/server/http";
import { getCurrentSession } from "@/server/auth/current";
import { exportUserData } from "@/server/account/account";
import { rateLimit } from "@/server/rate-limit";

/** GET /api/v1/me/export — télécharge toutes mes données (RGPD). Signature récente du wallet exigée. */
export const GET = route(async () => {
  const current = await getCurrentSession();
  if (!current) return apiError("unauthorized", 401);
  if (!current.session.elevated) return apiError("reauth_required", 401);
  const { user } = current;
  if (!(await rateLimit(`export:${user.id}`, 5, 3600_000)).allowed) return apiError("rate_limited", 429);
  return new NextResponse(await exportUserData(user.id), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="mes-donnees-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
});
