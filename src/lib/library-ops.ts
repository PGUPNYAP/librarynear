import "server-only";

import { supabaseServer } from "@/lib/supabase-server";
import { calculateLibraryProfileCompleteness } from "@/lib/library-profile-score";
import { sanitizeSearchTerm } from "@/lib/postgrest";
import type { Tables } from "@/types/supabase";

type FeePlan = Tables<"library_fee_plans">;
type LibraryImage = Tables<"library_images">;

export type AdminLibraryBranch = Tables<"library_branches"> & {
  library_fee_plans?: FeePlan[];
  library_images?: LibraryImage[];
  /** The newest staff note; null when there is none, undefined when notes couldn't be read. */
  latest_note?: NotePreview | null;
};

export type NotePreview = { body: string; created_at: string; author: string | null; count: number };

/** The newest staff note of each library on the page, and how many it has. */
async function getLatestNotes(libraryIds: string[]): Promise<Map<string, NotePreview> | null> {
  const latest = new Map<string, NotePreview>();
  if (libraryIds.length === 0) return latest;
  const { data, error } = await supabaseServer
    .from("library_activity_logs")
    .select("library_branch_id, notes, created_at, profiles:actor_user_id(full_name, email)")
    .in("library_branch_id", libraryIds)
    .eq("action_type", "staff_note")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) {
    console.error("Failed to load latest notes:", error.message);
    return null;
  }
  type Row = { library_branch_id: string; notes: string | null; created_at: string; profiles: { full_name: string | null; email: string | null } | null };
  for (const row of (data ?? []) as unknown as Row[]) {
    const newest = latest.get(row.library_branch_id);
    if (newest) newest.count += 1;
    else latest.set(row.library_branch_id, { body: row.notes ?? "", created_at: row.created_at, author: row.profiles?.full_name || row.profiles?.email || null, count: 1 });
  }
  return latest;
}

export type LibraryOpsFilters = {
  q?: string;
  city?: string;
  locality?: string;
  localityId?: string;
  missing?: string;
  verified?: string;
  sort?: string;
  page?: number;
  allowedLocalityIds?: string[];
};

/** A profile at or above this score counts as complete (the green badge). */
export const COMPLETE_SCORE = 80;
/** Libraries not reviewed by staff for this long need their fees and timings rechecked. */
export const STALE_DAYS = 90;

