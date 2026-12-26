/**
 * Plans, time slots and offers as the forms edit them: FocusX's plan editor,
 * kept as strings while typing. Pure code: the browser uses it for instant
 * errors and the server runs the same checks again before saving.
 */
import {
  MAX_FEE_PLANS,
  countWords,
  daysFromDurationKey,
  normalizePlanDraft,
  normalizePlanDrafts,
  type LibraryPlanDraft,
} from "@/lib/library-plans";
import { MAX_OFFERS, OFFER_AUDIENCES, OFFER_KINDS, readOffers, type OfferAudience, type OfferDraft, type OfferKind } from "@/lib/offers";
import { hoursOverlap, toClock, toMinutes, type SlotWindow } from "@/lib/plan-slots";

export type HoursChoice = "any" | "hours" | "slots";

export type PlanRow = {
  key: string;
  title: string;
  base_price: string;
  discount_percentage: string;
  validity_days: string;
  seat_type: string;
  hours_mode: HoursChoice;
  hours_per_day: string;
  slot_keys: string[];
  /** An offer plan: shown first, with its own label and line of text. */
  highlight: boolean;
  offer_name: string;
  description: string;
  sale_from: string;
  sale_to: string;
};

export type SlotRow = { key: string; name: string; start: string; end: string };

export type OfferRow = {
  key: string;
  name: string;
  kind: OfferKind;
  value: string;
  badge: string;
  description: string;
  highlight: boolean;
  audience: OfferAudience;
  all_plans: boolean;
  plan_keys: string[];
  from: string;
  to: string;
  is_active: boolean;
};

export type PricingValues = { plans: PlanRow[]; slots: SlotRow[]; offers: OfferRow[] };
export type PricingErrors = Record<string, string>;

export const MAX_SLOTS = 12;
const MAX_PRICE = 1_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

