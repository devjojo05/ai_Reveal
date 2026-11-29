import type { NextConfig } from "next";

/**
 * En-têtes de sécurité. La Content Security Policy des pages (à nonce, sans 'unsafe-inline' pour
 * les scripts) est posée par src/proxy.ts, requête par requête. Les réponses de l'API, qui ne sont
 * jamais des documents, reçoivent une politique qui interdit tout.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@prisma/client", "nodemailer"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }] },
      // Images téléversées et liens Solana Pay : lus par l'app de bureau et les wallets (autre origine).
      { source: "/api/v1/files/:key", headers: [{ key: "Cross-Origin-Resource-Policy", value: "cross-origin" }] },
      { source: "/api/v1/solana-pay/:id", headers: [{ key: "Cross-Origin-Resource-Policy", value: "cross-origin" }] },
    ];
  },
  async redirects() {
    // Le catalogue, les fiches, les boutiques et le paiement se trouvent dans l'application de bureau.
    const toApp = ["/marketplace", "/p/:slug*", "/store/:path*", "/@:handle", "/@:handle/:path*", "/checkout/:id*"];
    return toApp.map((source) => ({ source, destination: "/download", permanent: false }));
  },
};

export default nextConfig;
