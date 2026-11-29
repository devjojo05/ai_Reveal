import { assertSameOrigin, clientKey, ok, readJson, route } from "@/server/http";
import { walletChallenge, walletSignIn } from "@/server/auth/service";
import { readSessionCookie, setSessionCookie } from "@/server/auth/current";
import { revokeSession } from "@/server/auth/sessions";
import { REF_COOKIE } from "@/server/affiliate/affiliate";
import { isLocale, LOCALE_COOKIE } from "@/i18n";

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const body = (await readJson(req)) as { address?: unknown; nonce?: unknown; signature?: unknown };
  const locale = req.cookies.get(LOCALE_COOKIE)?.value;
  const ctx = {
    clientKey: clientKey(req),
    userAgent: req.headers.get("user-agent"),
    referralCode: req.cookies.get(REF_COOKIE)?.value,
    locale: isLocale(locale) ? locale : undefined,
  };
  if (!body.nonce || !body.signature) return ok(await walletChallenge(body.address, ctx));
  const r = await walletSignIn(body, ctx);
  const previous = await readSessionCookie();
  if (previous) await revokeSession(previous);
  await setSessionCookie(r.session.token, r.session.expiresAt);
  return ok({ userId: r.userId, created: r.created });
});
