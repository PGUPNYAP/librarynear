import "server-only";

import { timingSafeEqual } from "node:crypto";
import { changedDetails, listingCity, listingSlug, mapFocusxDetails, mayBeSameLibrary, missingForListing, type ListingFields, type NearbyListing } from "@/lib/focusx-details";
import { mapFocusxPlans, type FocusxLibrary } from "@/lib/focusx-plans";
import { logLibraryActivity } from "@/lib/library-activity";
import { refreshLibraryProfileCompletenessScore } from "@/lib/library-profile-score-server";
import { findNearestMetro } from "@/lib/nearest-metro";
import { getLibraryCacheTarget, revalidateLibraryContent } from "@/lib/revalidate-library-content";
import { describeLocation, resolveLocationInput } from "@/lib/server/resolve-location";
import { supabaseServer } from "@/lib/supabase-server";
import type { Tables } from "@/types/supabase";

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

/** Shown wherever staff or owners try to edit a listing that FocusX owns. */
export const EDIT_ON_FOCUSX = "This listing comes from FocusX. Change it in the FocusX dashboard and it updates here by itself.";

export async function isFocusxListing(branchId: string): Promise<boolean> {
  const { data, error } = await supabaseServer.from("library_branches").select("focusx_library_id").eq("id", branchId).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data?.focusx_library_id);
}

/** Coordinates and metro for a FocusX map link, or null when the link can't be read right now. */
async function readLocation(mapUrl: string) {
  const place = await resolveLocationInput(mapUrl);
  if (!place.ok) return null;
  const metro = await findNearestMetro(place.latitude, place.longitude);
  return {
    approximate: place.approximate,
    label: place.label,
    fields: {
      map_link: place.mapLink,
      latitude: place.latitude,
      longitude: place.longitude,
      nearest_metro: metro?.nearest_metro ?? null,
      nearest_metro_line: metro?.nearest_metro_line ?? null,
      nearest_metro_distance_km: metro?.nearest_metro_distance_km ?? null,
    } satisfies ListingFields,
  };
}

type SavedListing = Tables<"library_branches"> & { library_images: Array<{ imagekit_url: string; sort_order: number | null }> | null };

