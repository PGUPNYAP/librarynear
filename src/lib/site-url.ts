const DEFAULT_SITE_URL = "https://www.librarynear.com";

export function getSiteUrl() {
  const rawUrl =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    DEFAULT_SITE_URL;

  return rawUrl.replace(/\/+$/, "");
}

/**
 * Share image for pages without one of their own. A page that sets its own
 * openGraph replaces the layout's, image included, so WhatsApp showed no picture.
 */
export const DEFAULT_OG_IMAGES = [
  { url: `${getSiteUrl()}/og-default.png`, width: 1200, height: 630, alt: "LibraryNear: find study libraries near you" },
];
