"use client";

import { useMemo, useSyncExternalStore } from "react";
import { IndianRupee, Phone, Sparkles } from "lucide-react";
import { lengthLabel } from "@/lib/library-plans";
import { bestPrice, isLive, offerLabel, readOffers, shortDay, todayIST, withinDays, type PlanPrice } from "@/lib/offers";
import { readWindows, windowsLabel } from "@/lib/plan-slots";
import { toTelHref } from "@/lib/phone";
import type { Json } from "@/types/supabase";

export type PlanForDisplay = {
  id: string;
  plan_name: string;
  duration_label: string | null;
  seat_type: string | null;
  hours_per_day?: number | null;
  description: string | null;
  price: number;
  base_price?: number | null;
  discount_percentage?: number | null;
  discounted_price?: number | null;
  plan_category?: string | null;
  offer_name?: string | null;
  plan_key?: string | null;
  title?: string | null;
  validity_days?: number | null;
  slots?: Json | null;
  sale_starts_on?: string | null;
  sale_ends_on?: string | null;
};

const VISIBLE_PLANS = 6;
const noSubscribe = () => () => {};
const rupees = (amount: number) => `₹${Math.round(amount).toLocaleString("en-IN")}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One plan, laid out like FocusX's plan cards. Offer plans show their own name, label and line. */
function PlanCard({ plan, price, cheapest, today }: { plan: PlanForDisplay; price: PlanPrice; cheapest: boolean; today: string }) {
  const days = plan.validity_days ?? 30;
  const isDaily = days < 28;
  const months = isDaily ? 0 : Math.max(1, Math.round(days / 30));
  const length = lengthLabel(days);
  const highlight = plan.plan_category === "offer";
  const windows = readWindows(plan.slots);
  const badge = (highlight && plan.offer_name) || price.offer?.badge || null;
  const saving = price.offer ? offerLabel(price.offer) : price.discountPercent > 0 ? `${price.discountPercent}% off` : null;
  // The offer label is already the badge, so the plan is named by its length.
  const name = plan.title?.trim() || length;
  const saleEnds = highlight && plan.sale_ends_on && plan.sale_ends_on >= today ? shortDay(plan.sale_ends_on) : null;

  return (
    <li className={`relative flex items-stretch overflow-hidden rounded-2xl border bg-white ${highlight ? "border-primary/40" : cheapest ? "border-primary/40 ring-1 ring-primary/15" : "border-border"}`}>
      {cheapest && !badge ? (
        <span className="absolute left-4 top-0 rounded-b-md bg-primary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Lowest price</span>
      ) : null}
      <div className={`min-w-0 flex-1 p-4 ${cheapest && !badge ? "pt-6" : ""}`}>
        {badge ? <span className="mb-1.5 inline-block rounded-md bg-primary px-2 py-0.5 text-[12px] font-semibold text-white">{badge}</span> : null}
        <p className="text-[19px] font-semibold leading-tight tracking-tight text-black">{name}</p>
        <p className="mt-1 text-[13px] font-medium text-slate-700">
          {name !== length ? `${length}. ` : ""}
          {windows.length ? windowsLabel(windows) : plan.hours_per_day && plan.hours_per_day < 24 ? `${plural(plan.hours_per_day, "hour")} a day` : "Full day"}
        </p>
        <p className="mt-1 text-[13px] text-slate-600">
          {plan.seat_type === "reserved" ? "Your own seat" : "Any free seat"} · {plural(days + price.bonusDays, "day")}
        </p>
        {plan.description ? <p className="mt-1.5 text-[13px] text-slate-700">{plan.description}</p> : null}
        {saleEnds ? <p className="mt-1.5 text-[13px] font-medium text-amber-800">Offer ends {saleEnds}</p> : null}
      </div>
      <div className="flex w-[128px] shrink-0 flex-col items-end justify-center border-l border-dashed border-slate-200 p-4 text-right tabular-nums">
        <p className="text-[24px] font-semibold leading-none tracking-tight text-black">
          {rupees(isDaily || months === 1 ? price.price : price.price / months)}
          {!isDaily ? <span className="text-[12px] font-medium tracking-normal text-slate-600">/mo</span> : null}
        </p>
        {!isDaily && months > 1 ? <p className="mt-1.5 text-[12px] font-medium text-slate-600">Total {rupees(price.price)}</p> : null}
        {price.price < price.list ? <p className="text-[12px] text-slate-600 line-through">{rupees(price.list)}</p> : null}
        {saving ? <p className="mt-1 text-[12px] font-semibold text-emerald-700">{saving}</p> : null}
      </div>
    </li>
  );
}

/** Fees shown high on the page: the first thing students compare. */
export function PlansSection({ plans, offers: storedOffers, phoneNumber, renderedOn }: { plans: PlanForDisplay[]; offers?: Json | null; phoneNumber: string | null; renderedOn?: string }) {
  const telHref = toTelHref(phoneNumber);
  // Pages are cached for weeks: dates are checked again in the visitor's browser.
  const today = useSyncExternalStore(noSubscribe, todayIST, () => renderedOn ?? todayIST());

  const { rows, live } = useMemo(() => {
    const live = readOffers(storedOffers).filter((offer) => isLive(offer, today));
    const onSale = plans.filter((plan) => plan.plan_category !== "offer" || withinDays(plan.sale_starts_on, plan.sale_ends_on, today));
    const priced = onSale.map((plan, index) => ({
      plan,
      price: bestPrice(
        {
          key: plan.plan_key || `plan-${index + 1}`,
          basePrice: plan.base_price ?? plan.price,
          discountPercent: plan.discount_percentage ?? 0,
          days: plan.validity_days ?? 30,
        },
        live,
      ),
    }));
    // Offer plans first, as on FocusX; then the rest in the library's order.
    priced.sort((a, b) => Number(b.plan.plan_category === "offer") - Number(a.plan.plan_category === "offer"));
    return { rows: priced, live };
  }, [plans, storedOffers, today]);

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-slate-50/60 p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-sm">
            <IndianRupee className="h-5 w-5 text-muted-foreground" aria-hidden />
          </span>
          <div>
            <p className="font-semibold text-black">Fees aren&apos;t listed yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Ask the library for the current monthly fee and seat availability.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {telHref ? (
                <a href={telHref} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:bg-primary/90">
                  <Phone className="h-4 w-4" aria-hidden /> Call to ask
                </a>
              ) : null}
              <a href="#enquire" className="inline-flex h-9 items-center rounded-full border border-border bg-white px-4 text-sm font-semibold text-black hover:border-black">
                Request a callback
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // "Lowest price" compares monthly fees only, so a day pass doesn't win it.
  const monthly = rows.filter(({ plan }) => (plan.validity_days ?? 30) >= 28);
  const perMonth = (row: (typeof rows)[number]) => row.price.price / Math.max(1, Math.round((row.plan.validity_days ?? 30) / 30));
  const cheapestValue = monthly.length > 1 ? Math.min(...monthly.map(perMonth)) : null;
  const cheapestId = cheapestValue === null ? undefined : monthly.find((row) => perMonth(row) === cheapestValue)?.plan.id;
  const banners = live.filter((offer) => offer.highlight);
  const visible = rows.slice(0, VISIBLE_PLANS);
  const rest = rows.slice(VISIBLE_PLANS);

  return (
    <div>
      {banners.length ? (
        <ul className="mb-4 space-y-2">
          {banners.map((offer) => (
            <li key={offer.key} className="flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
              <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <p className="font-semibold text-black">
                  {offer.name} <span className="font-medium text-primary">· {offerLabel(offer)}</span>
                </p>
                <p className="text-[13px] text-slate-700">
                  {[
                    offer.description,
                    offer.audience === "NEW" ? "For new students." : offer.audience === "RENEWAL" ? "When you renew." : null,
                    offer.ends_on ? `Until ${shortDay(offer.ends_on)}.` : null,
                  ].filter(Boolean).join(" ")}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
        {visible.map(({ plan, price }) => (
          <PlanCard key={plan.id} plan={plan} price={price} cheapest={plan.id === cheapestId} today={today} />
        ))}
      </ul>
      {rest.length > 0 ? (
        <details className="group mt-3">
          <summary className="inline-flex cursor-pointer list-none items-center rounded-full border border-border px-4 py-2 text-sm font-semibold text-black hover:border-black group-open:hidden">
            Show {rest.length} more plan{rest.length === 1 ? "" : "s"}
          </summary>
          <ul className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            {rest.map(({ plan, price }) => (
              <PlanCard key={plan.id} plan={plan} price={price} cheapest={plan.id === cheapestId} today={today} />
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-3 text-xs text-muted-foreground">Fees are set by the library and can change. Confirm before you pay.</p>
    </div>
  );
}