export function staleCutoffIso(now = Date.now()) {
  return new Date(now - STALE_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export const MISSING_FILTERS = [
  { value: "incomplete", label: "Incomplete (score under 80)" },
  { value: "phone", label: "No phone" },
  { value: "fees", label: "No fees" },
  { value: "photos", label: "No photos" },
  { value: "timings", label: "No timings" },
  { value: "pin", label: "No map pin" },
  { value: "stale", label: `Not reviewed in ${STALE_DAYS}+ days` },
] as const;

export type LocalityOption = { id: string; name: string; city: string; complete: number; total: number };

/**
 * Localities for the filter, each with how many of its libraries are complete.
 * Admins: every locality in the chosen city. Sales: only their assigned ones.
 */
export async function getLocalityOptions({ city, onlyIds }: { city?: string; onlyIds?: string[] }): Promise<LocalityOption[]> {
  if (!city && !onlyIds) return [];
  if (onlyIds && onlyIds.length === 0) return [];

  let localityQuery = supabaseServer.from("localities").select("id, name, city").order("name", { ascending: true }).range(0, 1999);
  if (onlyIds) localityQuery = localityQuery.in("id", onlyIds);
  if (city) localityQuery = localityQuery.ilike("city", city);
  if (!onlyIds) localityQuery = localityQuery.eq("is_active", true);
  const { data: localityRows, error } = await localityQuery;
  if (error) {
    console.error("Failed to load localities:", error.message);
    return [];
  }

  // Count complete / total per locality. Paged because PostgREST returns at most 1000 rows.
  const counts = new Map<string, { complete: number; total: number }>();
  const PAGE = 1000;
  for (let from = 0; from < 20_000; from += PAGE) {
    let countQuery = supabaseServer
      .from("library_branches")
      .select("locality_id, profile_completeness_score")
      .eq("is_active", true)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (city) countQuery = countQuery.eq("city", city);
    if (onlyIds) countQuery = countQuery.in("locality_id", onlyIds);
    const { data, error: countError } = await countQuery;
    if (countError) {
      console.error("Failed to count locality completeness:", countError.message);
      break;
    }
    for (const row of (data ?? []) as Array<{ locality_id: string | null; profile_completeness_score: number | null }>) {
      if (!row.locality_id) continue;
      const entry = counts.get(row.locality_id) ?? { complete: 0, total: 0 };
      entry.total += 1;
      if ((row.profile_completeness_score ?? 0) >= COMPLETE_SCORE) entry.complete += 1;
      counts.set(row.locality_id, entry);
    }
    if (!data || data.length < PAGE) break;
  }

  return ((localityRows ?? []) as Array<{ id: string; name: string; city: string }>)
    .map((row) => ({ ...row, ...(counts.get(row.id) ?? { complete: 0, total: 0 }) }))
    .filter((row) => row.total > 0);
}

export async function getLibraryOpsPage({
  q,
  city,
  locality,
  localityId,
  missing,
  verified,
  sort,
  page = 1,
  allowedLocalityIds,
}: LibraryOpsFilters) {
  const pageSize = 100;
  const safePage = Math.max(1, page);
  const from = (safePage - 1) * pageSize;
  const to = from + pageSize - 1;

  if (Array.isArray(allowedLocalityIds) && allowedLocalityIds.length === 0) {
    return {
      libraries: [] as AdminLibraryBranch[],
      totalCount: 0,
      pageSize,
      error: null,
    };
  }

  // Filtering, sorting and paging all happen in the database. Loading
  // everything and slicing in JS silently stopped at PostgREST's 1000-row cap.
  let query = supabaseServer
    .from("library_branches")
    .select("*, library_fee_plans(*), library_images(*)", { count: "exact" })
    .eq("is_active", true);

  if (q) {
    const safeQ = sanitizeSearchTerm(q);
    if (safeQ) {
      query = query.or(`display_name.ilike.%${safeQ}%,locality.ilike.%${safeQ}%,phone_number.ilike.%${safeQ}%,slug.ilike.%${safeQ}%`);
    }
  }

  if (city) {
    query = query.eq("city", city);
  }

  if (locality) {
    query = query.eq("locality", locality);
  }

  if (localityId) {
    query = query.eq("locality_id", localityId);
  }

  switch (missing) {
    case "phone":
      query = query.or("phone_number.is.null,phone_number.eq.");
      break;
    case "timings":
      query = query.or("opening_time.is.null,closing_time.is.null");
      break;
    case "pin":
      query = query.or("latitude.is.null,longitude.is.null");
      break;
    case "photos":
      query = query.is("library_images", null);
      break;
    case "fees":
      query = query.is("library_fee_plans", null);
      break;
    case "stale":
      query = query.or(`last_sales_reviewed_at.is.null,last_sales_reviewed_at.lt.${staleCutoffIso()}`);
      break;
    case "incomplete":
      query = query.or(`profile_completeness_score.is.null,profile_completeness_score.lt.${COMPLETE_SCORE}`);
      break;
  }

  if (allowedLocalityIds && allowedLocalityIds.length > 0) {
    query = query.in("locality_id", allowedLocalityIds);
  }

  if (verified === "verified") {
    query = query.eq("verification_status", "verified");
  } else if (verified === "unverified") {
    query = query.or("verification_status.is.null,verification_status.neq.verified");
  }

  switch (sort) {
    case "score_asc":
      query = query.order("profile_completeness_score", { ascending: true, nullsFirst: true });
      break;
    case "name_asc":
      query = query.order("display_name", { ascending: true });
      break;
    case "recent":
      query = query.order("updated_at", { ascending: false, nullsFirst: false });
      break;
    default:
      query = query.order("profile_completeness_score", { ascending: false, nullsFirst: false });
  }
  query = query.order("id", { ascending: true }).range(from, to);

  const { data, count, error } = await query;

  const rows = (data ?? []) as AdminLibraryBranch[];
  const notes = await getLatestNotes(rows.map((library) => library.id));
  const libraries = rows.map((library) => ({
    ...library,
    latest_note: notes ? (notes.get(library.id) ?? null) : undefined,
    profile_completeness_score: calculateLibraryProfileCompleteness(library),
  }));

  return {
    libraries,
    totalCount: count ?? libraries.length,
    pageSize,
    error,
  };
}
