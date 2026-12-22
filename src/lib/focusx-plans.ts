import { getDurationLabel } from "@/lib/library-plans";

/** One bookable plan, as GET focusx.in/api/public/libraries returns it. Prices are rupees. */
export type FocusxPlan = {
  id: string;
  name: string;
  reservedSeat: boolean;
  hoursPerDay: number | null;
  validityDays: number;
  price: number;
  discountPercent: number;
  finalPrice: number;
};

export type FocusxLibrary = {
  id: string;
  name: string;
  address: string | null;
  locality: string | null;
  city: string | null;
  district?: string | null;
  state?: string | null;
  pinCode?: string | null;
  googleMapsUrl?: string | null;
  openingTime?: string | null;
  closingTime?: string | null;
  description?: string | null;
  facilities?: string[] | null;
  photos?: string[] | null;
  totalSeats?: number | null;
  /** Only sent with the shared secret. */
  phone?: string | null;
  whatsapp?: string | null;
  phones?: string[];
  plans: FocusxPlan[];
};

/** A day pass or odd length, stored on the library itself (library_branches.focusx_other_plans). */
export type FocusxOtherPlan = {
  focusx_plan_id: string;
  duration_label: string;
  seat_type: "reserved" | "unreserved";
  hours_per_day: number;
  price: number;
  base_price: number;
  discount_percentage: number;
};

/** 30, 90, 180, 360 and 365 days are 1, 3, 6, 12 and 12 months. Anything not close to whole months is null. */
export function wholeMonths(days: number): number | null {
  if (days >= 360 && days <= 366) return 12;
  const months = Math.round(days / 30.4);
  return months >= 1 && months <= 11 && Math.abs(days - months * 30) <= months ? months : null;
}

export function mapFocusxPlans(plans: FocusxPlan[]) {
  const monthly: Array<FocusxOtherPlan & { plan_name: string; duration_key: string; sort_order: number }> = [];
  const other: FocusxOtherPlan[] = [];

  const sorted = [...plans]
    .filter((plan) => plan.finalPrice > 0)
    .sort((a, b) => a.validityDays - b.validityDays || a.finalPrice - b.finalPrice);
  for (const plan of sorted) {
    const months = wholeMonths(plan.validityDays);
    const seat_type = plan.reservedSeat ? ("reserved" as const) : ("unreserved" as const);
    const row = {
      focusx_plan_id: plan.id,
      duration_label: months ? getDurationLabel(`${months}_month`) : `${plan.validityDays} ${plan.validityDays === 1 ? "day" : "days"}`,
      seat_type,
      // 24 is how the rest of the site stores "full day".
      hours_per_day: Math.min(24, Math.max(1, Math.round(plan.hoursPerDay ?? 24))),
      // FocusX's own final price, never worked out again here.
      price: Math.round(plan.finalPrice),
      base_price: Math.round(plan.price),
      discount_percentage: Math.min(100, Math.max(0, Math.round(plan.discountPercent))),
    };
    if (months) {
      monthly.push({
        ...row,
        plan_name: `Regular • ${row.duration_label} • ${plan.reservedSeat ? "Reserved" : "Unreserved"}`,
        duration_key: `${months}_month`,
        sort_order: monthly.length,
      });
    } else {
      other.push(row);
    }
  }
  return { monthly, other };
}

const GENERIC_WORDS = new Set(["the", "library", "libraries", "study", "reading", "room", "centre", "center", "point", "and", "self", "new"]);

/** The word most likely to find the same library by name: "Shree Balaji Library" -> "balaji". */
export function distinctiveWord(name: string): string | null {
  const words = name.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  return words.filter((word) => !GENERIC_WORDS.has(word)).sort((a, b) => b.length - a.length)[0] ?? null;
}
