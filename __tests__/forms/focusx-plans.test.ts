import { describe, expect, it } from "vitest";

import { distinctiveWord, mapFocusxPlans, wholeMonths, type FocusxPlan } from "@/lib/focusx-plans";

const plan = (over: Partial<FocusxPlan>): FocusxPlan => ({
  id: "p", name: "Plan", reservedSeat: false, hoursPerDay: null, validityDays: 30,
  price: 1200, discountPercent: 0, finalPrice: 1200, ...over,
});

describe("FocusX plans on LibraryNear", () => {
  it("reads plan lengths as whole months, and leaves odd lengths alone", () => {
    expect([30, 31, 90, 92, 180, 360, 365].map(wholeMonths)).toEqual([1, 1, 3, 3, 6, 12, 12]);
    expect([1, 7, 15, 28, 45, 400].map(wholeMonths)).toEqual([null, null, null, null, null, null]);
  });

  it("uses FocusX's final price, not its own sum", () => {
    const { monthly } = mapFocusxPlans([plan({ price: 1200, discountPercent: 10, finalPrice: 1080 })]);
    expect(monthly[0]).toMatchObject({ price: 1080, base_price: 1200, discount_percentage: 10, duration_key: "1_month", hours_per_day: 24 });
  });

  it("keeps day passes out of the monthly fees, so they never become the 'from' price", () => {
    const { monthly, other } = mapFocusxPlans([plan({ id: "day", validityDays: 1, price: 50, finalPrice: 50 }), plan({ id: "month" })]);
    expect(monthly.map((row) => row.focusx_plan_id)).toEqual(["month"]);
    expect(other).toMatchObject([{ focusx_plan_id: "day", duration_label: "1 day", price: 50 }]);
  });

  it("drops free plans and sorts by length, then price", () => {
    const { monthly } = mapFocusxPlans([
      plan({ id: "q", validityDays: 90 }), plan({ id: "free", finalPrice: 0 }),
      plan({ id: "b", finalPrice: 900 }), plan({ id: "a", finalPrice: 800, reservedSeat: true }),
    ]);
    expect(monthly.map((row) => row.focusx_plan_id)).toEqual(["a", "b", "q"]);
    expect(monthly.map((row) => row.sort_order)).toEqual([0, 1, 2]);
    expect(monthly[0].seat_type).toBe("reserved");
  });

  it("finds the word that identifies a library", () => {
    expect(distinctiveWord("Shree Balaji Library")).toBe("balaji");
    expect(distinctiveWord("The Study Library")).toBeNull();
  });
});
