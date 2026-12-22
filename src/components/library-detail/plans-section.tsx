import { Clock3, IndianRupee, Phone, TicketPercent } from "lucide-react";
import { formatInr } from "@/lib/library-seo";
import { toTelHref } from "@/lib/phone";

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
};

const VISIBLE_PLANS = 6;

function planPrice(plan: PlanForDisplay) {
  return plan.discounted_price ?? plan.price;
}

function PlanCard({ plan, cheapest }: { plan: PlanForDisplay; cheapest: boolean }) {
  const price = planPrice(plan);
  const base = plan.base_price ?? plan.price;
  const hasDiscount = base > price;
  const discount = plan.discount_percentage ?? (hasDiscount ? Math.round(((base - price) / base) * 100) : 0);
  const isOffer = plan.plan_category === "offer";

  return (
    <li className={`relative flex flex-col rounded-2xl border bg-white p-4 ${cheapest ? "border-primary/40 ring-1 ring-primary/15" : "border-border"}`}>
      {cheapest ? (
        <span className="absolute -top-2.5 left-4 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Lowest price</span>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-semibold text-black">{plan.duration_label || plan.plan_name}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              {plan.seat_type === "reserved" ? "Reserved seat" : "Any free seat"}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
              <Clock3 className="h-3 w-3" aria-hidden />
              {plan.hours_per_day ? `${plan.hours_per_day} hrs a day` : "Full day"}
            </span>
            {isOffer ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                <TicketPercent className="h-3 w-3" aria-hidden />
                {plan.offer_name || "Offer"}
              </span>
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xl font-bold tracking-tight text-black">{formatInr(price)}</p>
          {hasDiscount ? (
            <p className="text-xs">
              <span className="text-muted-foreground line-through">{formatInr(base)}</span>{" "}
              <span className="font-semibold text-emerald-700">{discount}% off</span>
            </p>
          ) : null}
        </div>
      </div>
      {plan.description ? <p className="mt-3 text-xs leading-5 text-muted-foreground">{plan.description}</p> : null}
    </li>
  );
}

/** Fees shown high on the page: the first thing students compare. */
export function PlansSection({ plans, phoneNumber }: { plans: PlanForDisplay[]; phoneNumber: string | null }) {
  const telHref = toTelHref(phoneNumber);

  if (plans.length === 0) {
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

  const cheapestPrice = Math.min(...plans.map(planPrice));
  const cheapestId = plans.length > 1 ? plans.find((plan) => planPrice(plan) === cheapestPrice)?.id : undefined;
  const visible = plans.slice(0, VISIBLE_PLANS);
  const rest = plans.slice(VISIBLE_PLANS);

  return (
    <div>
      <ul className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
        {visible.map((plan) => (
          <PlanCard key={plan.id} plan={plan} cheapest={plan.id === cheapestId} />
        ))}
      </ul>
      {rest.length > 0 ? (
        <details className="group mt-4">
          <summary className="inline-flex cursor-pointer list-none items-center rounded-full border border-border px-4 py-2 text-sm font-semibold text-black hover:border-black group-open:hidden">
            Show {rest.length} more plan{rest.length === 1 ? "" : "s"}
          </summary>
          <ul className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
            {rest.map((plan) => (
              <PlanCard key={plan.id} plan={plan} cheapest={plan.id === cheapestId} />
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-3 text-xs text-muted-foreground">Fees are set by the library and can change. Confirm before you pay.</p>
    </div>
  );
}
