"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";

export type BookablePlan = {
  focusxPlanId: string;
  duration: string;
  reserved: boolean;
  hoursPerDay: number | null;
  price: number;
  basePrice: number;
};

function rupees(value: number) {
  return `₹${value.toLocaleString("en-IN")}`;
}

/** Plans of a library linked to FocusX. Book now opens FocusX with that plan already chosen. */
export function FocusxPlans({ focusxUrl, focusxLibraryId, slug, plans }: { focusxUrl: string; focusxLibraryId: string; slug: string; plans: BookablePlan[] }) {
  // Plans arrive shortest first, so the groups do too, with day passes last.
  const durations = [...new Set(plans.map((plan) => plan.duration))];
  const [selected, setSelected] = useState(durations[0]);
  const shown = plans.filter((plan) => plan.duration === selected).sort((a, b) => a.price - b.price);

  return (
    <section id="plans" aria-label="Plans" className="mb-6 scroll-mt-24">
      <h2 className="text-lg font-bold text-black">Book a plan</h2>

      <div role="group" aria-label="Plan length" className="mt-3 flex flex-wrap gap-2">
        {durations.map((duration) => (
          <button
            key={duration}
            type="button"
            aria-pressed={duration === selected}
            onClick={() => setSelected(duration)}
            className={`min-h-9 rounded-full border px-3 text-sm font-semibold transition-colors ${
              duration === selected ? "border-primary bg-primary text-white" : "border-border bg-white text-black hover:border-primary"
            }`}
          >
            {duration}
          </button>
        ))}
      </div>

      <ul className="mt-2 divide-y divide-border">
        {shown.map((plan) => {
          const hours = !plan.hoursPerDay || plan.hoursPerDay >= 24 ? "Full day" : `${plan.hoursPerDay} hours a day`;
          return (
            <li key={plan.focusxPlanId} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-lg font-bold text-black">
                  {rupees(plan.price)}
                  {plan.basePrice > plan.price ? (
                    <s className="ml-2 text-sm font-normal text-muted-foreground">
                      <span className="sr-only">Was </span>
                      {rupees(plan.basePrice)}
                    </s>
                  ) : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  {hours}, {plan.reserved ? "your own seat" : "any free seat"}
                </p>
              </div>
              <a
                href={`${focusxUrl}/library/${focusxLibraryId}?plan=${encodeURIComponent(plan.focusxPlanId)}&from=librarynear`}
                onClick={() => track("focusx_book_now", { slug, duration: plan.duration, price: plan.price })}
                aria-label={`Book now: ${plan.duration}, ${hours}, ${rupees(plan.price)}`}
                className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary/90"
              >
                Book now
              </a>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">You&apos;ll finish booking on FocusX, our booking site.</p>
    </section>
  );
}
