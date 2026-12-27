"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { buildLibraryFeePlanInsertRows } from "@/lib/library-plans";
import { cleanPricing, pricingErrors, readPricingInput, type PricingValues } from "@/lib/pricing-form";
import { refreshLibraryProfileCompletenessScore } from "@/lib/library-profile-score-server";
import { getLibraryCacheTarget, revalidateLibraryContent } from "@/lib/revalidate-library-content";
import { logLibraryActivity } from "@/lib/library-activity";
import { rateLimit } from "@/lib/rate-limit";
import { findOutreach, outreachDb } from "@/lib/owner-outreach";
import { after } from "next/server";
import { sendText } from "@/lib/whatsapp";
import { citySlug } from "@/lib/places";
import { getSiteUrl } from "@/lib/site-url";

const db = outreachDb;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export type OwnerUpdateInput = {
  hoursMode: "set" | "24h" | "unknown";
  opening: string;
  closing: string;
  seats: string;
  note: string;
  pricing: PricingValues;
  /** The owner removed every plan on purpose. */
  removeAllPlans: boolean;
};

export type OwnerUpdateResult = { ok: true } | { ok: false; error: string };

export async function saveOwnerUpdate(token: string, input: OwnerUpdateInput): Promise<OwnerUpdateResult> {
  const limit = await rateLimit(token, { id: "owner-update", maxRequests: 20, windowMs: 60 * 60 * 1000 });
  if (!limit.success) return { ok: false, error: "Too many saves. Please wait a few minutes. / थोड़ी देर बाद कोशिश करें।" };

  const outreach = await findOutreach(token);
  if (!outreach) return { ok: false, error: "This link has expired. Reply on WhatsApp for a new one." };

  // Same plan rules as the owner and staff forms.
  const pricing = readPricingInput(input.pricing);
  const planProblem = Object.values(pricingErrors(pricing))[0];
  if (planProblem) return { ok: false, error: planProblem };
  const { plans: drafts, offers } = cleanPricing(pricing);

  const hoursGiven = input.hoursMode === "24h" || (input.hoursMode === "set" && TIME.test(input.opening) && TIME.test(input.closing));
  if (input.hoursMode === "set" && !hoursGiven) return { ok: false, error: "Enter both opening and closing time. / खुलने और बंद होने का समय भरें।" };
  const seatsRaw = String(input.seats ?? "").replace(/\D/g, "");
  const seats = seatsRaw ? Number(seatsRaw) : null;
  if (seats !== null && (seats < 1 || seats > 2000)) return { ok: false, error: "Seats should be between 1 and 2000." };
  const note = String(input.note ?? "").slice(0, 1000).trim();
  const changePlans = drafts.length > 0 || offers.length > 0 || input.removeAllPlans;

  if (!hoursGiven && !seats && !note && !changePlans) return { ok: false, error: "Fill at least one thing. / कम से कम एक जानकारी भरें।" };

  const libraryId = outreach.library_branch_id;
  const { data: library } = await supabaseServer
    .from("library_branches")
    .select("display_name, whatsapp_number, focusx_library_id")
    .eq("id", libraryId)
    .maybeSingle();
  if (!library) return { ok: false, error: "We couldn't find this listing." };
  if (changePlans && library.focusx_library_id) {
    return { ok: false, error: "This library takes bookings on FocusX. Change plans in the FocusX dashboard and they update here by themselves." };
  }

  const previousTarget = await getLibraryCacheTarget(libraryId);
  const changes: Record<string, unknown> = { last_owner_updated_at: new Date().toISOString() };
  if (hoursGiven) {
    changes.opening_time = input.hoursMode === "24h" ? "00:00" : input.opening;
    changes.closing_time = input.hoursMode === "24h" ? "00:00" : input.closing;
  }
  if (seats) changes.total_seats = seats;
  if (changePlans) changes.offers = offers;
  if (!library.whatsapp_number) changes.whatsapp_number = outreach.phone_e164;

  const { error: updateError } = await supabaseServer.from("library_branches").update(changes as never).eq("id", libraryId);
  if (updateError) {
    console.error("Owner update failed:", updateError.message);
    return { ok: false, error: "We couldn't save that. Please try again." };
  }

  if (changePlans) {
    // The link went to the listing's own number, so the owner's list replaces the old one.
    const { error } = await supabaseServer.rpc(
      "replace_library_fee_plans" as never,
      { p_library_branch_id: libraryId, p_plans: buildLibraryFeePlanInsertRows(drafts, libraryId) } as never,
    );
    if (error) {
      console.error("Owner fee plans failed:", error.message);
      return { ok: false, error: "Timings saved, but the plans didn't. Please press Save again." };
    }
  }

  await db.from("library_owner_updates").insert({
    library_branch_id: libraryId,
    outreach_id: outreach.id,
    phone_e164: outreach.phone_e164,
    kind: "form",
    payload: { hoursMode: input.hoursMode, opening: input.opening, closing: input.closing, seats, note, plans: drafts, offers, removeAllPlans: input.removeAllPlans },
    applied: true,
  });
  await db.from("library_owner_outreach").update({ status: "updated", owner_updated_at: new Date().toISOString() }).eq("id", outreach.id);

  await refreshLibraryProfileCompletenessScore(libraryId);
  revalidateLibraryContent(previousTarget);
  revalidateLibraryContent(await getLibraryCacheTarget(libraryId));
  await logLibraryActivity({
    libraryBranchId: libraryId,
    actionType: "owner_whatsapp_update",
    changedFields: [...Object.keys(changes), ...(changePlans ? ["fee_plans"] : [])],
    notes: `Owner of ${library.display_name} updated details from the WhatsApp link (${drafts.length} plan${drafts.length === 1 ? "" : "s"}).${note ? ` Note: ${note}` : ""}`,
  });

  // Ask the owner to put their LibraryNear page on their Google Maps listing.
  // Only the owner can do that. WhatsApp delivers this free text only inside a
  // 24-hour window opened by the owner's own message, so a failure is ignored:
  // the thank-you screen shows the same step.
  const target = await getLibraryCacheTarget(libraryId);
  if (target?.city && target.slug) {
    const pageUrl = `${getSiteUrl()}/${citySlug(target.city)}/library/${target.slug}?utm_source=google&utm_medium=organic&utm_campaign=gbp`;
    after(async () => {
      try {
        await sendText(
          outreach.phone_e164,
          [
            `Thank you! ${library.display_name} is updated on LibraryNear.`,
            "",
            "One more step to get students from Google Maps: add this link to your Google listing.",
            pageUrl,
            "",
            "Google Maps → your library → Edit profile → Contact → Website (or Booking link) → paste → Save.",
            "Google Maps → अपनी लाइब्रेरी → Edit profile → Contact → Website में लिंक पेस्ट करें।",
          ].join("\n"),
        );
      } catch (error) {
        console.error("Google link message failed:", error);
      }
    });
  }

  return { ok: true };
}

export async function markNotMyLibrary(token: string): Promise<OwnerUpdateResult> {
  const outreach = await findOutreach(token);
  if (!outreach) return { ok: false, error: "This link has expired." };
  await db.from("library_owner_outreach").update({ status: "wrong_number" }).eq("id", outreach.id);
  await db.from("whatsapp_opt_outs").upsert({ phone_e164: outreach.phone_e164, reason: "not_my_library" });
  await db.from("library_owner_updates").insert({
    library_branch_id: outreach.library_branch_id,
    outreach_id: outreach.id,
    phone_e164: outreach.phone_e164,
    kind: "not_my_library",
  });
  return { ok: true };
}
