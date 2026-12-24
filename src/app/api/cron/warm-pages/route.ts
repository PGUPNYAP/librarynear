import { NextResponse } from "next/server";
import { chunkForHour, listSitemapUrls, listWarmUrls, warmUrls } from "@/lib/warm-pages";

/**
 * Hourly (Vercel Cron): keep every sitemap page and the sitemap files cached,
 * so Google gets the fast cached copy instead of a first render. Each run warms
 * one rolling slice of the list; pages already cached answer in a fraction of a second.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const deadline = startedAt + 270_000;
  const sitemaps = await warmUrls(await listSitemapUrls(), deadline);
  const urls = await listWarmUrls();
  const url = new URL(request.url);
  const forced = url.searchParams.get("chunk");
  const hourIndex = forced !== null && /^\d+$/.test(forced) ? Number(forced) : Math.floor(startedAt / 3_600_000);
  const slice = chunkForHour(urls.length, hourIndex);
  const pages = await warmUrls(urls.slice(slice.start, slice.end), deadline);

  return NextResponse.json({ ok: true, total: urls.length, ...slice, sitemaps, pages, seconds: Math.round((Date.now() - startedAt) / 1000) });
}
