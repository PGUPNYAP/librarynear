"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { buildLibraryFeePlanInsertRows, type LibraryPlanDraft } from "@/lib/library-plans";
import { refreshLibraryProfileCompletenessScore } from "@/lib/library-profile-score-server";
import { getLibraryCacheTarget, revalidateLibraryContent } from "@/lib/revalidate-library-content";
import { logLibraryActivity } from "@/lib/library-activity";
import { rateLimit } from "@/lib/rate-limit";
import { findOutreach, outreachDb } from "@/lib/owner-outreach";

const db = outreachDb;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function readInt(form: FormData, key: string, min: number, max: number): number | null {
  const raw = String(form.get(key) ?? "").replace(/[^\d]/g, "");
  if (!raw) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

function monthlyPlan(price: number, seat: "reserved" | "unreserved", hoursPerDay: number): LibraryPlanDraft {
  return {
    plan_category: "regular",
    duration_key: "1_month",
    duration_label: "1 Month",
    seat_type: seat,
    hours_per_day: hoursPerDay,
    description: "",
    base_price: price,
    discount_percentage: 0,
    discounted_price: price,
    offer_name: "",
  };
}

export async function saveOwnerUpdate(token: string, form: FormData) {
  const limit = await rateLimit(token, { id: "owner-update", maxRequests: 10, windowMs: 60 * 60 * 1000 });
  if (!limit.success) redirect(`/owner-update/${token}?error=busy`);

  const outreach = await findOutreach(token);
  if (!outreach) redirect(`/owner-update/${token}`);

  const open24 = form.get("open_24h") === "on";
  const opening = String(form.get("opening_time") ?? "");
  const closing = String(form.get("closing_time") ?? "");
  const hoursGiven = open24 || (TIME.test(opening) && TIME.test(closing));
  const seats = readInt(form, "total_seats", 1, 2000);
  const feeUnreserved = readInt(form, "fee_unreserved", 100, 50000);
  const feeReserved = readInt(form, "fee_reserved", 100, 50000);
  const note = String(form.get("note") ?? "").slice(0, 1000).trim();

  if (!hoursGiven && !seats && !feeUnreserved && !feeReserved && !note) {
    redirect(`/owner-update/${token}?error=empty`);
  }

  const libraryId = outreach.library_branch_id;
  const previousTarget = await getLibraryCacheTarget(libraryId);
  const { data: library } = await supabaseServer
    .from("library_branches")
    .select("display_name, whatsapp_number")
    .eq("id", libraryId)
    .maybeSingle();

  const changes: Record<string, unknown> = { last_owner_updated_at: new Date().toISOString() };
  if (hoursGiven) {
    changes.opening_time = open24 ? "00:00" : opening;
    changes.closing_time = open24 ? "00:00" : closing;
  }
  if (seats) changes.total_seats = seats;
  if (!library?.whatsapp_number) changes.whatsapp_number = outreach.phone_e164;

  const { error: updateError } = await supabaseServer.from("library_branches").update(changes as never).eq("id", libraryId);
  if (updateError) {
    console.error("Owner update failed:", updateError.message);
    redirect(`/owner-update/${token}?error=save`);
  }

  // Fees go live only when the listing has no plans yet; otherwise staff compare first.
  let feesApplied = false;
  const plans: LibraryPlanDraft[] = [];
  if (feeUnreserved || feeReserved) {
    let hoursPerDay = 12;
    if (open24) hoursPerDay = 24;
    else if (hoursGiven) {
      const [oh, om] = opening.split(":").map(Number);
      const [ch, cm] = closing.split(":").map(Number);
      const span = (ch * 60 + cm - (oh * 60 + om) + 1440) % 1440;
      hoursPerDay = Math.min(24, Math.max(1, Math.round(span / 60)));
    }
    if (feeUnreserved) plans.push(monthlyPlan(feeUnreserved, "unreserved", hoursPerDay));
    if (feeReserved) plans.push(monthlyPlan(feeReserved, "reserved", hoursPerDay));

    const { count } = await supabaseServer
      .from("library_fee_plans")
      .select("id", { count: "exact", head: true })
      .eq("library_branch_id", libraryId)
      .eq("is_active", true);
    if (!count) {
      const { error } = await supabaseServer.rpc(
        "replace_library_fee_plans" as never,
        { p_library_branch_id: libraryId, p_plans: buildLibraryFeePlanInsertRows(plans, libraryId) } as never,
      );
      if (error) console.error("Owner fee plans failed:", error.message);
      else feesApplied = true;
    }
  }

  await db.from("library_owner_updates").insert({
    library_branch_id: libraryId,
    outreach_id: outreach.id,
    phone_e164: outreach.phone_e164,
    kind: "form",
    payload: { open24, opening, closing, seats, feeUnreserved, feeReserved, note, feesApplied },
    applied: true,
  });
  await db
    .from("library_owner_outreach")
    .update({ status: "updated", owner_updated_at: new Date().toISOString() })
    .eq("id", outreach.id);

  await refreshLibraryProfileCompletenessScore(libraryId);
  revalidateLibraryContent(previousTarget);
  revalidateLibraryContent(await getLibraryCacheTarget(libraryId));
  await logLibraryActivity({
    libraryBranchId: libraryId,
    actionType: "owner_whatsapp_update",
    changedFields: [...Object.keys(changes), ...(feesApplied ? ["fee_plans"] : [])],
    notes: `Owner of ${library?.display_name ?? "library"} updated details from the WhatsApp link.${
      (feeUnreserved || feeReserved) && !feesApplied ? " Fees saved for review (listing already had plans)." : ""
    }${note ? ` Note: ${note}` : ""}`,
  });

  redirect(`/owner-update/${token}?saved=1`);
}

export async function markNotMyLibrary(token: string) {
  const outreach = await findOutreach(token);
  if (!outreach) redirect(`/owner-update/${token}`);
  await db.from("library_owner_outreach").update({ status: "wrong_number" }).eq("id", outreach.id);
  await db.from("whatsapp_opt_outs").upsert({ phone_e164: outreach.phone_e164, reason: "not_my_library" });
  await db.from("library_owner_updates").insert({
    library_branch_id: outreach.library_branch_id,
    outreach_id: outreach.id,
    phone_e164: outreach.phone_e164,
    kind: "not_my_library",
  });
  redirect(`/owner-update/${token}?removed=1`);
}
