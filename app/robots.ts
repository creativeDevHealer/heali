import type { MetadataRoute } from "next";
import { publicSiteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/login", "/register", "/onboarding", "/practitioner-onboarding", "/verify-email", "/forgot-password", "/auth"],
      },
    ],
    sitemap: `${publicSiteUrl()}/sitemap.xml`,
  };
}
