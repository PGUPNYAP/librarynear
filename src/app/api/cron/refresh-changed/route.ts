import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { citySlug } from "@/lib/places";
import { supabaseServer } from "@/lib/supabase-server";

/**
 * Hourly (Vercel Cron): library pages are cached for 30 days, and edits made on
 * the site refresh their page straight away. Changes made straight in the
 * database (scripts, FocusX syncs, Supabase edits) do not, so this finds every
 * listing whose details, plans, photos or reviews changed in the last 70
 * minutes and marks its page stale. A page then rebuilds on its next visit, so
 * this costs nothing for pages nobody opens.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const WINDOW_MINUTES = 70;
const MAX_IDS = 5000;

async function changedIds(table: string, column: string, idColumn: string, since: string) {
  const ids: string[] = [];
  for (let from = 0; ids.length < MAX_IDS; from += 1000) {
    const { data, error } = await supabaseServer
      .from(table as "library_branches")
      .select(idColumn)
      .gte(column, since)
      .range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Record<string, string | null>[];
    for (const row of rows) if (row[idColumn]) ids.push(row[idColumn] as string);
    if (rows.length < 1000) break;
  }
  return ids;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const found = await Promise.all([
    changedIds("library_branches", "updated_at", "id", since),
    changedIds("library_fee_plans", "updated_at", "library_branch_id", since),
    changedIds("library_images", "created_at", "library_branch_id", since),
    changedIds("library_reviews", "updated_at", "library_branch_id", since),
  ]);
  const ids = [...new Set(found.flat())].slice(0, MAX_IDS);

  const paths = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseServer
      .from("library_branches")
      .select("city, slug")
      .in("id", ids.slice(i, i + 200));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of data ?? []) {
      if (row.city && row.slug) paths.add(`/${citySlug(row.city)}/library/${row.slug}`);
    }
  }
  for (const path of paths) revalidatePath(path);

  if (paths.size > 0) {
    // City pages, area lists and search show photos, prices and ratings too.
    revalidateTag("library-cards", "max");
    revalidateTag("library-search-results", "max");
    revalidateTag("fee-stats", "max");
  }

  return NextResponse.json({ ok: true, since, libraries: paths.size });
}
