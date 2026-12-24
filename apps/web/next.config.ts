import path from "node:path";
import type { NextConfig } from "next";

// The app always runs from apps/web, so the workspace root is two levels up.
const repoRoot = path.resolve(process.cwd(), "..", "..");

// Conservative security headers. (No CSP yet: the pre-paint preference script in <head> is inline.)
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
];

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@quran-journey/schema", "@quran-journey/content"],
  outputFileTracingRoot: repoRoot,
  // Pages are pre-rendered at build time, but /internal-review renders on each request and reads
  // content/ then: ship those files with its serverless function, plus pnpm-workspace.yaml, the
  // marker that findRepoRoot() (packages/content/src/paths.ts) uses to locate content/.
  outputFileTracingIncludes: { "/internal-review": ["../../content/**/*", "../../pnpm-workspace.yaml"] },
  turbopack: { root: repoRoot },
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The service worker must always be re-checked, or installed apps would keep an old version.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      // Narration clips are named by a hash of their words (tools/narration), so a URL never changes meaning.
      { source: "/narration/:file", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