/** What FocusX would change on a linked listing. Reads only. */
export async function compareFocusxDetails(branchId: string, library: FocusxLibrary) {
  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("*, library_images(imagekit_url, sort_order)")
    .eq("id", branchId)
    .single();
  if (error) throw new Error(error.message);
  const saved = data as unknown as SavedListing;
  const { fields, photos, mapUrl } = mapFocusxDetails(library);

  // The link is followed only when it is new, not every night.
  let readMapUrl: string | null = null;
  if (mapUrl && mapUrl !== saved.focusx_map_url) {
    const location = await readLocation(mapUrl);
    if (location) {
      readMapUrl = mapUrl;
      // A guess from a place name never replaces a real position.
      if (!location.approximate || saved.latitude === null) Object.assign(fields, location.fields);
    } else {
      console.warn("FocusX map link could not be read for", branchId);
    }
  }
  const savedPhotos = [...(saved.library_images ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).map((image) => image.imagekit_url);
  return { saved, savedPhotos, fields, photos, readMapUrl, changed: changedDetails(saved, savedPhotos, fields, photos) };
}

async function saveFocusxDetails(branchId: string, library: FocusxLibrary, readAt: Date): Promise<string[]> {
  const { fields, photos, readMapUrl, changed } = await compareFocusxDetails(branchId, library);
  if (changed.length === 0 && !readMapUrl) return [];
  const { data, error } = await supabaseServer.rpc("sync_focusx_details" as never, {
    p_library_branch_id: branchId,
    p_focusx_library_id: library.id,
    p_fields: fields,
    p_photos: changed.includes("photos") ? photos : null,
    p_map_url: readMapUrl,
    p_read_at: readAt.toISOString(),
  } as never);
  if (error) throw new Error(error.message);
  return (data as unknown) === true ? changed : [];
}

/** `library` undefined, or no plans: its prices stay and only the Book now links go. */
async function saveFocusxPlans(branchId: string, focusxLibraryId: string, library: FocusxLibrary | undefined, readAt: Date) {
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
  return (data as unknown) === true;
}

/**
 * Save one linked library: details, photos and plans. `library` undefined means it is no
 * longer approved on FocusX; the listing then stays as it was, without Book now.
 */
export async function saveFocusxLibrary(branchId: string, focusxLibraryId: string, library: FocusxLibrary | undefined, readAt: Date) {
  const before = await getLibraryCacheTarget(branchId);
  const details = library ? await saveFocusxDetails(branchId, library, readAt) : [];
  let plans = false;
  try {
    plans = await saveFocusxPlans(branchId, focusxLibraryId, library, readAt);
  } finally {
    // Details already saved must reach the public page even if the plans failed.
    if (plans || details.length > 0) {
      await refreshLibraryProfileCompletenessScore(branchId);
      const now = await getLibraryCacheTarget(branchId);
      revalidateLibraryContent(before);
      if (now?.locality !== before?.locality) revalidateLibraryContent(now);
    }
  }
  if (details.length > 0) {
    await logLibraryActivity({ libraryBranchId: branchId, actionType: "library_updated", changedFields: details, notes: "Updated from FocusX." });
  }
  return { changed: plans || details.length > 0 };
}

export type NewListing =
  | { status: "ready"; fields: ListingFields; city: string; mapUrl: string | null }
  | { status: "incomplete"; missing: string[] };

/** The page a FocusX library would get here, or what it still lacks. Reads only. */
export async function prepareListing(library: FocusxLibrary): Promise<NewListing> {
  const { fields, mapUrl } = mapFocusxDetails(library);
  let city = listingCity(library.city);
  const location = mapUrl ? await readLocation(mapUrl) : null;
  if (location) {
    Object.assign(fields, location.fields);
    // The map link also tells us the PIN code and area when the librarian left them out.
    if (!fields.pin_code || !fields.locality || !city || !fields.state) {
      const place = await describeLocation({ latitude: location.fields.latitude, longitude: location.fields.longitude }, location.fields.map_link, location.label);
      if (!fields.pin_code && /^[1-9]\d{5}$/.test(place?.pinCode ?? "")) fields.pin_code = place!.pinCode!;
      fields.locality ??= place?.locality ?? undefined;
      fields.state ??= place?.state ?? undefined;
      city ??= listingCity(place?.city);
    }
  }
  const missing = missingForListing(fields, city);
  if (missing.length > 0 || !city) return { status: "incomplete", missing };
  return { status: "ready", fields, city, mapUrl: location ? mapUrl : null };
}

const NEARBY_FIELDS = "id, display_name, phone_number, whatsapp_number, latitude, longitude";

/** Existing listings that could already be this library: same phone, or a similar name within about 2 km. */
async function findPossibleTwins(fields: ListingFields): Promise<string[]> {
  const open = () => supabaseServer.from("library_branches").select(NEARBY_FIELDS).eq("is_active", true).is("focusx_library_id", null);
  const phones = [...new Set([fields.phone_number, fields.whatsapp_number].filter(Boolean))];
  const results = await Promise.all([
    phones.length ? open().or(phones.flatMap((phone) => [`phone_number.ilike.%${phone}`, `whatsapp_number.ilike.%${phone}`]).join(",")).limit(20) : null,
    open()
      .gte("latitude", fields.latitude! - 0.02).lte("latitude", fields.latitude! + 0.02)
      .gte("longitude", fields.longitude! - 0.02).lte("longitude", fields.longitude! + 0.02)
      .limit(1000),
    open().is("latitude", null).eq("pin_code", fields.pin_code!).limit(200),
  ]);
  const twins = new Set<string>();
  for (const result of results) {
    // Not being able to look is never "no twin": that would publish a duplicate.
    if (result?.error) throw new Error(result.error.message);
    for (const row of (result?.data ?? []) as unknown as Array<NearbyListing & { id: string }>) if (mayBeSameLibrary(fields, row)) twins.add(row.id);
  }
  return [...twins];
}

export type PublishResult =
  | { status: "created"; branchId: string; slug: string }
  | { status: "incomplete"; missing: string[] }
  | { status: "needs_choice" | "removed" | "already_listed" };

/**
 * Give a FocusX library its own page. Without `chosenByStaff` it only does so when no
 * existing listing could be the same library and staff haven't removed its page before.
 */
export async function publishFocusxLibrary(library: FocusxLibrary, readAt: Date, chosenByStaff = false): Promise<PublishResult> {
  const { data: earlier, error: earlierError } = await supabaseServer.from("library_branches").select("is_active").eq("focusx_library_id", library.id);
  if (earlierError) throw new Error(earlierError.message);
  if (earlier.some((row) => row.is_active)) return { status: "already_listed" };
  if (earlier.length > 0 && !chosenByStaff) return { status: "removed" };

  const listing = await prepareListing(library);
  if (listing.status === "incomplete") return listing;
  if (!chosenByStaff && (await findPossibleTwins(listing.fields)).length > 0) return { status: "needs_choice" };

  const { fields, city, mapUrl } = listing;
  const slug = listingSlug(fields.display_name!, fields.locality!) || listingSlug("library", library.id);
  for (const candidate of [slug, `${slug}-${library.id.slice(0, 8)}`]) {
    const { data, error } = await supabaseServer
      .from("library_branches")
      .insert({
        ...fields,
        slug: candidate,
        name: fields.display_name!,
        display_name: fields.display_name!,
        pin_code: fields.pin_code!,
        city,
        is_active: true,
        verification_status: "unverified",
        created_source: "focusx",
        focusx_library_id: library.id,
        focusx_map_url: mapUrl,
      })
      .select("id")
      .single();
    if (error?.code === "23505") {
      // Either the address is taken, or another update published it a moment ago.
      if (await findLinkedBranch(library.id)) return { status: "already_listed" };
      continue;
    }
    if (error || !data) throw new Error(error?.message ?? "The listing was not created");
    await logLibraryActivity({ libraryBranchId: data.id, actionType: "focusx_linked", changedFields: ["focusx_library_id"], notes: `Created from ${library.name} on FocusX.` });
    // Photos and plans. If this fails the page stays, and the nightly run adds them.
    await saveFocusxLibrary(data.id, library.id, library, readAt).catch((cause) => console.error("First FocusX sync failed for", data.id, cause));
    revalidateLibraryContent(await getLibraryCacheTarget(data.id));
    return { status: "created", branchId: data.id, slug: candidate };
  }
  throw new Error("No free web address for this library");
}

/** One library, after FocusX says it changed: update its listing, or make one. */
export async function syncFocusxLibrary(focusxLibraryId: string) {
  const readAt = new Date();
  const branchId = await findLinkedBranch(focusxLibraryId);
  const library = (await fetchFocusxLibraries(focusxLibraryId)).find((item) => item.id === focusxLibraryId);
  if (branchId) return { linked: true, ...(await saveFocusxLibrary(branchId, focusxLibraryId, library, readAt)) };
  if (!library) return { linked: false };
  const result = await publishFocusxLibrary(library, readAt);
  return { linked: result.status === "created", status: result.status };
}

/** Every FocusX library, with one request to FocusX. The nightly backup. */
export async function syncAllFocusxLibraries() {
  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("id, focusx_library_id")
    .not("focusx_library_id", "is", null)
    .eq("is_active", true);
  if (error) throw new Error(error.message);
  const linked = (data ?? []) as Array<{ id: string; focusx_library_id: string }>;

  const readAt = new Date();
  const libraries = await fetchFocusxLibraries();
  // FocusX always has libraries. An empty list is a fault there, not a reason to remove every link.
  if (libraries.length === 0) throw new Error("FocusX sent no libraries");

  const counts = { linked: linked.length, changed: 0, created: 0, waiting: 0, failed: 0 };
  for (const branch of linked) {
    try {
      const library = libraries.find((item) => item.id === branch.focusx_library_id);
      if ((await saveFocusxLibrary(branch.id, branch.focusx_library_id, library, readAt)).changed) counts.changed++;
    } catch (cause) {
      counts.failed++;
      console.error("FocusX sync failed for", branch.id, cause);
    }
  }
  const linkedIds = new Set(linked.map((branch) => branch.focusx_library_id));
  for (const library of libraries.filter((item) => !linkedIds.has(item.id))) {
    try {
      if ((await publishFocusxLibrary(library, readAt)).status === "created") counts.created++;
      else counts.waiting++;
    } catch (cause) {
      counts.failed++;
      console.error("FocusX library could not be listed:", library.id, cause);
    }
  }
  return counts;
}
