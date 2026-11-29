import { NextResponse, type NextRequest } from "next/server";
import { REF_COOKIE, recordClick } from "@/server/affiliate/affiliate";
import { env } from "@/server/env";
import { safeNext } from "@/lib/safe-next";

/**
 * Lien de parrainage : /r/CODE?to=/p/mon-ia
 * Mémorise le code 30 jours (cookie) puis redirige. Le parrainage n'est
 * attribué qu'à l'inscription d'un NOUVEAU compte.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const res = NextResponse.redirect(new URL(safeNext(req.nextUrl.searchParams.get("to"), "/"), env().APP_URL));
  if (/^[A-Z0-9]{6,12}$/i.test(code) && (await recordClick(code))) {
    res.cookies.set(REF_COOKIE, code.toUpperCase(), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 86_400, secure: process.env.NODE_ENV === "production" });
  }
  return res;
}
