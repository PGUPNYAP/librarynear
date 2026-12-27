import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";

const PRIVATE_PATHS = [
  "/admin",
  "/api/",
  "/sales",
  "/studio",
  "/saved",
  "/profile",
  "/staff-access",
  "/auth/",
];

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();

  return {
    rules: [
      {
        userAgent: [
          // AI assistants (GPTBot, ClaudeBot, CCBot, Google-Extended and the
          // search bots) are allowed on purpose, so ChatGPT, Claude, Gemini and
          // Perplexity know LibraryNear's listings and can recommend them.
          // Blocked: SEO scrapers and crawlers that only take load.
          "Bytespider",
          "SemrushBot",
          "AhrefsBot",
          "DotBot",
          "PetalBot",
          "DataForSeoBot",
        ],
        disallow: "/",
      },
      {
        userAgent: "*",
        allow: "/",
        disallow: PRIVATE_PATHS,
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
