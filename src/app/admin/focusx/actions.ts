"use server";

import { redirectWithError, redirectWithNotice } from "@/lib/flash";
import { fetchFocusxLibraries, publishFocusxLibrary, saveFocusxLibrary } from "@/lib/focusx";
import { logLibraryActivity } from "@/lib/library-activity";
import { getLibraryCacheTarget, revalidateLibraryContent } from "@/lib/revalidate-library-content";
import { requireApprovedStaff } from "@/lib/staff-access";
import { supabaseServer } from "@/lib/supabase-server";

const PAGE = "/admin/focusx";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "https://www.librarynear.com/delhi/library/kripa-library" or just the last part. */
function slugFromInput(value: string) {
  const path = value.trim().split(/[?#]/)[0].replace(/\/+$/, "");
  return path.split("/").pop()?.toLowerCase() ?? "";
}

export async function linkFocusxLibrary(formData: FormData): Promise<void> {
  await requireApprovedStaff(["admin"]);
  const focusxId = String(formData.get("focusx_id") ?? "").trim();
  const slug = slugFromInput(String(formData.get("listing") ?? ""));
  if (!UUID.test(focusxId) || !/^[a-z0-9-]{2,200}$/.test(slug)) {
    redirectWithError(PAGE, "Choose a listing, or paste its LibraryNear link.");
  }

  const { data: branch } = await supabaseServer
    .from("library_branches")
    .select("id, display_name, focusx_library_id")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();
  if (!branch) redirectWithError(PAGE, "We couldn't find that listing on LibraryNear.");
  if (branch.focusx_library_id) redirectWithError(PAGE, `${branch.display_name} is already linked. Unlink it first.`);

  const readAt = new Date();
  const library = await fetchFocusxLibraries(focusxId).then((list) => list.find((item) => item.id === focusxId)).catch(() => null);
  if (library === null) redirectWithError(PAGE, "FocusX didn't answer. Try again in a moment.");
  if (!library) redirectWithError(PAGE, "This library isn't approved on FocusX.");

  // The unique index stops one FocusX library being linked to two listings.
  const { data: linked, error } = await supabaseServer
    .from("library_branches")
    .update({ focusx_library_id: focusxId, focusx_plans_hash: null, focusx_synced_at: null, focusx_map_url: null, focusx_details_at: null, focusx_previous: null })
    .eq("id", branch.id)
    .is("focusx_library_id", null)
    .select("id");
  if (error?.code === "23505") redirectWithError(PAGE, `${library.name} is already linked to another listing.`);
  if (error || !linked?.length) redirectWithError(PAGE, "The link wasn't saved. Try again in a moment.");

  const saved = await saveFocusxLibrary(branch.id, focusxId, library, readAt).catch((cause) => {
    console.error("First FocusX sync failed:", cause);
    return null;
  });
  if (!saved) {
    await supabaseServer.from("library_branches").update({ focusx_library_id: null }).eq("id", branch.id);
    redirectWithError(PAGE, "FocusX's details couldn't be copied. Try again in a moment.");
  }

  await logLibraryActivity({
    libraryBranchId: branch.id,
    actionType: "focusx_linked",
    changedFields: ["focusx_library_id"],
    notes: `Linked to ${library.name} on FocusX.`,
  });
  redirectWithNotice(PAGE, `${branch.display_name} now shows FocusX's details, photos and plans.`);
}

/** Staff looked at the similar listings and none is this library: give it its own page. */
export async function createFocusxListing(formData: FormData): Promise<void> {
  await requireApprovedStaff(["admin"]);
  const focusxId = String(formData.get("focusx_id") ?? "").trim();
  if (!UUID.test(focusxId)) redirectWithError(PAGE, "We couldn't find that library.");

  const readAt = new Date();
  const result = await fetchFocusxLibraries(focusxId)
    .then((list) => {
      const library = list.find((item) => item.id === focusxId);
      return library ? publishFocusxLibrary(library, readAt, true) : undefined;
    })
    .catch((cause) => {
      console.error("FocusX listing not created:", cause);
      return null;
    });
  if (result === null) redirectWithError(PAGE, "The listing wasn't created. Try again in a moment.");
  if (!result) redirectWithError(PAGE, "This library isn't approved on FocusX.");
  if (result.status === "incomplete") redirectWithError(PAGE, `Add this on FocusX first: ${result.missing.join(", ")}.`);
  if (result.status === "already_listed") redirectWithNotice(PAGE, "This library already has its listing.");
  redirectWithNotice(PAGE, "The listing is live.");
}

/** What was copied stays and can be edited here again; the Book now links go. */
export async function unlinkFocusxLibrary(formData: FormData): Promise<void> {
  await requireApprovedStaff(["admin"]);
  const branchId = String(formData.get("branch_id") ?? "");
  if (!UUID.test(branchId)) redirectWithError(PAGE, "We couldn't find that listing.");

  const { error } = await supabaseServer
    .from("library_branches")
    .update({ focusx_library_id: null, focusx_plans_hash: null, focusx_synced_at: null, focusx_other_plans: null, focusx_map_url: null, focusx_details_at: null })
    .eq("id", branchId);
  if (error) redirectWithError(PAGE, "It wasn't unlinked. Try again in a moment.");
  await supabaseServer.from("library_fee_plans").update({ focusx_plan_id: null }).eq("library_branch_id", branchId);

  revalidateLibraryContent(await getLibraryCacheTarget(branchId));
  await logLibraryActivity({ libraryBranchId: branchId, actionType: "focusx_unlinked", changedFields: ["focusx_library_id"] });
  redirectWithNotice(PAGE, "Unlinked. It can be edited here again.");
}
