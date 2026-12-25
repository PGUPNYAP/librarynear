import "server-only";

import { getSitemapPartNames } from "@/lib/sitemap-data";
import { getActiveCities } from "@/lib/cities-server";
import { getSiteUrl } from "@/lib/site-url";

/**
 * Every deploy starts with an empty page cache. Warming all ~20,000 pages
 * after each deploy cost real money (a render plus cache writes per page), so
 * only the pages that are slow to build or that most visits start from are
 * warmed: the sitemap files (6–28 s each when cold, and Googlebot reads them
 * first), the home page, the city list and each city's page. Library and area
 * pages render on first visit and then stay cached for 30 days.
 */

const WARM_CONCURRENCY = 6;
const WARM_REQUEST_TIMEOUT_MS = 30_000;

/** Home, the city list and every city page with enough listings to be indexed. */
export function keyPageUrls(base: string, cities: Array<{ slug: string; libraryCount: number }>): string[] {
  return [`${base}/`, `${base}/cities`, ...cities.filter((city) => city.libraryCount >= 3).map((city) => `${base}/${city.slug}`)];
}

export async function listKeyUrls(): Promise<string[]> {
  return keyPageUrls(getSiteUrl(), await getActiveCities());
}

/** The sitemap files themselves, which take 6–28 s to build when not cached. */
export async function listSitemapUrls(): Promise<string[]> {
  const base = getSiteUrl();
  const parts = await getSitemapPartNames();
  return [`${base}/sitemap.xml`, ...parts.map((part) => `${base}/sitemaps/${part}.xml`)];
}

export type WarmResult = { requested: number; hit: number; rendered: number; failed: number; failures: string[] };

/** Fetches each URL once (a few at a time) and tallies what was already cached. */
export async function warmUrls(urls: string[], deadline: number): Promise<WarmResult> {
  const result: WarmResult = { requested: 0, hit: 0, rendered: 0, failed: 0, failures: [] };
  let next = 0;
  async function worker() {
    while (next < urls.length && Date.now() < deadline) {
      const url = urls[next++];
      result.requested += 1;
      try {
        const response = await fetch(url, {
          headers: { "user-agent": "LibraryNear-cache-warmer/1.0" },
          signal: AbortSignal.timeout(WARM_REQUEST_TIMEOUT_MS),
          cache: "no-store",
        });
        await response.arrayBuffer();
        if (!response.ok) {
          result.failed += 1;
          if (result.failures.length < 20) result.failures.push(`${response.status} ${url}`);
        } else if (response.headers.get("x-vercel-cache") === "HIT") {
          result.hit += 1;
        } else {
          result.rendered += 1;
        }
      } catch (error) {
        result.failed += 1;
        if (result.failures.length < 20) result.failures.push(`${error instanceof Error ? error.name : "error"} ${url}`);
      }
    }
  }
  await Promise.all(Array.from({ length: WARM_CONCURRENCY }, worker));
  return result;
}