let counter = 0;
function newKey(prefix: string) {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

export function newPlanRow(partial: Partial<PlanRow> = {}): PlanRow {
  return {
    key: newKey("plan"),
    title: "",
    base_price: "",
    discount_percentage: "",
    validity_days: "30",
    seat_type: "unreserved",
    hours_mode: "any",
    hours_per_day: "",
    slot_keys: [],
    highlight: false,
    offer_name: "",
    description: "",
    sale_from: "",
    sale_to: "",
    ...partial,
  };
}

export function newSlotRow(partial: Partial<SlotRow> = {}): SlotRow {
  return { key: newKey("slot"), name: "", start: "", end: "", ...partial };
}

export function newOfferRow(partial: Partial<OfferRow> = {}): OfferRow {
  return {
    key: newKey("offer"),
    name: "",
    kind: "PERCENT",
    value: "",
    badge: "",
    description: "",
    highlight: true,
    audience: "EVERYONE",
    all_plans: true,
    plan_keys: [],
    from: "",
    to: "",
    is_active: true,
    ...partial,
  };
}

export function emptyPricing(): PricingValues {
  return { plans: [], slots: [], offers: [] };
}

const slotId = (w: SlotWindow) => `${w.name}|${w.start}|${w.end}`;

/** The form starts from what is saved. Slots are kept on each plan, so the list of slots is gathered from them. */
export function pricingFromSaved(plans: unknown, offers: unknown = []): PricingValues {
  const drafts = normalizePlanDrafts(
    Array.isArray(plans)
      ? plans.map((plan) => {
          const row = plan as Record<string, unknown>;
          return { ...row, validity_days: row.validity_days ?? daysFromDurationKey(row.duration_key as string | null) };
        })
      : [],
  );
  const slots: SlotRow[] = [];
  const slotKeys = new Map<string, string>();
  for (const plan of drafts) {
    for (const window of plan.slots) {
      const id = slotId(window);
      if (slotKeys.has(id)) continue;
      const key = `slot-${slots.length + 1}`;
      slotKeys.set(id, key);
      slots.push({ key, name: window.name, start: toClock(window.start), end: toClock(window.end) });
    }
  }
  const rows = drafts.map((plan, index): PlanRow => ({
    key: plan.plan_key || `plan-${index + 1}`,
    title: plan.title,
    base_price: String(plan.base_price),
    discount_percentage: plan.discount_percentage ? String(plan.discount_percentage) : "",
    validity_days: String(plan.validity_days),
    seat_type: plan.seat_type,
    hours_mode: plan.slots.length ? "slots" : plan.hours_per_day < 24 ? "hours" : "any",
    hours_per_day: plan.slots.length || plan.hours_per_day >= 24 ? "" : String(plan.hours_per_day),
    slot_keys: plan.slots.map((window) => slotKeys.get(slotId(window))!).filter(Boolean),
    highlight: plan.plan_category === "offer",
    offer_name: plan.offer_name,
    description: plan.description,
    sale_from: plan.sale_starts_on ?? "",
    sale_to: plan.sale_ends_on ?? "",
  }));
  const offerRows = readOffers(offers).map((offer): OfferRow => ({
    key: offer.key,
    name: offer.name,
    kind: offer.kind,
    value: String(offer.value),
    badge: offer.badge ?? "",
    description: offer.description ?? "",
    highlight: offer.highlight,
    audience: offer.audience,
    all_plans: offer.all_plans,
    plan_keys: offer.plan_keys,
    from: offer.starts_on ?? "",
    to: offer.ends_on ?? "",
    is_active: offer.is_active,
  }));
  return { plans: rows, slots, offers: offerRows };
}

export function isBlankPlanRow(row: PlanRow) {
  return !row.base_price.trim() && !row.title.trim() && !row.description.trim() && !row.offer_name.trim() && !row.discount_percentage.trim();
}

const isBlankSlot = (row: SlotRow) => !row.name.trim() && !row.start && !row.end;
const isBlankOffer = (row: OfferRow) => !row.name.trim() && !row.value.trim();

function wholeNumber(raw: string, min: number, max: number) {
  const value = Number(raw);
  return raw.trim() !== "" && Number.isInteger(value) && value >= min && value <= max;
}

function checkDates(from: string, to: string, prefix: string, errors: PricingErrors) {
  if (from && !DAY.test(from)) errors[`${prefix}.from`] = "Pick a date.";
  if (to && !DAY.test(to)) errors[`${prefix}.to`] = "Pick a date.";
  else if (from && to && to < from) errors[`${prefix}.to`] = "The last day is before the first.";
}

export function validatePricing(values: PricingValues, errors: PricingErrors) {
  const slots = values.slots.filter((row) => !isBlankSlot(row));
  const slotKeys = new Set(slots.map((row) => row.key));
  const names = new Map<string, number>();
  values.slots.forEach((row, index) => {
    if (isBlankSlot(row)) return;
    const prefix = `slots.${index}`;
    const name = row.name.trim();
    if (!name) errors[`${prefix}.name`] = "Give the slot a name, like Morning.";
    else if (name.length > 40) errors[`${prefix}.name`] = "Keep the name under 40 characters.";
    else if (names.has(name.toLowerCase())) errors[`${prefix}.name`] = `Same name as slot ${names.get(name.toLowerCase())! + 1}.`;
    else names.set(name.toLowerCase(), index);
    const start = toMinutes(row.start);
    const end = toMinutes(row.end);
    if (start === null) errors[`${prefix}.start`] = "Pick a start time.";
    if (end === null) errors[`${prefix}.end`] = "Pick an end time.";
    else if (start !== null && start === end) errors[`${prefix}.end`] = "It ends when it starts.";
  });
  if (slots.length > MAX_SLOTS) errors.slots = `Add at most ${MAX_SLOTS} slots.`;

  const seen = new Map<string, number>();
  let filled = 0;
  values.plans.forEach((row, index) => {
    if (isBlankPlanRow(row)) return;
    filled += 1;
    const prefix = `plans.${index}`;
    if (row.title.length > 120) errors[`${prefix}.title`] = "Keep the name under 120 characters.";
    if (!row.base_price.trim()) errors[`${prefix}.base_price`] = "Enter the price.";
    else if (!wholeNumber(row.base_price, 1, MAX_PRICE)) errors[`${prefix}.base_price`] = "Enter a whole rupee amount, like 2500.";
    if (row.discount_percentage.trim() && !wholeNumber(row.discount_percentage, 0, 99)) errors[`${prefix}.discount_percentage`] = "Discount must be 0 to 99%.";
    if (!wholeNumber(row.validity_days, 1, 3650)) errors[`${prefix}.validity_days`] = "Days must be 1 to 3650.";
    if (row.seat_type !== "reserved" && row.seat_type !== "unreserved") errors[`${prefix}.seat_type`] = "Choose the seat.";
    if (row.hours_mode === "hours" && !wholeNumber(row.hours_per_day, 1, 23)) errors[`${prefix}.hours_per_day`] = "Hours must be 1 to 23.";
    if (row.hours_mode === "slots") {
      const picked = row.slot_keys.filter((key) => slotKeys.has(key));
      if (!picked.length) errors[`${prefix}.slot_keys`] = slots.length ? "Tick at least one slot, or choose any time." : "Add a slot first, or choose any time.";
    }
    if (countWords(row.description) > 30) errors[`${prefix}.description`] = "Keep the note to 30 words.";
    if (row.highlight) {
      if (row.offer_name.length > 24) errors[`${prefix}.offer_name`] = "Keep the label under 24 characters.";
      checkDates(row.sale_from, row.sale_to, prefix, errors);
    }
    const hoursKey = row.hours_mode === "slots" ? [...row.slot_keys].sort().join(",") : row.hours_mode === "hours" ? row.hours_per_day : "any";
    const identity = [row.title.trim().toLowerCase(), row.validity_days, row.seat_type, row.hours_mode, hoursKey, row.highlight, row.offer_name.trim().toLowerCase()].join("|");
    const earlier = seen.get(identity);
    if (earlier !== undefined) errors[`${prefix}.validity_days`] = `Same as plan ${earlier + 1}. Change it or remove one.`;
    else seen.set(identity, index);
  });
  if (filled > MAX_FEE_PLANS) errors.plans = `Add at most ${MAX_FEE_PLANS} plans.`;

  const planKeys = new Set(values.plans.filter((row) => !isBlankPlanRow(row)).map((row) => row.key));
  let offers = 0;
  values.offers.forEach((row, index) => {
    if (isBlankOffer(row)) return;
    offers += 1;
    const prefix = `offers.${index}`;
    const name = row.name.trim();
    if (!name) errors[`${prefix}.name`] = "Give the offer a name, like New Year offer.";
    else if (name.length > 60) errors[`${prefix}.name`] = "Keep the name under 60 characters.";
    if (!OFFER_KINDS.some(([kind]) => kind === row.kind)) errors[`${prefix}.kind`] = "Choose the kind of offer.";
    const value = Number(row.value);
    if (!row.value.trim() || !Number.isFinite(value) || value <= 0) errors[`${prefix}.value`] = "Enter the amount.";
    else if (row.kind === "PERCENT" && (value > 99 || Math.round(value * 10) !== value * 10)) errors[`${prefix}.value`] = "Percent must be up to 99, like 10 or 12.5.";
    else if ((row.kind === "AMOUNT" || row.kind === "PRICE") && !wholeNumber(row.value, 1, MAX_PRICE)) errors[`${prefix}.value`] = "Enter a whole rupee amount.";
    else if (row.kind === "EXTRA_DAYS" && !wholeNumber(row.value, 1, 365)) errors[`${prefix}.value`] = "Free days must be 1 to 365.";
    if (!OFFER_AUDIENCES.some(([audience]) => audience === row.audience)) errors[`${prefix}.audience`] = "Choose who can use it.";
    const allPlans = row.all_plans && row.kind !== "PRICE";
    if (!allPlans && !row.plan_keys.some((key) => planKeys.has(key))) errors[`${prefix}.plan_keys`] = planKeys.size ? "Tick at least one plan." : "Add a plan first.";
    if (row.badge.length > 24) errors[`${prefix}.badge`] = "Keep the label under 24 characters.";
    if (row.description.length > 160) errors[`${prefix}.description`] = "Keep it under 160 characters.";
    checkDates(row.from, row.to, prefix, errors);
  });
  if (offers > MAX_OFFERS) errors.offers = `Add at most ${MAX_OFFERS} offers.`;
}

/** Database-ready plans and offers. Call only after validatePricing found nothing. */
export function cleanPricing(values: PricingValues): { plans: LibraryPlanDraft[]; offers: OfferDraft[] } {
  const slotWindows = new Map<string, SlotWindow>();
  for (const row of values.slots) {
    const start = toMinutes(row.start);
    const end = toMinutes(row.end);
    if (row.name.trim() && start !== null && end !== null && start !== end) slotWindows.set(row.key, { name: row.name.trim(), start, end });
  }
  const plans = values.plans
    .filter((row) => !isBlankPlanRow(row))
    .map((row) =>
      normalizePlanDraft({
        plan_key: row.key,
        title: row.title,
        validity_days: Number(row.validity_days),
        plan_category: row.highlight ? "offer" : "regular",
        seat_type: row.seat_type as LibraryPlanDraft["seat_type"],
        hours_per_day: row.hours_mode === "hours" ? Number(row.hours_per_day) : 24,
        slots: row.hours_mode === "slots" ? row.slot_keys.map((key) => slotWindows.get(key)).filter((w): w is SlotWindow => Boolean(w)) : [],
        base_price: Number(row.base_price),
        discount_percentage: Number(row.discount_percentage || 0),
        offer_name: row.highlight ? row.offer_name : "",
        description: row.description,
        sale_starts_on: row.highlight ? row.sale_from || null : null,
        sale_ends_on: row.highlight ? row.sale_to || null : null,
      }),
    );
  const planKeys = new Set(plans.map((plan) => plan.plan_key));
  const offers = readOffers(
    values.offers
      .filter((row) => !isBlankOffer(row))
      .map((row) => ({
        key: row.key,
        name: row.name,
        kind: row.kind,
        value: Number(row.value),
        badge: row.badge,
        description: row.highlight ? row.description : "",
        highlight: row.highlight,
        audience: row.audience,
        all_plans: row.all_plans && row.kind !== "PRICE",
        plan_keys: row.all_plans && row.kind !== "PRICE" ? [] : row.plan_keys.filter((key) => planKeys.has(key)),
        starts_on: row.from || null,
        ends_on: row.to || null,
        is_active: row.is_active,
      })),
  );
  return { plans, offers };
}

/** For "what changed": the saved meaning, not the typing. */
export function pricingShape(values: PricingValues) {
  const { plans, offers } = cleanPricing(values);
  return { plans: JSON.stringify(plans), offers: JSON.stringify(offers) };
}

/** Slots in use that overlap: allowed, but worth a note. */
export function overlappingSlots(slots: SlotRow[], row: SlotRow): SlotRow[] {
  const start = toMinutes(row.start);
  const end = toMinutes(row.end);
  if (start === null || end === null || start === end) return [];
  return slots.filter((other) => {
    if (other.key === row.key) return false;
    const s = toMinutes(other.start);
    const e = toMinutes(other.end);
    return s !== null && e !== null && s !== e && hoursOverlap({ start, end }, { start: s, end: e });
  });
}

const str = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
const keys = (value: unknown) => (Array.isArray(value) ? value.filter((k): k is string => typeof k === "string").map((k) => k.slice(0, 64)).slice(0, 50) : []);

/** What a browser sent, coerced to the right shape. Servers call this before validatePricing. */
export function readPricingInput(input: unknown): PricingValues {
  const raw = (input ?? {}) as Partial<Record<keyof PricingValues, unknown>>;
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value.slice(0, max) : []).map((item) => (item ?? {}) as Record<string, unknown>);
  return {
    plans: list(raw.plans, MAX_FEE_PLANS + 1).map((row) => ({
      key: str(row.key, 64) || newKey("plan"),
      title: str(row.title, 200),
      base_price: str(row.base_price, 12),
      discount_percentage: str(row.discount_percentage, 6),
      validity_days: str(row.validity_days, 6),
      seat_type: str(row.seat_type, 20),
      hours_mode: row.hours_mode === "hours" || row.hours_mode === "slots" ? row.hours_mode : "any",
      hours_per_day: str(row.hours_per_day, 4),
      slot_keys: keys(row.slot_keys),
      highlight: row.highlight === true,
      offer_name: str(row.offer_name, 100),
      description: str(row.description, 600),
      sale_from: str(row.sale_from, 10),
      sale_to: str(row.sale_to, 10),
    })),
    slots: list(raw.slots, MAX_SLOTS + 1).map((row) => ({ key: str(row.key, 64) || newKey("slot"), name: str(row.name, 80), start: str(row.start, 5), end: str(row.end, 5) })),
    offers: list(raw.offers, MAX_OFFERS + 1).map((row) => ({
      key: str(row.key, 64) || newKey("offer"),
      name: str(row.name, 100),
      kind: (OFFER_KINDS.some(([kind]) => kind === row.kind) ? row.kind : "PERCENT") as OfferKind,
      value: str(row.value, 12),
      badge: str(row.badge, 60),
      description: str(row.description, 300),
      highlight: row.highlight === true,
      audience: (OFFER_AUDIENCES.some(([audience]) => audience === row.audience) ? row.audience : "EVERYONE") as OfferAudience,
      all_plans: row.all_plans !== false,
      plan_keys: keys(row.plan_keys),
      from: str(row.from, 10),
      to: str(row.to, 10),
      is_active: row.is_active !== false,
    })),
  };
}

/** Errors for plans, slots and offers only. */
export function pricingErrors(values: PricingValues): PricingErrors {
  const errors: PricingErrors = {};
  validatePricing(values, errors);
  return errors;
}
