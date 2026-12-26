"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { FieldError, inputClass } from "@/components/library-form/form-controls";
import { lengthLabel } from "@/lib/library-plans";
import { OFFER_AUDIENCES, OFFER_KINDS, applyOffer, bestPrice, offerLabel, type OfferDraft, type OfferKind } from "@/lib/offers";
import { SLOT_PRESETS, hoursLabel, toMinutes } from "@/lib/plan-slots";
import {
  MAX_SLOTS,
  newOfferRow,
  newPlanRow,
  newSlotRow,
  overlappingSlots,
  type OfferRow,
  type PlanRow,
  type PricingValues,
  type SlotRow,
} from "@/lib/pricing-form";

/**
 * Plans, time slots and offers, as librarians set them in FocusX. Everything is
 * saved together when the form is saved.
 */

const rupees = (amount: number) => `₹${Math.round(amount).toLocaleString("en-IN")}`;
const DAY_CHOICES: ReadonlyArray<readonly [string, string]> = [["1", "1 day"], ["7", "1 week"], ["15", "15 days"], ["30", "1 month"], ["90", "3 months"], ["180", "6 months"], ["365", "1 year"]];
const VALUE_LABEL: Record<OfferKind, string> = { PERCENT: "Percent off", AMOUNT: "Rupees off", PRICE: "Price of the plan (₹)", EXTRA_DAYS: "Free extra days" };
const digits = (value: string, max: number) => value.replace(/[^\d]/g, "").slice(0, max);

