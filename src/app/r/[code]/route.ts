import { NextResponse, type NextRequest } from "next/server";
import { REF_COOKIE, recordClick } from "@/server/affiliate/affiliate";
import { env } from "@/server/env";
import { safeNext } from "@/lib/safe-next";

export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const res = NextResponse.redirect(new URL(safeNext(req.nextUrl.searchParams.get("to"), "/"), env().APP_URL));
  if (/^[A-Z0-9]{4,16}$/i.test(code) && (await recordClick(code))) {
    res.cookies.set(REF_COOKIE, code.toUpperCase(), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 86_400, secure: process.env.NODE_ENV === "production" });
  }
  return res;
}
