"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { PlanRowsEditor } from "@/components/library-form/plan-rows-editor";
import { emptyLibraryFormValues, validateLibraryForm, type FieldErrors, type PlanRow } from "@/lib/library-form";
import { markNotMyLibrary, saveOwnerUpdate, type OwnerUpdateInput } from "./actions";

type Props = {
  token: string;
  initialPlans: PlanRow[];
  initialOpening: string;
  initialClosing: string;
  initialSeats: string;
};

const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base text-gray-900";

function planErrors(rows: PlanRow[]) {
  const all = validateLibraryForm({ ...emptyLibraryFormValues(), plans: rows }, { mode: "staff" });
  const found: FieldErrors = {};
  for (const [key, message] of Object.entries(all)) if (key.startsWith("plans")) found[key] = message;
  return found;
}

export function OwnerUpdateForm({ token, initialPlans, initialOpening, initialClosing, initialSeats }: Props) {
  const router = useRouter();
  const is24 = initialOpening === "00:00" && initialClosing === "00:00";
  const [hoursMode, setHoursMode] = useState<OwnerUpdateInput["hoursMode"]>(is24 ? "24h" : initialOpening ? "set" : "unknown");
  const [opening, setOpening] = useState(is24 ? "" : initialOpening);
  const [closing, setClosing] = useState(is24 ? "" : initialClosing);
  const [seats, setSeats] = useState(initialSeats);
  const [note, setNote] = useState("");
  const [plans, setPlans] = useState<PlanRow[]>(initialPlans);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const save = async (removeAllPlans = false) => {
    if (busy.current) return;
    setMessage(null);
    const found = planErrors(plans);
    setErrors(found);
    if (Object.keys(found).length) {
      setMessage("Please fix the plans marked in red. / लाल वाले प्लान ठीक करें।");
      return;
    }
    const hasPlan = plans.some((row) => row.base_price.trim());
    if (!hasPlan && initialPlans.length > 0 && !removeAllPlans) {
      setConfirmRemoveAll(true);
      return;
    }
    setConfirmRemoveAll(false);
    busy.current = true;
    setSaving(true);
    const result = await saveOwnerUpdate(token, { hoursMode, opening, closing, seats, note, plans, removeAllPlans }).catch(() => ({
      ok: false as const,
      error: "Couldn't reach the server. Check your internet and try again.",
    }));
    busy.current = false;
    setSaving(false);
    if (result.ok) router.replace(`/owner-update/${token}?saved=1`);
    else setMessage(result.error);
  };

  const notMine = async () => {
    const result = await markNotMyLibrary(token).catch(() => ({ ok: false as const, error: "Try again." }));
    if (result.ok) router.replace(`/owner-update/${token}?removed=1`);
  };

  return (
    <div className="mt-6 space-y-6">
      <section>
        <h2 className="font-semibold text-gray-900">Timings / समय</h2>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {(
            [
              ["set", "Set timings / समय"],
              ["24h", "Open 24 hours / 24 घंटे"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setHoursMode(value)}
              className={`rounded-full border px-3 py-1.5 ${hoursMode === value ? "border-gray-900 bg-gray-900 text-white" : "border-gray-300 text-gray-700"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {hoursMode === "set" ? (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="text-sm text-gray-700">
              Opens / खुलता है
              <input type="time" value={opening} onChange={(event) => setOpening(event.target.value)} className={input} />
            </label>
            <label className="text-sm text-gray-700">
              Closes / बंद होता है
              <input type="time" value={closing} onChange={(event) => setClosing(event.target.value)} className={input} />
            </label>
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="font-semibold text-gray-900">Fee plans / फीस प्लान</h2>
        <p className="mb-3 mt-1 text-sm text-gray-600">
          Add every plan you offer: 1 month, 3 months, 6 months, yearly, fixed or any seat, part-day shifts, offers. / आपके सारे प्लान डालें।
        </p>
        <PlanRowsEditor rows={plans} errors={errors} onChange={(next) => { setPlans(next); setConfirmRemoveAll(false); }} />
      </section>

      <label className="block text-sm text-gray-700">
        <span className="font-semibold text-gray-900">Total seats / कुल सीटें</span>
        <input inputMode="numeric" value={seats} onChange={(event) => setSeats(event.target.value)} className={input} />
      </label>

      <label className="block text-sm text-gray-700">
        <span className="font-semibold text-gray-900">Anything else? (AC, Wi-Fi, girls only…) / कुछ और?</span>
        <textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} className={input} />
      </label>

      {confirmRemoveAll ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>This removes every plan from your page. Students won&apos;t see any fees.</p>
          <div className="mt-2 flex gap-4 font-semibold">
            <button type="button" onClick={() => void save(true)} className="underline">Remove all plans</button>
            <button type="button" onClick={() => { setConfirmRemoveAll(false); setPlans(initialPlans); }} className="underline">Keep my plans</button>
          </div>
        </div>
      ) : null}
      {message ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{message}</p> : null}

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gray-900 py-3 text-base font-semibold text-white disabled:opacity-60"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {saving ? "Saving…" : "Save / सेव करें"}
      </button>

      <div className="text-center">
        <button type="button" onClick={() => void notMine()} className="text-sm text-gray-500 underline">
          This is not my library / यह मेरी लाइब्रेरी नहीं है
        </button>
      </div>
    </div>
  );
}
