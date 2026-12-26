import { minutesCovered, readWindows, type SlotWindow } from "@/lib/plan-slots";

export const PLAN_CATEGORY_OPTIONS = [
  { value: "regular", label: "Regular" },
  { value: "offer", label: "Offer" },
] as const;

export const DURATION_OPTIONS = [
  { value: "1_month", label: "1 Month" },
  { value: "2_month", label: "2 Months" },
  { value: "3_month", label: "Quarterly" },
  { value: "4_month", label: "4 Months" },
  { value: "5_month", label: "5 Months" },
  { value: "6_month", label: "Half Yearly" },
  { value: "7_month", label: "7 Months" },
  { value: "8_month", label: "8 Months" },
  { value: "9_month", label: "9 Months" },
  { value: "10_month", label: "10 Months" },
  { value: "11_month", label: "11 Months" },
  { value: "12_month", label: "Yearly" },
] as const;

export const SEAT_TYPE_OPTIONS = [
  { value: "unreserved", label: "Unreserved" },
  { value: "reserved", label: "Reserved" },
] as const;

export type PlanCategory = (typeof PLAN_CATEGORY_OPTIONS)[number]["value"];
export type DurationKey = (typeof DURATION_OPTIONS)[number]["value"];
export type SeatType = (typeof SEAT_TYPE_OPTIONS)[number]["value"];

export type LibraryPlanDraft = {
  /** Stays the same across saves, so offers can point at a plan. */
  plan_key: string;
  /** The library's own name for it, such as "Exam season pass". Empty: built from its length. */
  title: string;
  /** How long it lasts. Month plans are 30 days a month, yearly 365. */
  validity_days: number;
  /** Null for plans that aren't whole months (day passes, 15 days). */
  duration_key: DurationKey | null;
  plan_category: PlanCategory;
  duration_label: string;
  seat_type: SeatType;
  hours_per_day: number;
  description: string;
  base_price: number;
  discount_percentage: number;
  discounted_price: number;
  offer_name: string;
  /** The hours it includes. Empty: any time of the day. */
  slots: SlotWindow[];
  /** Offer plans only: when it can be bought, YYYY-MM-DD. */
  sale_starts_on: string | null;
  sale_ends_on: string | null;
};

export const DEFAULT_PLAN: LibraryPlanDraft = {
  plan_key: "",
  title: "",
  validity_days: 30,
  plan_category: "regular",
  duration_key: "1_month",
  duration_label: "1 Month",
  seat_type: "unreserved",
  hours_per_day: 1,
  description: "",
  base_price: 0,
  discount_percentage: 0,
  discounted_price: 0,
  offer_name: "",
  slots: [],
  sale_starts_on: null,
  sale_ends_on: null,
};

/** 30, 90, 180, 360 and 365 days are 1, 3, 6, 12 and 12 months. Anything not close to whole months is null. */
export function wholeMonths(days: number): number | null {
  if (days >= 360 && days <= 366) return 12;
  const months = Math.round(days / 30.4);
  return months >= 1 && months <= 11 && Math.abs(days - months * 30) <= months ? months : null;
}

export function daysFromDurationKey(durationKey: string | null | undefined): number {
  const months = /^(\d+)_month$/.exec(durationKey ?? "")?.[1];
  if (!months) return 30;
  return months === "12" ? 365 : Number(months) * 30;
}

/** "1 Month", "Quarterly", "1 Day", "15 Days", "1 Week". */
export function lengthLabel(days: number): string {
  const months = wholeMonths(days);
  if (months) return getDurationLabel(`${months}_month`);
  if (days % 7 === 0 && days <= 28) return days === 7 ? "1 Week" : `${days / 7} Weeks`;
  return days === 1 ? "1 Day" : `${days} Days`;
}

