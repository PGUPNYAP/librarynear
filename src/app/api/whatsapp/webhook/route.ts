import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { outreachDb } from "@/lib/owner-outreach";
import { getSiteUrl } from "@/lib/site-url";
import {
  newOutreachToken,
  OPT_OUT_WORDS,
  sendText,
  validMetaSignature,
  whatsappConfigured,
  WRONG_NUMBER_WORDS,
} from "@/lib/whatsapp";

/**
 * Meta calls this with delivery receipts and owners' replies.
 * Setup (callback URL, verify token, app secret): docs/whatsapp-owner-updates.md.
 */

const db = outreachDb;
const STATUS_RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, opened: 4, updated: 5 };

/** Meta checks the callback URL once with a GET. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === expected) {
    return new NextResponse(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

type WaStatus = { id: string; status: string; errors?: Array<{ title?: string; code?: number }> };
type WaMessage = {
  from: string;
  type: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { title?: string } };
};

export async function POST(request: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const raw = await request.text();
  if (!secret || !validMetaSignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    return new NextResponse("Bad signature", { status: 401 });
  }

  let body: { entry?: Array<{ changes?: Array<{ value?: { statuses?: WaStatus[]; messages?: WaMessage[] } }> }> };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: true });
  }

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const status of change.value?.statuses ?? []) await handleStatus(status);
      for (const message of change.value?.messages ?? []) await handleMessage(message);
    }
  }
  // Always 200, or Meta retries the same events.
  return NextResponse.json({ ok: true });
}

async function handleStatus(status: WaStatus) {
  const { data: row } = await db.from("library_owner_outreach").select("id, status").eq("wa_message_id", status.id).maybeSingle();
  if (!row) return;
  const now = new Date().toISOString();
  if (status.status === "failed") {
    if ((STATUS_RANK[row.status] ?? 0) <= 1) {
      const error = status.errors?.map((item) => `${item.code ?? ""} ${item.title ?? ""}`.trim()).join("; ") || "failed";
      await db.from("library_owner_outreach").update({ status: "failed", error }).eq("id", row.id);
    }
    return;
  }
  const rank = STATUS_RANK[status.status];
  if (rank === undefined) return;
  const stamp = status.status === "delivered" ? { delivered_at: now } : status.status === "read" ? { read_at: now } : {};
  const next = rank > (STATUS_RANK[row.status] ?? -1) ? { status: status.status } : {};
  await db.from("library_owner_outreach").update({ ...stamp, ...next }).eq("id", row.id);
}

async function latestOutreach(phone: string) {
  const { data } = await db
    .from("library_owner_outreach")
    .select("id, library_branch_id, token, status, expires_at")
    .eq("phone_e164", phone)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { id: string; library_branch_id: string; token: string; status: string; expires_at: string } | null;
}

async function reply(phone: string, text: string) {
  if (!whatsappConfigured()) return;
  const result = await sendText(phone, text);
  if (!result.ok) console.error("WhatsApp reply failed:", result.error);
}

async function handleMessage(message: WaMessage) {
  const phone = `+${message.from.replace(/\D/g, "")}`;
  const text = (message.text?.body ?? message.button?.text ?? message.button?.payload ?? message.interactive?.button_reply?.title ?? "").trim();
  const outreach = await latestOutreach(phone);
  const site = getSiteUrl();

  if (OPT_OUT_WORDS.test(text)) {
    await db.from("whatsapp_opt_outs").upsert({ phone_e164: phone, reason: "stop" });
    await db.from("library_owner_outreach").update({ status: "opted_out" }).eq("phone_e164", phone);
    await reply(phone, "Done. We won't message you again. / ठीक है, हम दोबारा मैसेज नहीं करेंगे।");
    return;
  }

  if (WRONG_NUMBER_WORDS.test(text)) {
    await db.from("whatsapp_opt_outs").upsert({ phone_e164: phone, reason: "not_my_library" });
    if (outreach) {
      await db.from("library_owner_outreach").update({ status: "wrong_number" }).eq("id", outreach.id);
      await db.from("library_owner_updates").insert({
        library_branch_id: outreach.library_branch_id,
        outreach_id: outreach.id,
        phone_e164: phone,
        kind: "not_my_library",
      });
    }
    await reply(phone, "Sorry for the trouble, we won't message this number again. / माफ़ कीजिए, इस नंबर पर दोबारा मैसेज नहीं आएगा।");
    return;
  }

  // From the "Own this library?" button on a listing: "UPDATE <slug>".
  const ask = /^update\s+([a-z0-9-]{3,200})$/i.exec(text);
  if (ask) {
    const { data: library } = await supabaseServer
      .from("library_branches")
      .select("id, display_name")
      .eq("slug", ask[1].toLowerCase())
      .maybeSingle();
    if (!library) {
      await reply(phone, "We couldn't find that listing. Send us the library name and area, and our team will help.");
      return;
    }
    const token = newOutreachToken();
    await db.from("library_owner_outreach").insert({
      library_branch_id: library.id,
      phone_e164: phone,
      token,
      origin: "inbound",
      status: "sent",
      sent_at: new Date().toISOString(),
    });
    await reply(
      phone,
      `Thanks! Update fees, timings and seats for ${library.display_name} here (free, 1 minute):\n${site}/owner-update/${token}\n\nफीस, समय और सीटें यहाँ अपडेट करें।`,
    );
    return;
  }

  // Anything else: keep it for the team, and point them to their form.
  await db.from("library_owner_updates").insert({
    library_branch_id: outreach?.library_branch_id ?? null,
    outreach_id: outreach?.id ?? null,
    phone_e164: phone,
    kind: "whatsapp_text",
    payload: { text, type: message.type },
  });
  if (outreach && new Date(outreach.expires_at).getTime() > Date.now() && !["wrong_number", "opted_out"].includes(outreach.status)) {
    await reply(
      phone,
      `Thank you! Our team will read this. You can also fill fees and timings directly here:\n${site}/owner-update/${outreach.token}`,
    );
  }
}
