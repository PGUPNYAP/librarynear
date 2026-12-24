/**
 * Ask library owners on WhatsApp for their fees, timings and seats.
 *
 * Sends the approved template (docs/whatsapp-owner-updates.md) to listings
 * that have a mobile number but no fees and no timings yet. Each message
 * carries a private 30-day link to /owner-update/<token>.
 *
 * Skips: numbers that said stop or "not my library", numbers messaged in the
 * last 30 days, landlines, FocusX libraries (they sync their own data), and a
 * second listing on the same number in one run.
 *
 * Usage:
 *   npx tsx scripts/whatsapp-outreach.ts                       # dry run: who would get a message
 *   npx tsx scripts/whatsapp-outreach.ts --city Jaipur --limit 50
 *   npx tsx scripts/whatsapp-outreach.ts --test-to +919XXXXXXXXX --apply   # one message to yourself
 *   npx tsx scripts/whatsapp-outreach.ts --limit 50 --apply    # send
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { newOutreachToken, sendOwnerUpdateTemplate, toIndianMobile, whatsappConfigured } from "../src/lib/whatsapp";

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const APPLY = args.includes("--apply");
const CITY = flag("--city");
const LIMIT = Math.min(1000, Math.max(1, Number(flag("--limit") ?? 50)));
const TEST_TO = flag("--test-to");
const COOL_OFF_DAYS = 30;

type Library = { id: string; display_name: string; city: string; phone_number: string | null; whatsapp_number: string | null; review_count: number | null };

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let page = 0; page < 100; page++) {
    const { data, error } = await build(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

const mask = (phone: string) => `${phone.slice(0, 5)}*****${phone.slice(-2)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  if (APPLY && !whatsappConfigured()) {
    console.error("Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env.local first (docs/whatsapp-owner-updates.md).");
    process.exit(1);
  }

  const libraries = await pageAll<Library>((from, to) => {
    let query = supabase
      .from("library_branches")
      .select("id, display_name, city, phone_number, whatsapp_number, review_count")
      .eq("is_active", true)
      .is("opening_time", null)
      .is("focusx_library_id", null)
      .or("phone_number.not.is.null,whatsapp_number.not.is.null")
      .order("id")
      .range(from, to);
    if (CITY) query = query.ilike("city", CITY);
    return query;
  });
  const withPlans = new Set(
    (await pageAll<{ library_branch_id: string }>((from, to) =>
      supabase.from("library_fee_plans").select("library_branch_id").eq("is_active", true).range(from, to),
    )).map((row) => row.library_branch_id),
  );
  const optedOut = new Set(
    (await pageAll<{ phone_e164: string }>((from, to) => supabase.from("whatsapp_opt_outs").select("phone_e164").range(from, to))).map(
      (row) => row.phone_e164,
    ),
  );
  const since = new Date(Date.now() - COOL_OFF_DAYS * 86400_000).toISOString();
  const recent = await pageAll<{ phone_e164: string; library_branch_id: string }>((from, to) =>
    supabase.from("library_owner_outreach").select("phone_e164, library_branch_id").gte("created_at", since).range(from, to),
  );
  const recentPhones = new Set(recent.map((row) => row.phone_e164));
  const recentLibraries = new Set(recent.map((row) => row.library_branch_id));

  const counts = { candidates: libraries.length, hasFees: 0, landlineOrBad: 0, optedOut: 0, recentlyMessaged: 0, sameNumber: 0 };
  const seen = new Set<string>();
  const queue: Array<{ library: Library; phone: string }> = [];
  libraries.sort((a, b) => (b.review_count ?? 0) - (a.review_count ?? 0));
  for (const library of libraries) {
    if (withPlans.has(library.id)) { counts.hasFees++; continue; }
    const phone = toIndianMobile(library.whatsapp_number) ?? toIndianMobile(library.phone_number);
    if (!phone) { counts.landlineOrBad++; continue; }
    if (optedOut.has(phone)) { counts.optedOut++; continue; }
    if (recentPhones.has(phone) || recentLibraries.has(library.id)) { counts.recentlyMessaged++; continue; }
    if (seen.has(phone)) { counts.sameNumber++; continue; }
    seen.add(phone);
    queue.push({ library, phone });
  }

  console.log(counts);
  console.log(`${queue.length} listings can be messaged${CITY ? ` in ${CITY}` : ""}; this run takes ${TEST_TO ? 1 : Math.min(LIMIT, queue.length)}.`);

  const batch = TEST_TO ? queue.slice(0, 1).map((item) => ({ ...item, phone: toIndianMobile(TEST_TO) ?? "" })) : queue.slice(0, LIMIT);
  if (TEST_TO && !batch[0]?.phone) {
    console.error("--test-to needs an Indian mobile number, like +919876543210.");
    process.exit(1);
  }
  for (const item of batch.slice(0, 10)) console.log(`  ${item.library.display_name} (${item.library.city}) -> ${mask(item.phone)}`);
  if (!APPLY) {
    console.log("Dry run. Add --apply to send.");
    return;
  }

  let sent = 0;
  let failed = 0;
  for (const { library, phone } of batch) {
    const token = newOutreachToken();
    const { data: row, error } = await supabase
      .from("library_owner_outreach")
      .insert({ library_branch_id: library.id, phone_e164: phone, token, status: "queued" })
      .select("id")
      .single();
    if (error || !row) {
      console.error(`  could not record outreach for ${library.display_name}: ${error?.message}`);
      failed++;
      continue;
    }
    const result = await sendOwnerUpdateTemplate(phone, library.display_name, token);
    if (result.ok) {
      await supabase.from("library_owner_outreach").update({ status: "sent", wa_message_id: result.messageId, sent_at: new Date().toISOString() }).eq("id", row.id);
      sent++;
    } else {
      await supabase.from("library_owner_outreach").update({ status: "failed", error: result.error }).eq("id", row.id);
      console.error(`  ${library.display_name}: ${result.error}`);
      failed++;
      // Meta's limits and policy blocks: stop rather than burn the number's quality rating.
      if (/\b(131048|131056|130429|368|131031)\b/.test(result.error)) {
        console.error("Meta is limiting this number. Stopping; try a smaller batch tomorrow.");
        break;
      }
    }
    await sleep(1000);
  }
  console.log(`Sent ${sent}, failed ${failed}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
