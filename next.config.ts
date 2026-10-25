import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  // Allows building into an alternate directory. On Windows the default
  // `.next` can be held open by an indexer or AV scanner, which surfaces as
  // `EBUSY` renaming server-reference-manifest.json mid-build; pointing at a
  // fresh directory sidesteps the stale handle without touching the output.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  // /register is only a fork to the patient sign-up (patient notes #11). As a
  // page-level redirect() it crashed the client router on first load
  // ("Rendered more hooks than during the previous render"); redirecting here
  // happens before any React renders.
  async redirects() {
    return [{ source: "/register", destination: "/register/patient", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // geolocation=(self): the discovery page's "near my location" asks
          // the browser for a position; `()` blocked it on our own origin too.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
