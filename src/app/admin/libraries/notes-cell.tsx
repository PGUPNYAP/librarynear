"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { addLibraryNote, deleteLibraryNote, listLibraryNotes, type StaffNote } from "./note-actions";
import type { NotePreview } from "@/lib/library-ops";

const MAX_NOTE_LENGTH = 2000;

// A fixed time zone, so the server and the browser write the same text.
function formatNoteTime(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** Internal staff notes, read and written in the table. `latest` undefined: they couldn't be loaded with the page. */
export function NotesCell({ libraryId, libraryName, latest, canDeleteAny }: { libraryId: string; libraryName: string; latest: NotePreview | null | undefined; canDeleteAny: boolean }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<StaffNote[] | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = async () => {
    setOpen(true);
    setError(null);
    const result = await listLibraryNotes(libraryId).catch(() => ({ ok: false as const, error: "Couldn't load notes. Check your connection." }));
    if (result.ok) setNotes(result.notes);
    else setError(result.error);
  };

  const add = async () => {
    const text = draft.trim();
    if (!text || saving) return;
    setSaving(true);
    setError(null);
    const result = await addLibraryNote(libraryId, text).catch(() => ({ ok: false as const, error: "Couldn't save the note. Check your connection." }));
    setSaving(false);
    if (!result.ok) return setError(result.error);
    setNotes((current) => [result.note, ...(current ?? []).filter((note) => note.id !== result.note.id)]);
    setDraft("");
  };

  const remove = async (id: string) => {
    const previous = notes;
    setError(null);
    setNotes((current) => (current ?? []).filter((note) => note.id !== id));
    const result = await deleteLibraryNote(libraryId, id).catch(() => ({ ok: false, error: "Check your connection and try again." }));
    if (!result.ok) {
      setNotes(previous);
      setError(result.error ?? "Couldn't remove the note.");
    }
  };

  if (!open) {
    const newest = notes ? (notes[0] ?? null) : latest;
    const count = notes ? notes.length : (latest?.count ?? 0);
    if (!newest) {
      return (
        <button type="button" onClick={() => void show()} aria-label={`Notes for ${libraryName}`} className="text-xs font-medium text-primary hover:underline">
          {newest === undefined ? "Show notes" : "+ Add note"}
        </button>
      );
    }
    return (
      <button type="button" onClick={() => void show()} aria-label={`Notes for ${libraryName}`} title={newest.body} className="block w-56 whitespace-normal text-left hover:text-primary">
        <span className="line-clamp-2 break-words text-xs text-black">{newest.body}</span>
        <span className="mt-0.5 block text-[11px] text-muted-foreground">
          {newest.author ?? "Staff"} · {formatNoteTime(newest.created_at)}
          {count > 1 ? ` · ${count} notes` : ""}
        </span>
      </button>
    );
  }

  return (
    <div className="w-72 space-y-2 whitespace-normal" onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
      <textarea
        autoFocus
        value={draft}
        maxLength={MAX_NOTE_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void add();
          }
        }}
        rows={2}
        placeholder="e.g. Owner asked us to call after 6 pm."
        aria-label={`New note for ${libraryName}`}
        className="w-full rounded-md border border-border bg-white px-2 py-1 text-xs text-black outline-none focus:border-primary"
      />
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void add()} disabled={!draft.trim() || saving} className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">
          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          {saving ? "Saving" : "Save note"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-black">Close</button>
      </div>
      {error ? <p role="alert" className="text-[11px] text-rose-600">{error}</p> : null}
      {notes === null ? (
        error ? null : <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Loading notes</p>
      ) : (
        <ul className="max-h-48 space-y-1.5 overflow-y-auto">
          {notes.map((note) => (
            <li key={note.id} className="rounded-md bg-muted/60 px-2 py-1.5">
              <p className="whitespace-pre-wrap break-words text-xs text-black">{note.body}</p>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="min-w-0 truncate">{note.author ?? "Staff"} · {formatNoteTime(note.created_at)}</span>
                {note.mine || canDeleteAny ? (
                  <button type="button" onClick={() => void remove(note.id)} className="shrink-0 hover:text-rose-700 hover:underline">Remove</button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
