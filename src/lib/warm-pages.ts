import "server-only";

import {
  buildLibraryEntries,
  buildPagesEntries,
  buildPlacesEntries,
  getSitemapPartNames,
} from "@/lib/sitemap-data";
import { getSiteUrl } from "@/lib/site-url";

/**
 * Pages are rendered on first visit and then cached, but every deploy starts
 * with an empty cache, so Googlebot used to get the slow (2–4 s) first render
 * on most library pages. Warming requests each sitemap page once ahead of time.
 */

export const WARM_CHUNK_SIZE = 1500;
const WARM_CONCURRENCY = 24;
const WARM_REQUEST_TIMEOUT_MS = 25_000;

/** Every page listed in the sitemaps: libraries first, then area and city pages. */
export async function listWarmUrls(): Promise<string[]> {
  const parts = await getSitemapPartNames();
  const libraryParts = parts.filter((part) => part.startsWith("libraries-")).map((part) => Number(part.split("-")[1]));
  const libraries = (await Promise.all(libraryParts.map((part) => buildLibraryEntries(part)))).flat();
  const [places, pages] = await Promise.all([buildPlacesEntries(), buildPagesEntries()]);
  return [...libraries, ...places, ...pages].map((entry) => entry.url);
}

/** The sitemap files themselves, which take 6–28 s to build when not cached. */
export async function listSitemapUrls(): Promise<string[]> {
  const base = getSiteUrl();
  const parts = await getSitemapPartNames();
  return [`${base}/sitemap.xml`, ...parts.map((part) => `${base}/sitemaps/${part}.xml`)];
}

/** Which slice of the list this run warms: the hour picks it, so the whole list rolls through every few hours. */
export function chunkForHour(total: number, hourIndex: number, size = WARM_CHUNK_SIZE) {
  const chunks = Math.max(1, Math.ceil(total / size));
  const chunk = ((hourIndex % chunks) + chunks) % chunks;
  return { chunk, chunks, start: chunk * size, end: Math.min(total, (chunk + 1) * size) };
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