/** Day passes and weekly plans aren't monthly fees: keep them out of "from ₹X a month". */
export function isMonthlyOrLonger(plan: { validity_days?: number | null }): boolean {
  return (plan.validity_days ?? 30) >= 28;
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

export function getDurationLabel(durationKey: string | null | undefined) {
  return (
    DURATION_OPTIONS.find((option) => option.value === durationKey)?.label ??
    "1 Month"
  );
}

export function countWords(value: string) {
  return value.trim() ? value.trim().split(/\s+/).length : 0;
}

export function limitWords(value: string, maxWords: number) {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return value.trim();
  return words.slice(0, maxWords).join(" ");
}

export function calculateDiscountedPrice(basePrice: number, discountPercentage: number) {
  const price = Math.max(0, Math.floor(basePrice || 0));
  const discount = clampInt(discountPercentage, 0, 100, 0);
  return Math.floor((price * (100 - discount)) / 100);
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const asDay = (value: unknown) => (typeof value === "string" && DAY_PATTERN.test(value) ? value : null);

export function normalizePlanDraft(input: Partial<LibraryPlanDraft> | null | undefined): LibraryPlanDraft {
  const rawDays = Number.parseInt(String(input?.validity_days ?? ""), 10);
  const validityDays = Number.isFinite(rawDays) && rawDays >= 1 ? Math.min(3650, rawDays) : daysFromDurationKey(input?.duration_key);
  const months = wholeMonths(validityDays);
  const durationKey = (months ? `${months}_month` : null) as DurationKey | null;
  const planCategory = (input?.plan_category &&
    PLAN_CATEGORY_OPTIONS.some((option) => option.value === input.plan_category)
      ? input.plan_category
      : DEFAULT_PLAN.plan_category) as PlanCategory;
  const seatType = (input?.seat_type &&
    SEAT_TYPE_OPTIONS.some((option) => option.value === input.seat_type)
      ? input.seat_type
      : DEFAULT_PLAN.seat_type) as SeatType;
  const basePrice = clampInt(input?.base_price, 0, 1000000, 0);
  const discountPercentage = clampInt(input?.discount_percentage, 0, 100, 0);
  const slots = readWindows(input?.slots);
  const isOffer = planCategory === "offer";

  return {
    plan_key: normalizeText(input?.plan_key).slice(0, 64),
    title: normalizeText(input?.title).replace(/\s+/g, " ").slice(0, 120),
    validity_days: validityDays,
    plan_category: planCategory,
    duration_key: durationKey,
    duration_label: lengthLabel(validityDays),
    seat_type: seatType,
    // Slot plans: the hours their slots cover.
    hours_per_day: slots.length ? Math.min(24, Math.max(1, Math.round(minutesCovered(slots) / 60))) : clampInt(input?.hours_per_day, 1, 24, 24),
    slots,
    sale_starts_on: isOffer ? asDay(input?.sale_starts_on) : null,
    sale_ends_on: isOffer ? asDay(input?.sale_ends_on) : null,
    description: limitWords(normalizeText(input?.description), 30),
    base_price: basePrice,
    discount_percentage: discountPercentage,
    discounted_price: calculateDiscountedPrice(basePrice, discountPercentage),
    offer_name: normalizeText(input?.offer_name),
  };
}

/** Hard caps to prevent CPU/memory abuse from oversized fee-plan payloads. */
export const MAX_FEE_PLANS_JSON_BYTES = 64 * 1024;
export const MAX_FEE_PLANS = 50;

export function normalizePlanDrafts(input: unknown) {
  if (!Array.isArray(input)) return [];

  return input
    .slice(0, MAX_FEE_PLANS)
    .map((item) => normalizePlanDraft(item as Partial<LibraryPlanDraft>))
    .filter((plan) => plan.base_price > 0);
}

export function buildPlanName(plan: LibraryPlanDraft) {
  if (plan.title) return plan.title;
  const offerPrefix =
    plan.plan_category === "offer"
      ? plan.offer_name || "Offer"
      : "Regular";

  return `${offerPrefix} • ${plan.duration_label} • ${plan.seat_type === "reserved" ? "Reserved" : "Unreserved"}`;
}

export function parsePlanDraftsJson(rawValue: string | null | undefined) {
  if (!rawValue) return [];
  if (rawValue.length > MAX_FEE_PLANS_JSON_BYTES) return [];

  try {
    const parsed = JSON.parse(rawValue) as unknown;
    return normalizePlanDrafts(parsed);
  } catch {
    return [];
  }
}

export function buildLibraryFeePlanInsertRows(
  plans: LibraryPlanDraft[],
  libraryBranchId: string,
) {
  return plans.map((plan, index) => ({
    library_branch_id: libraryBranchId,
    plan_name: buildPlanName(plan),
    plan_type: plan.plan_category === "offer" ? "offer" : "standard",
    plan_category: plan.plan_category,
    duration_key: plan.duration_key,
    duration_label: plan.duration_label,
    price: plan.discounted_price,
    base_price: plan.base_price,
    discount_percentage: plan.discount_percentage,
    discounted_price: plan.discounted_price,
    currency: "INR",
    seat_type: plan.seat_type,
    hours_per_day: plan.hours_per_day,
    description: plan.description || null,
    offer_name: plan.plan_category === "offer" ? plan.offer_name || null : null,
    sort_order: index,
    is_active: true,
    plan_key: plan.plan_key || `plan-${index + 1}`,
    title: plan.title || null,
    validity_days: plan.validity_days,
    slots: plan.slots,
    sale_starts_on: plan.sale_starts_on,
    sale_ends_on: plan.sale_ends_on,
  }));
}

/**
 * A plan's price per month, for "from ₹X a month" figures. Day and week passes
 * return null so they never look like a cheap monthly fee. Plans saved before
 * lengths were stored count as one month.
 */
export function monthlyPrice(plan: { validity_days?: number | null; discounted_price?: number | null; price?: number | null }) {
  const days = plan.validity_days ?? 30;
  if (days < 28) return null;
  const total = plan.discounted_price ?? plan.price;
  if (typeof total !== "number" || Number.isNaN(total) || total <= 0) return null;
  return Math.round(total / Math.max(1, Math.round(days / 30)));
}
