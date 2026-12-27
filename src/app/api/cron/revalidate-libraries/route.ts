import { revalidatePath, revalidateTag } from "next/cache";
import { after, NextResponse } from "next/server";
import { pingIndexNow } from "@/lib/indexnow";
import { citySlug } from "@/lib/places";
import { supabaseServer } from "@/lib/supabase-server";

/**
 * Called by scripts that change listings straight in the database (for
 * example scripts/fetch_new_images.py after it saves photos). Library pages
 * are cached for 30 days, so without this the site keeps showing the old page.
 *
 * POST { ids: string[], lists?: boolean, oldCities?: string[] }  (library_branches ids, at most 200;
 * oldCities = city slugs the listings used to be under)
 * Kept cheap on Vercel usage: it only marks each library page stale, and a page
 * rebuilds only if someone visits it. City/area lists and search results are
 * refreshed only when lists is true, which the script sends once at the end.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { ids?: unknown; lists?: unknown; oldCities?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((id): id is string => typeof id === "string").slice(0, 200)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: "ids required" }, { status: 400 });
  }

  const oldCities = Array.isArray(body?.oldCities)
    ? body.oldCities.filter((c): c is string => typeof c === "string" && /^[a-z0-9-]{1,60}$/.test(c)).slice(0, 10)
    : [];

  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("city, slug, locality")
    .in("id", ids);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const paths = new Set<string>();
  for (const row of data ?? []) {
    if (!row.city || !row.slug) continue;
    const city = citySlug(row.city);
    paths.add(`/${city}/library/${row.slug}`);
    // After a listing moves city, its page under the old city must be refreshed too.
    for (const old of oldCities) paths.add(`/${old}/library/${row.slug}`);
  }
  for (const path of paths) revalidatePath(path);

  const lists = body?.lists === true;
  if (lists) {
    revalidateTag("library-cards", "max");
    revalidateTag("library-search-results", "max");
  }

  const libraryPaths = [...paths];
  after(() => pingIndexNow(libraryPaths));

  return NextResponse.json({ ok: true, libraries: libraryPaths.length, lists });
}
