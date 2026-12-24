/**
 * WhatsApp Business Cloud API helpers for owner updates (fees, hours, seats).
 * Nothing here runs until WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID
 * are set. Setup steps: docs/whatsapp-owner-updates.md.
 */
import crypto from "node:crypto";

export const WHATSAPP_GRAPH_VERSION = process.env.WHATSAPP_GRAPH_VERSION || "v23.0";
export const OWNER_UPDATE_TEMPLATE = process.env.WHATSAPP_TEMPLATE_NAME || "library_details_update";
export const OWNER_UPDATE_TEMPLATE_LANGUAGE = process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en";

export function whatsappConfigured() {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/**
 * Indian mobile number in E.164 (+91XXXXXXXXXX), or null. Landlines are
 * dropped: they almost never have WhatsApp, and a failed send costs quality.
 */
export function toIndianMobile(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0091")) digits = digits.slice(4);
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** Lowercase hex, because the site redirects any path with capitals to lowercase. */
export function newOutreachToken() {
  return crypto.randomBytes(20).toString("hex");
}

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function validMetaSignature(rawBody: string, header: string | null, appSecret: string) {
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

type SendResult = { ok: true; messageId: string } | { ok: false; error: string };

async function postMessage(body: Record<string, unknown>): Promise<SendResult> {
  const response = await fetch(
    `https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
    },
  );
  const json = (await response.json().catch(() => ({}))) as { messages?: Array<{ id: string }>; error?: { message?: string; code?: number } };
  if (!response.ok || !json.messages?.[0]?.id) {
    return { ok: false, error: json.error ? `${json.error.code ?? response.status}: ${json.error.message}` : `HTTP ${response.status}` };
  }
  return { ok: true, messageId: json.messages[0].id };
}

/**
 * The approved template: body {{1}} = library name, URL button suffix = token.
 * Template text to submit for approval is in docs/whatsapp-owner-updates.md.
 */
export function sendOwnerUpdateTemplate(toE164: string, libraryName: string, token: string) {
  return postMessage({
    to: toE164.replace("+", ""),
    type: "template",
    template: {
      name: OWNER_UPDATE_TEMPLATE,
      language: { code: OWNER_UPDATE_TEMPLATE_LANGUAGE },
      components: [
        { type: "body", parameters: [{ type: "text", text: libraryName.slice(0, 60) }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: token }] },
      ],
    },
  });
}

/** Free-text reply; only allowed within 24 hours of the owner's last message. */
export function sendText(toE164: string, text: string) {
  return postMessage({ to: toE164.replace("+", ""), type: "text", text: { body: text, preview_url: true } });
}

export const OPT_OUT_WORDS = /^(stop|unsubscribe|band karo|mat bhejo|no more|block)\b/i;
export const WRONG_NUMBER_WORDS = /\b(wrong number|not my library|galat number|not mine)\b/i;
