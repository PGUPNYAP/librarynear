/**
 * Offers, as in FocusX: they change a plan's price (or add free days) by
 * themselves. If several fit, the one worth most to the student applies; they
 * are never added together. Pure, so forms and pages agree.
 *
 * LibraryNear takes no payments, so FocusX's booking-only parts are left out:
 * offer codes, use limits, once per student.
 */

export type OfferKind = "PERCENT" | "AMOUNT" | "PRICE" | "EXTRA_DAYS";
export type OfferAudience = "EVERYONE" | "NEW" | "RENEWAL";

export const OFFER_KINDS = [["PERCENT", "% off"], ["AMOUNT", "₹ off"], ["PRICE", "Fixed price"], ["EXTRA_DAYS", "Extra days"]] as const;
export const OFFER_AUDIENCES = [["EVERYONE", "Everyone"], ["NEW", "New students"], ["RENEWAL", "Renewals"]] as const;
export const MAX_OFFERS = 20;

/** Stored on library_branches.offers. */
export type OfferDraft = {
  key: string;
  name: string;
  kind: OfferKind;
  /** PERCENT: percent (0.1 to 99). AMOUNT and PRICE: rupees. EXTRA_DAYS: days. */
  value: number;
  badge: string | null;
  description: string | null;
  /** Shown in a banner above the plans. */
  highlight: boolean;
  audience: OfferAudience;
  all_plans: boolean;
  plan_keys: string[];
  /** YYYY-MM-DD, India time. Null: from now / until turned off. */
  starts_on: string | null;
  ends_on: string | null;
  is_active: boolean;
};

export type PricedPlan = { key: string; basePrice: number; discountPercent: number; days: number };

export type PlanPrice = {
  /** Price before any discount, rupees. */
  list: number;
  price: number;
  discountPercent: number;
  bonusDays: number;
  offer: OfferDraft | null;
};

/** An offer never makes a plan free. */
const MIN_PRICE = 1;

function withoutOffer(plan: PricedPlan): PlanPrice {
  return {
    list: plan.basePrice,
    price: Math.floor((plan.basePrice * (100 - plan.discountPercent)) / 100),
    discountPercent: plan.discountPercent,
    bonusDays: 0,
    offer: null,
  };
}

function forPlan(offer: OfferDraft, plan: PricedPlan) {
  return offer.all_plans && offer.kind !== "PRICE" ? true : offer.plan_keys.includes(plan.key);
}

/** Null when the offer is not for this plan, or would not make it better. */
export function applyOffer(plan: PricedPlan, offer: OfferDraft): PlanPrice | null {
  if (!forPlan(offer, plan)) return null;
  const own = withoutOffer(plan);
  if (offer.kind === "EXTRA_DAYS") return offer.value > 0 ? { ...own, bonusDays: Math.round(offer.value), offer } : null;
  const price = Math.round(
    offer.kind === "PERCENT" ? plan.basePrice - (plan.basePrice * offer.value) / 100
      : offer.kind === "AMOUNT" ? plan.basePrice - offer.value
        : offer.value,
  );
  if (price < MIN_PRICE || price >= own.price) return null;
  const discountPercent = Math.max(own.discountPercent, offer.kind === "PERCENT" ? offer.value : 0);
  return { ...own, price, discountPercent, offer };
}

/** What the student gains, in rupees. Free days count at the plan's daily price. */
function gain(plan: PricedPlan, price: PlanPrice): number {
  return withoutOffer(plan).price - price.price + (price.price * price.bonusDays) / Math.max(1, plan.days);
}

export function bestPrice(plan: PricedPlan, offers: OfferDraft[]): PlanPrice {
  let best = withoutOffer(plan);
  for (const offer of offers) {
    const price = applyOffer(plan, offer);
    if (price && gain(plan, price) > gain(plan, best)) best = price;
  }
  return best;
}

export function offerLabel({ kind, value }: Pick<OfferDraft, "kind" | "value">): string {
  const rupees = `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  if (kind === "PERCENT") return `${value}% off`;
  if (kind === "AMOUNT") return `${rupees} off`;
  if (kind === "PRICE") return `Only ${rupees}`;
  return `${value} extra day${value === 1 ? "" : "s"} free`;
}

/** Today in India, YYYY-MM-DD. */
export function todayIST(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(now);
}

/** Within its dates. Dates are whole days: the last day counts. */
export function withinDays(from: string | null | undefined, to: string | null | undefined, today = todayIST()): boolean {
  return (!from || from <= today) && (!to || to >= today);
}

export function isLive(offer: OfferDraft, today = todayIST()): boolean {
  return offer.is_active && withinDays(offer.starts_on, offer.ends_on, today);
}

/** "31 Dec" */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

const KIND_SET = new Set<string>(OFFER_KINDS.map(([kind]) => kind));
const AUDIENCE_SET = new Set<string>(OFFER_AUDIENCES.map(([audience]) => audience));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(value: unknown, max: number): string | null {
  const clean = String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return clean || null;
}

/** Offers as stored, read safely. Anything unreadable is dropped. */
export function readOffers(value: unknown): OfferDraft[] {
  if (!Array.isArray(value)) return [];
  const offers: OfferDraft[] = [];
  for (const raw of value.slice(0, MAX_OFFERS)) {
    const item = raw as Partial<OfferDraft> | null;
    if (!item || typeof item !== "object") continue;
    const name = text(item.name, 60);
    const kind = String(item.kind ?? "");
    const value = Number(item.value);
    if (!name || !KIND_SET.has(kind) || !Number.isFinite(value) || value <= 0) continue;
    offers.push({
      key: text(item.key, 64) ?? `offer-${offers.length}`,
      name,
      kind: kind as OfferKind,
      value,
      badge: text(item.badge, 24),
      description: text(item.description, 160),
      highlight: item.highlight !== false,
      audience: AUDIENCE_SET.has(String(item.audience)) ? (item.audience as OfferAudience) : "EVERYONE",
      all_plans: kind === "PRICE" ? false : item.all_plans !== false,
      plan_keys: Array.isArray(item.plan_keys) ? item.plan_keys.map((k) => String(k).slice(0, 64)).slice(0, 50) : [],
      starts_on: typeof item.starts_on === "string" && DAY.test(item.starts_on) ? item.starts_on : null,
      ends_on: typeof item.ends_on === "string" && DAY.test(item.ends_on) ? item.ends_on : null,
      is_active: item.is_active !== false,
    });
  }
  return offers;
}
