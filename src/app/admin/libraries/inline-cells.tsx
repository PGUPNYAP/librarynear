"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { formatClock } from "@/lib/library-form";
import { toTelHref, toWhatsAppHref } from "@/lib/phone";
import { quickUpdateLibrary } from "./actions";

const inputClass = "rounded-md border border-border bg-white px-2 py-1 text-xs text-black outline-none focus:border-primary";

function EditButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-black focus:opacity-100 group-hover:opacity-100">
      <Pencil className="h-3 w-3" />
    </button>
  );
}

function SaveCancel({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  return (
    <>
      <button type="submit" disabled={saving} aria-label="Save" className="rounded-md bg-primary p-1 text-white disabled:opacity-60">
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
      </button>
      <button type="button" onClick={onCancel} aria-label="Cancel" className="rounded-md p-1 text-muted-foreground hover:bg-muted">
        <X className="h-3.5 w-3.5" />
      </button>
    </>
  );
}

export function InlinePhoneCell({ id, value }: { id: string; value: string | null }) {
  const router = useRouter();
  const [phone, setPhone] = useState(value);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setDraft(phone ?? "");
    setError(null);
    setEditing(true);
  };

  if (editing) {
    return (
      <form
        className="flex flex-col gap-1"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setError(null);
          const result = await quickUpdateLibrary(id, { field: "phone", phone: draft }).catch(() => ({ ok: false as const, error: "Check your connection and try again." }));
          setSaving(false);
          if (!result.ok) return setError(result.error);
          setPhone(result.phone_number ?? null);
          setEditing(false);
          router.refresh();
        }}
      >
        <div className="flex items-center gap-1">
          <input
            autoFocus
            value={draft}
            inputMode="tel"
            placeholder="98765 43210"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
            aria-label="Phone number"
            className={`${inputClass} w-32`}
          />
          <SaveCancel saving={saving} onCancel={() => setEditing(false)} />
        </div>
        {error ? <span role="alert" className="max-w-[220px] whitespace-normal text-[11px] text-rose-600">{error}</span> : null}
      </form>
    );
  }

  return (
    <div className="group flex items-center gap-1">
      {phone ? (
        <a href={toWhatsAppHref(phone) ?? toTelHref(phone) ?? undefined} target="_blank" rel="noreferrer" className="hover:text-primary hover:underline">
          {phone}
        </a>
      ) : (
        <button type="button" onClick={start} className="text-xs font-medium text-primary hover:underline">+ Add phone</button>
      )}
      {phone ? <EditButton onClick={start} label="Edit phone" /> : null}
    </div>
  );
}

function hhmm(value: string | null) {
  return value ? value.slice(0, 5) : "";
}

export function formatTimings(opening: string | null, closing: string | null) {
  const open = hhmm(opening);
  const close = hhmm(closing);
  if (!open || !close) return null;
  if (open === "00:00" && close === "00:00") return "Open 24 hours";
  return `${formatClock(open)} – ${formatClock(close)}`;
}

export function InlineTimingsCell({ id, opening, closing }: { id: string; opening: string | null; closing: string | null }) {
  const router = useRouter();
  const [times, setTimes] = useState({ opening, closing });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ open: "", close: "", allDay: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = formatTimings(times.opening, times.closing);

  const start = () => {
    const open = hhmm(times.opening);
    const close = hhmm(times.closing);
    const allDay = open === "00:00" && close === "00:00";
    setDraft({ open: allDay ? "" : open, close: allDay ? "" : close, allDay });
    setError(null);
    setEditing(true);
  };

  if (editing) {
    return (
      <form
        className="flex flex-col gap-1"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setError(null);
          const mode = draft.allDay ? "24h" : !draft.open && !draft.close ? "unknown" : "set";
          const result = await quickUpdateLibrary(id, { field: "timings", mode, opening: draft.open, closing: draft.close }).catch(() => ({ ok: false as const, error: "Check your connection and try again." }));
          setSaving(false);
          if (!result.ok) return setError(result.error);
          setTimes({ opening: result.opening_time ?? null, closing: result.closing_time ?? null });
          setEditing(false);
          router.refresh();
        }}
        onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
      >
        <div className="flex items-center gap-1">
          <input type="time" autoFocus value={draft.open} disabled={draft.allDay} onChange={(event) => setDraft({ ...draft, open: event.target.value })} aria-label="Opening time" className={inputClass} />
          <span className="text-muted-foreground">–</span>
          <input type="time" value={draft.close} disabled={draft.allDay} onChange={(event) => setDraft({ ...draft, close: event.target.value })} aria-label="Closing time" className={inputClass} />
          <SaveCancel saving={saving} onCancel={() => setEditing(false)} />
        </div>
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <input type="checkbox" checked={draft.allDay} onChange={(event) => setDraft({ ...draft, allDay: event.target.checked })} /> Open 24 hours
        </label>
        {error ? <span role="alert" className="max-w-[260px] whitespace-normal text-[11px] text-rose-600">{error}</span> : null}
      </form>
    );
  }

  return (
    <div className="group flex items-center gap-1">
      {label ? <span>{label}</span> : <button type="button" onClick={start} className="text-xs font-medium text-primary hover:underline">+ Add timings</button>}
      {label ? <EditButton onClick={start} label="Edit timings" /> : null}
    </div>
  );
}
