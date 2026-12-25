import { NextResponse } from "next/server";
import { listKeyUrls, listSitemapUrls, warmUrls } from "@/lib/warm-pages";

/**
 * Daily (Vercel Cron): warm the sitemap files and the key pages (home, city
 * list, city pages). Library and area pages are not warmed: rendering all of
 * them after every deploy cost more than it was worth. See src/lib/warm-pages.ts.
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
  const pages = await warmUrls(await listKeyUrls(), deadline);
  return NextResponse.json({ ok: true, sitemaps, pages, seconds: Math.round((Date.now() - startedAt) / 1000) });
}
