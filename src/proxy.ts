import { NextResponse, type NextRequest } from "next/server";

const appHost = (() => {
  try {
    return new URL(process.env.APP_URL ?? "http://localhost:3000").host;
  } catch {
    return "localhost:3000";
  }
})();

const rpcOrigin = (() => {
  try {
    return new URL(process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com").origin;
  } catch {
    return "https://api.devnet.solana.com";
  }
})();

export function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    "media-src 'self' https:",
    "font-src 'self' data:",
    `connect-src 'self' ${rpcOrigin} ${rpcOrigin.replace(/^http/, "ws")} https://api.devnet.solana.com wss://api.devnet.solana.com`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(process.env.NODE_ENV === "production" && (process.env.APP_URL ?? "").startsWith("https://") ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  const policy = contentSecurityPolicy(nonce);
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);

  const host = req.headers.get("host") ?? "";
  const bare = host.split(":")[0] ?? "";
  let res: NextResponse;
  if (!host || host === appHost || bare === "localhost" || bare === "127.0.0.1" || /^\d+\.\d+\.\d+\.\d+$/.test(bare)) {
    res = NextResponse.next({ request: { headers } });
  } else {
    const url = req.nextUrl.clone();
    url.pathname = `/domain/${encodeURIComponent(bare.toLowerCase())}${req.nextUrl.pathname === "/" ? "" : req.nextUrl.pathname}`;
    res = NextResponse.rewrite(url, { request: { headers } });
  }
  res.headers.set("content-security-policy", policy);
  return res;
}

export const config = {
  matcher: ["/((?!api|_next|favicon|icon|.*\\..*).*)"],
};
