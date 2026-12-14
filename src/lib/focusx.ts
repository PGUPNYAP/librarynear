import "server-only";

import { timingSafeEqual } from "node:crypto";
import { mapFocusxPlans, type FocusxLibrary } from "@/lib/focusx-plans";
import { refreshLibraryProfileCompletenessScore } from "@/lib/library-profile-score-server";
import { getLibraryCacheTarget, revalidateLibraryContent } from "@/lib/revalidate-library-content";
import { supabaseServer } from "@/lib/supabase-server";

const FOCUSX_API = process.env.FOCUSX_URL || "https://www.focusx.in";

/** Shared with FocusX. Not set = nobody gets in. */
export function isFocusxRequest(request: Request): boolean {
  const secret = process.env.LIBRARY_NEAR_SYNC_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from((request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim());
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Throws when FocusX can't be read, so a failure is never mistaken for "no plans". */
export async function fetchFocusxLibraries(id?: string): Promise<FocusxLibrary[]> {
  const secret = process.env.LIBRARY_NEAR_SYNC_SECRET?.trim();
  const response = await fetch(`${FOCUSX_API}/api/public/libraries${id ? `?id=${encodeURIComponent(id)}` : ""}`, {
    cache: "no-store",
    headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`FocusX answered ${response.status}`);
  const body = (await response.json()) as { libraries?: FocusxLibrary[] };
  if (!Array.isArray(body.libraries)) throw new Error("FocusX sent an unexpected answer");
  return body.libraries;
}

export async function findLinkedBranch(focusxLibraryId: string): Promise<string | null> {
  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("id")
    .eq("focusx_library_id", focusxLibraryId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

/**
 * Save one linked library's plans. `library` undefined means it is no longer listed on
 * FocusX; then, or with no plans, its prices stay and only the Book now links go.
 */
export async function saveFocusxPlans(branchId: string, focusxLibraryId: string, library: FocusxLibrary | undefined, readAt: Date) {
  const { monthly, other } = mapFocusxPlans(library?.plans ?? []);
  const bookable = monthly.length + other.length > 0;
  const { data, error } = await supabaseServer.rpc("sync_focusx_plans" as never, {
    p_library_branch_id: branchId,
    p_focusx_library_id: focusxLibraryId,
    p_plans: bookable ? monthly : null,
    p_other_plans: bookable ? other : null,
    p_read_at: readAt.toISOString(),
  } as never);
  if (error) throw new Error(error.message);

  const changed = (data as unknown) === true;
  if (changed) {
    await refreshLibraryProfileCompletenessScore(branchId);
    revalidateLibraryContent(await getLibraryCacheTarget(branchId));
  }
  return { changed, bookable };
}

/** One library: after FocusX says it changed, or when staff link it. */
export async function syncFocusxLibrary(branchId: string, focusxLibraryId: string) {
  const readAt = new Date();
  const libraries = await fetchFocusxLibraries(focusxLibraryId);
  return saveFocusxPlans(branchId, focusxLibraryId, libraries.find((library) => library.id === focusxLibraryId), readAt);
}

/** Every linked library, with one request to FocusX. The nightly backup. */
export async function syncAllFocusxLibraries() {
  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("id, focusx_library_id")
    .not("focusx_library_id", "is", null)
    .eq("is_active", true);
  if (error) throw new Error(error.message);
  const linked = (data ?? []) as Array<{ id: string; focusx_library_id: string }>;
  if (linked.length === 0) return { linked: 0, changed: 0, failed: 0 };

  const readAt = new Date();
  const libraries = await fetchFocusxLibraries();
  // FocusX always has libraries. An empty list is a fault there, not a reason to remove every link.
  if (libraries.length === 0) throw new Error("FocusX sent no libraries");

  let changed = 0;
  let failed = 0;
  for (const branch of linked) {
    try {
      const library = libraries.find((item) => item.id === branch.focusx_library_id);
      if ((await saveFocusxPlans(branch.id, branch.focusx_library_id, library, readAt)).changed) changed++;
    } catch (cause) {
      failed++;
      console.error("FocusX plan sync failed for", branch.id, cause);
    }
  }
  return { linked: linked.length, changed, failed };
}