function Field({ label, hint, error, name, children, className = "" }: { label: string; hint?: ReactNode; error?: string; name: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div data-field={name} className={`min-w-0 space-y-1.5 ${className}`}>
      <label htmlFor={id} className="block text-sm font-medium text-black">{label}</label>
      {children(id)}
      {hint && !error ? <p className="text-[13px] text-muted-foreground">{hint}</p> : null}
      <FieldError message={error} />
    </div>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
      <span>
        <span className="font-medium text-black">{label}</span>
        {hint ? <span className="block text-[13px] text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

function Choices<T extends string>({ value, options, onChange, label }: { value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (value: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={`min-h-9 rounded-lg border px-3 text-sm font-medium transition-colors ${value === key ? "border-primary bg-primary/5 text-primary" : "border-border text-black hover:bg-muted"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function DateRange({ from, to, onChange, fromLabel, toLabel, errors, prefix }: {
  from: string; to: string; onChange: (change: { from?: string; to?: string }) => void; fromLabel: string; toLabel: string; errors: Record<string, string>; prefix: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field name={`${prefix}.from`} label={fromLabel} hint="Empty: from now" error={errors[`${prefix}.from`]}>
        {(id) => <input id={id} type="date" value={from} onChange={(event) => onChange({ from: event.target.value })} className={inputClass} />}
      </Field>
      <Field name={`${prefix}.to`} label={toLabel} hint="Empty: until you remove it" error={errors[`${prefix}.to`]}>
        {(id) => <input id={id} type="date" value={to} min={from || undefined} onChange={(event) => onChange({ to: event.target.value })} className={inputClass} />}
      </Field>
    </div>
  );
}

function hasError(errors: Record<string, string>, prefix: string) {
  return Object.keys(errors).some((key) => key === prefix || key.startsWith(`${prefix}.`));
}

function planSummary(row: PlanRow, slots: SlotRow[]) {
  const days = Number(row.validity_days) || 0;
  const hours = row.hours_mode === "slots"
    ? slots.filter((slot) => row.slot_keys.includes(slot.key)).map((slot) => slot.name || "Slot").join(" + ") || "In a slot"
    : row.hours_mode === "hours" && row.hours_per_day ? `${row.hours_per_day} hours a day` : "Any time";
  return [days ? lengthLabel(days) : null, row.seat_type === "reserved" ? "Own seat" : "Any free seat", hours].filter(Boolean).join(" · ");
}

function finalPrice(row: PlanRow) {
  const price = Number(row.base_price);
  const discount = Number(row.discount_percentage || 0);
  return price > 0 ? Math.floor((price * (100 - discount)) / 100) : 0;
}

/* ------------------------------------------------------------------ plans */

function PlanEditor({ row, index, slots, errors, onChange, onAddSlot }: {
  row: PlanRow; index: number; slots: SlotRow[]; errors: Record<string, string>; onChange: (patch: Partial<PlanRow>) => void; onAddSlot: () => void;
}) {
  const key = (field: string) => `plans.${index}.${field}`;
  const price = finalPrice(row);
  const usableSlots = slots.filter((slot) => slot.name.trim() && toMinutes(slot.start) !== null && toMinutes(slot.end) !== null);
  return (
    <div className="space-y-5">
      <Field name={key("title")} label="Plan name" hint="Optional. Empty: named by its length, like 1 Month." error={errors[key("title")]}>
        {(id) => <input id={id} value={row.title} onChange={(event) => onChange({ title: event.target.value })} maxLength={120} placeholder="Exam season pass" className={inputClass} />}
      </Field>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Field name={key("base_price")} label="Price (₹)" hint={Number(row.discount_percentage) > 0 && price > 0 ? `Students pay ${rupees(price)}` : undefined} error={errors[key("base_price")]}>
          {(id) => <input id={id} inputMode="numeric" value={row.base_price} onChange={(event) => onChange({ base_price: digits(event.target.value, 7) })} placeholder="2500" className={inputClass} aria-invalid={Boolean(errors[key("base_price")])} />}
        </Field>
        <Field name={key("discount_percentage")} label="Discount %" error={errors[key("discount_percentage")]}>
          {(id) => <input id={id} inputMode="numeric" value={row.discount_percentage} onChange={(event) => onChange({ discount_percentage: digits(event.target.value, 2) })} placeholder="0" className={inputClass} aria-invalid={Boolean(errors[key("discount_percentage")])} />}
        </Field>
        <Field name={key("validity_days")} label="Days" error={errors[key("validity_days")]} className="col-span-2 sm:col-span-1">
          {(id) => <input id={id} inputMode="numeric" value={row.validity_days} onChange={(event) => onChange({ validity_days: digits(event.target.value, 4) })} className={inputClass} aria-invalid={Boolean(errors[key("validity_days")])} />}
        </Field>
      </div>
      <div className="-mt-2 flex flex-wrap gap-1.5">
        {DAY_CHOICES.map(([days, text]) => (
          <button key={days} type="button" onClick={() => onChange({ validity_days: days })} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${row.validity_days === days ? "border-primary bg-primary/5 text-primary" : "border-border text-muted-foreground hover:text-black"}`}>
            {text}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium text-black">Seat</p>
        <Choices label="Seat" value={row.seat_type as "unreserved" | "reserved"} options={[["unreserved", "Any free seat"], ["reserved", "Own seat"]] as const} onChange={(seat_type) => onChange({ seat_type })} />
      </div>
      <div className="space-y-3">
        <p className="text-sm font-medium text-black">When can they come</p>
        <Choices label="When can they come" value={row.hours_mode} options={[["any", "Any time"], ["hours", "Some hours a day"], ["slots", "In a slot"]] as const} onChange={(hours_mode) => onChange({ hours_mode })} />
        {row.hours_mode === "hours" ? (
          <Field name={key("hours_per_day")} label="Hours a day" error={errors[key("hours_per_day")]} className="sm:max-w-40">
            {(id) => <input id={id} inputMode="numeric" value={row.hours_per_day} onChange={(event) => onChange({ hours_per_day: digits(event.target.value, 2) })} placeholder="6" className={inputClass} />}
          </Field>
        ) : null}
        {row.hours_mode === "slots" ? (
          <div data-field={key("slot_keys")} className="space-y-2">
            {usableSlots.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                You have no slots yet.{" "}
                <button type="button" onClick={onAddSlot} className="font-medium text-primary underline underline-offset-4">Add a slot</button> in Time slots below.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {usableSlots.map((slot) => {
                  const on = row.slot_keys.includes(slot.key);
                  return (
                    <label key={slot.key} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-1.5 text-sm transition-colors ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"}`}>
                      <input type="checkbox" checked={on} className="h-4 w-4 accent-primary" onChange={() => onChange({ slot_keys: on ? row.slot_keys.filter((k) => k !== slot.key) : [...row.slot_keys, slot.key] })} />
                      <span>
                        <span className="block font-medium text-black">{slot.name}</span>
                        <span className="block text-[13px] text-muted-foreground">{hoursLabel({ start: toMinutes(slot.start)!, end: toMinutes(slot.end)! })}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            {row.slot_keys.length > 1 ? <p className="text-[13px] text-muted-foreground">Students get all {row.slot_keys.length} slots you ticked.</p> : null}
            <FieldError message={errors[key("slot_keys")]} />
          </div>
        ) : null}
      </div>
      <Field name={key("description")} label="Note" hint="Optional, up to 30 words." error={errors[key("description")]}>
        {(id) => <input id={id} value={row.description} onChange={(event) => onChange({ description: event.target.value })} placeholder="Anything students should know" className={inputClass} />}
      </Field>

      <div className="space-y-4 border-t border-border pt-5">
        <Check checked={row.highlight} onChange={(highlight) => onChange({ highlight })} label="Make this an offer plan" hint="Shown first on your page, with its own label." />
        {row.highlight ? (
          <>
            <Field name={key("offer_name")} label="Label" hint="Optional" error={errors[key("offer_name")]} className="sm:max-w-64">
              {(id) => <input id={id} value={row.offer_name} onChange={(event) => onChange({ offer_name: event.target.value })} maxLength={24} placeholder="Best value" className={inputClass} />}
            </Field>
            <DateRange
              prefix={`plans.${index}`}
              errors={errors}
              from={row.sale_from}
              to={row.sale_to}
              onChange={({ from, to }) => onChange({ ...(from !== undefined && { sale_from: from }), ...(to !== undefined && { sale_to: to }) })}
              fromLabel="On sale from"
              toLabel="Last day of sale"
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

function PlansList({ value, errors, onChange, onAddSlot }: { value: PricingValues; errors: Record<string, string>; onChange: (plans: PlanRow[]) => void; onAddSlot: () => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(value.plans.filter((row) => !row.base_price).map((row) => row.key)));
  const toggle = (key: string, on?: boolean) => setOpen((current) => {
    const next = new Set(current);
    if (on ?? !next.has(key)) next.add(key);
    else next.delete(key);
    return next;
  });
  const update = (index: number, patch: Partial<PlanRow>) => onChange(value.plans.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const add = () => {
    const row = newPlanRow();
    onChange([...value.plans, row]);
    toggle(row.key, true);
  };

  return (
    <div data-field="plans" className="space-y-3">
      <FieldError message={errors.plans} />
      {value.plans.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">No plans yet. Students compare fees first, so add the monthly price if you know it.</p>
      ) : null}
      {value.plans.map((row, index) => {
        const expanded = open.has(row.key) || hasError(errors, `plans.${index}`);
        const price = finalPrice(row);
        return (
          <div key={row.key} className={`rounded-xl border bg-white ${row.highlight ? "border-primary/40" : "border-border"}`}>
            <div className="flex items-center gap-3 p-3 sm:p-4">
              <button type="button" onClick={() => toggle(row.key)} className="min-w-0 flex-1 text-left" aria-expanded={expanded}>
                <span className="flex flex-wrap items-center gap-2">
                  {row.highlight ? <span className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-white">{row.offer_name || "Offer plan"}</span> : null}
                  <span className="font-semibold text-black">{row.title.trim() || (Number(row.validity_days) ? lengthLabel(Number(row.validity_days)) : "New plan")}</span>
                </span>
                <span className="mt-0.5 block text-[13px] text-muted-foreground">{planSummary(row, value.slots)}</span>
              </button>
              <span className="shrink-0 text-right font-semibold tabular-nums text-black">{price ? rupees(price) : ""}</span>
              <div className="flex shrink-0 gap-0.5">
                <button type="button" onClick={() => toggle(row.key)} aria-label={expanded ? "Close" : `Edit plan ${index + 1}`} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-muted">
                  {expanded ? <ChevronDown className="h-4 w-4 rotate-180" aria-hidden /> : <Pencil className="h-4 w-4" aria-hidden />}
                </button>
                <button type="button" onClick={() => { const copy = newPlanRow({ ...row, key: undefined as unknown as string }); const next = { ...copy, key: newPlanRow().key }; onChange([...value.plans.slice(0, index + 1), next, ...value.plans.slice(index + 1)]); toggle(next.key, true); }} aria-label={`Duplicate plan ${index + 1}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-black">
                  <Copy className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" onClick={() => onChange(value.plans.filter((_, i) => i !== index))} aria-label={`Remove plan ${index + 1}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-rose-50 hover:text-rose-700">
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </div>
            {expanded ? (
              <div className="border-t border-border p-4">
                <PlanEditor row={row} index={index} slots={value.slots} errors={errors} onChange={(patch) => update(index, patch)} onAddSlot={onAddSlot} />
              </div>
            ) : null}
          </div>
        );
      })}
      <button type="button" onClick={add} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-medium text-black hover:border-black">
        <Plus className="h-4 w-4" aria-hidden /> {value.plans.length ? "Add another plan" : "Add a plan"}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ slots */

function SlotsList({ slots, plans, errors, onChange }: { slots: SlotRow[]; plans: PlanRow[]; errors: Record<string, string>; onChange: (slots: SlotRow[]) => void }) {
  const update = (index: number, patch: Partial<SlotRow>) => onChange(slots.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const presets = SLOT_PRESETS.filter(([name]) => !slots.some((slot) => slot.name.trim().toLowerCase() === name.toLowerCase()));
  return (
    <div data-field="slots" className="space-y-3">
      <p className="text-sm text-muted-foreground">Split your day into slots, like Morning 6 am to 12 pm, then pick them on a plan under &quot;In a slot&quot;.</p>
      <FieldError message={errors.slots} />
      {slots.map((row, index) => {
        const prefix = `slots.${index}`;
        const using = plans.filter((plan) => plan.hours_mode === "slots" && plan.slot_keys.includes(row.key)).length;
        const overlap = overlappingSlots(slots, row);
        const start = toMinutes(row.start);
        const end = toMinutes(row.end);
        return (
          <div key={row.key} className="rounded-xl border border-border bg-white p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_9rem_9rem_auto] sm:items-end">
              <Field name={`${prefix}.name`} label="Name" error={errors[`${prefix}.name`]} className="col-span-2 sm:col-span-1">
                {(id) => <input id={id} value={row.name} onChange={(event) => update(index, { name: event.target.value })} maxLength={40} placeholder="Morning" className={inputClass} />}
              </Field>
              <Field name={`${prefix}.start`} label="From" error={errors[`${prefix}.start`]}>
                {(id) => <input id={id} type="time" value={row.start} onChange={(event) => update(index, { start: event.target.value })} className={inputClass} />}
              </Field>
              <Field name={`${prefix}.end`} label="To" error={errors[`${prefix}.end`]}>
                {(id) => <input id={id} type="time" value={row.end} onChange={(event) => update(index, { end: event.target.value })} className={inputClass} />}
              </Field>
              <button
                type="button"
                onClick={() => onChange(slots.filter((_, i) => i !== index))}
                aria-label={`Remove ${row.name || "slot"}`}
                className="col-span-2 flex h-11 items-center justify-center gap-1 rounded-lg text-sm text-muted-foreground hover:bg-rose-50 hover:text-rose-700 sm:col-span-1 sm:w-11"
              >
                <Trash2 className="h-4 w-4" aria-hidden /><span className="sm:sr-only">Remove</span>
              </button>
            </div>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {start !== null && end !== null && start !== end ? `${hoursLabel({ start, end })}${end < start ? ", ends the next morning" : ""}. ` : ""}
              {using ? `${using} plan${using === 1 ? "" : "s"} use${using === 1 ? "s" : ""} it.` : "No plan uses it yet."}
            </p>
            {overlap.length ? <p className="mt-1 text-[13px] text-amber-800">These hours overlap {overlap.map((slot) => slot.name || "another slot").join(", ")}.</p> : null}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {slots.length < MAX_SLOTS
          ? presets.map(([name, start, end]) => (
              <button key={name} type="button" onClick={() => onChange([...slots, newSlotRow({ name, start, end })])} className="min-h-9 rounded-lg border border-border px-3 text-sm hover:bg-muted">
                + {name}
              </button>
            ))
          : null}
        {slots.length < MAX_SLOTS ? (
          <button type="button" onClick={() => onChange([...slots, newSlotRow()])} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted">
            <Plus className="h-4 w-4" aria-hidden /> Other slot
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- offers */

function toDraft(row: OfferRow): OfferDraft | null {
  const value = Number(row.value);
  if (!(value > 0)) return null;
  return { key: row.key, name: row.name, kind: row.kind, value, badge: null, description: null, highlight: row.highlight, audience: row.audience, all_plans: row.all_plans && row.kind !== "PRICE", plan_keys: row.plan_keys, starts_on: null, ends_on: null, is_active: true };
}

function OfferPlans({ row, plans, onChange }: { row: OfferRow; plans: PlanRow[]; onChange: (keys: string[]) => void }) {
  const filled = plans.filter((plan) => Number(plan.base_price) > 0);
  if (!filled.length) return <p className="text-sm text-muted-foreground">Add a plan first.</p>;
  const all = row.all_plans && row.kind !== "PRICE";
  const offer = toDraft(row);
  return (
    <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border" aria-label="Plans and their price with this offer">
      {filled.map((plan) => {
        const on = all || row.plan_keys.includes(plan.key);
        const priced = { key: plan.key, basePrice: Number(plan.base_price), discountPercent: Number(plan.discount_percentage || 0), days: Number(plan.validity_days) || 30 };
        const now = bestPrice(priced, []);
        const after = on && offer ? applyOffer(priced, { ...offer, all_plans: true }) : null;
        return (
          <li key={plan.key}>
            <label className={`flex min-h-11 items-center gap-3 px-3 py-2 text-sm ${all ? "" : "cursor-pointer hover:bg-muted"}`}>
              {!all ? <input type="checkbox" checked={on} className="h-4 w-4 accent-primary" onChange={() => onChange(on ? row.plan_keys.filter((k) => k !== plan.key) : [...row.plan_keys, plan.key])} /> : null}
              <span className="min-w-0 flex-1 truncate">{plan.title.trim() || lengthLabel(priced.days)}</span>
              <span className="shrink-0 text-right tabular-nums">
                {after && !after.bonusDays ? <span className="mr-2 text-muted-foreground line-through">{rupees(now.price)}</span> : null}
                <span className={after ? "font-medium text-emerald-700" : ""}>{rupees((after ?? now).price)}{after?.bonusDays ? ` for ${priced.days + after.bonusDays} days` : ""}</span>
                {on && offer && !after ? <span className="block text-[13px] text-amber-800">{row.kind === "AMOUNT" && offer.value >= now.price ? "More than its price: not used" : "Already as cheap: not used"}</span> : null}
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function OffersList({ value, errors, onChange }: { value: PricingValues; errors: Record<string, string>; onChange: (offers: OfferRow[]) => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (key: string, on?: boolean) => setOpen((current) => {
    const next = new Set(current);
    if (on ?? !next.has(key)) next.add(key);
    else next.delete(key);
    return next;
  });
  const update = (index: number, patch: Partial<OfferRow>) => onChange(value.offers.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div data-field="offers" className="space-y-3">
      <p className="text-sm text-muted-foreground">Offers change the price shown on your page by themselves. If several fit a plan, students see the best one; they are never added together.</p>
      <FieldError message={errors.offers} />
      {value.offers.map((row, index) => {
        const prefix = `offers.${index}`;
        const key = (field: string) => `${prefix}.${field}`;
        const expanded = open.has(row.key) || hasError(errors, prefix);
        const valueNumber = Number(row.value);
        const summary = [
          valueNumber > 0 ? offerLabel({ kind: row.kind, value: valueNumber }) : null,
          row.all_plans && row.kind !== "PRICE" ? "All plans" : `${row.plan_keys.length} plan${row.plan_keys.length === 1 ? "" : "s"}`,
          OFFER_AUDIENCES.find(([audience]) => audience === row.audience)?.[1],
          row.to ? `until ${row.to}` : null,
        ].filter(Boolean).join(" · ");
        return (
          <div key={row.key} className="rounded-xl border border-border bg-white">
            <div className="flex items-center gap-3 p-3 sm:p-4">
              <button type="button" onClick={() => toggle(row.key)} className="min-w-0 flex-1 text-left" aria-expanded={expanded}>
                <span className="block font-semibold text-black">{row.name.trim() || "New offer"}</span>
                <span className="mt-0.5 block text-[13px] text-muted-foreground">{summary}</span>
              </button>
              <button type="button" onClick={() => update(index, { is_active: !row.is_active })} className={`h-9 shrink-0 rounded-lg px-3 text-sm font-medium hover:bg-muted ${row.is_active ? "text-emerald-700" : "text-muted-foreground"}`}>
                {row.is_active ? "On" : "Off"}
              </button>
              <button type="button" onClick={() => toggle(row.key)} aria-label={expanded ? "Close" : `Edit ${row.name || "offer"}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-muted">
                {expanded ? <ChevronDown className="h-4 w-4 rotate-180" aria-hidden /> : <Pencil className="h-4 w-4" aria-hidden />}
              </button>
              <button type="button" onClick={() => onChange(value.offers.filter((_, i) => i !== index))} aria-label={`Remove ${row.name || "offer"}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-rose-50 hover:text-rose-700">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {expanded ? (
              <div className="space-y-5 border-t border-border p-4">
                <Field name={key("name")} label="Name" hint="Students see this, for example New Year offer." error={errors[key("name")]}>
                  {(id) => <input id={id} value={row.name} onChange={(event) => update(index, { name: event.target.value })} maxLength={60} className={inputClass} />}
                </Field>
                <div className="space-y-3">
                  <Choices label="Kind of offer" value={row.kind} options={OFFER_KINDS} onChange={(kind) => update(index, { kind, value: "", ...(kind === "PRICE" ? { all_plans: false } : {}) })} />
                  <Field name={key("value")} label={VALUE_LABEL[row.kind]} error={errors[key("value")]} className="sm:max-w-48">
                    {(id) => <input id={id} inputMode="decimal" value={row.value} onChange={(event) => update(index, { value: event.target.value.replace(/[^\d.]/g, "").slice(0, 8) })} className={inputClass} />}
                  </Field>
                </div>
                <div data-field={key("plan_keys")} className="space-y-3">
                  <p className="text-sm font-medium text-black">Which plans</p>
                  {row.kind !== "PRICE" ? (
                    <Choices label="Which plans" value={row.all_plans ? "ALL" : "SOME"} options={[["ALL", "All plans"], ["SOME", "Only some"]] as const} onChange={(choice) => update(index, { all_plans: choice === "ALL" })} />
                  ) : null}
                  <OfferPlans row={row} plans={value.plans} onChange={(plan_keys) => update(index, { plan_keys })} />
                  <FieldError message={errors[key("plan_keys")]} />
                </div>
                <div className="space-y-3">
                  <p className="text-sm font-medium text-black">Who can use it</p>
                  <Choices label="Who can use it" value={row.audience} options={OFFER_AUDIENCES} onChange={(audience) => update(index, { audience })} />
                </div>
                <DateRange prefix={prefix} errors={errors} from={row.from} to={row.to} onChange={({ from, to }) => update(index, { ...(from !== undefined && { from }), ...(to !== undefined && { to }) })} fromLabel="First day" toLabel="Last day" />
                <div className="space-y-4 border-t border-border pt-5">
                  <Check checked={row.highlight} onChange={(highlight) => update(index, { highlight })} label="Show it at the top of your page" />
                  {row.highlight ? (
                    <Field name={key("description")} label="A line about it" hint="Optional" error={errors[key("description")]}>
                      {(id) => <input id={id} value={row.description} onChange={(event) => update(index, { description: event.target.value })} maxLength={160} placeholder="Join before 31 January and pay less" className={inputClass} />}
                    </Field>
                  ) : null}
                  <Field name={key("badge")} label="Label on the plans" hint={`Optional. Without one, plans show ${valueNumber > 0 ? offerLabel({ kind: row.kind, value: valueNumber }) : "the discount"}.`} error={errors[key("badge")]} className="sm:max-w-64">
                    {(id) => <input id={id} value={row.badge} onChange={(event) => update(index, { badge: event.target.value })} maxLength={24} className={inputClass} />}
                  </Field>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <button type="button" onClick={() => { const row = newOfferRow(); onChange([...value.offers, row]); toggle(row.key, true); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-medium text-black hover:border-black">
        <Plus className="h-4 w-4" aria-hidden /> Add an offer
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export function PricingEditor({ value, errors, onChange }: { value: PricingValues; errors: Record<string, string>; onChange: (next: PricingValues) => void }) {
  const [slotsOpen, setSlotsOpen] = useState(value.slots.length > 0);
  const [offersOpen, setOffersOpen] = useState(value.offers.length > 0);
  const showSlots = slotsOpen || value.slots.length > 0 || hasError(errors, "slots");
  const showOffers = offersOpen || value.offers.length > 0 || hasError(errors, "offers");
  return (
    <div className="space-y-6">
      <PlansList value={value} errors={errors} onChange={(plans) => onChange({ ...value, plans })} onAddSlot={() => { setSlotsOpen(true); if (!value.slots.length) onChange({ ...value, slots: [newSlotRow()] }); }} />

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="font-semibold text-black">Time slots <span className="font-normal text-muted-foreground">(optional)</span></h3>
        {showSlots ? (
          <SlotsList slots={value.slots} plans={value.plans} errors={errors} onChange={(slots) => onChange({ ...value, slots })} />
        ) : (
          <button type="button" onClick={() => setSlotsOpen(true)} className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary hover:underline">
            <Plus className="h-4 w-4" aria-hidden /> Sell parts of the day, like Morning or Evening
          </button>
        )}
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="font-semibold text-black">Offers <span className="font-normal text-muted-foreground">(optional)</span></h3>
        {showOffers ? (
          <OffersList value={value} errors={errors} onChange={(offers) => onChange({ ...value, offers })} />
        ) : (
          <button type="button" onClick={() => setOffersOpen(true)} className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary hover:underline">
            <Plus className="h-4 w-4" aria-hidden /> Add a discount, a fixed price or free days
          </button>
        )}
      </section>
    </div>
  );
}
