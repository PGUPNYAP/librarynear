"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { getLibraryMutationAccess } from "@/lib/staff-access";

/**
 * Internal staff notes on a library. Stored as "staff_note" rows in
 * library_activity_logs, so they also show up in each person's activity.
 * Never shown on public pages.
 */
export type StaffNote = { id: string; body: string; created_at: string; author: string | null; mine: boolean };

const NOTE_ACTION = "staff_note";
const MAX_NOTE_LENGTH = 2000;
const NOTE_SELECT = "id, notes, created_at, actor_user_id, profiles:actor_user_id(full_name, email)";

type NoteRow = {
  id: string;
  notes: string | null;
  created_at: string | null;
  actor_user_id: string | null;
  profiles: { full_name: string | null; email: string | null } | null;
};

function toNote(row: NoteRow, userId: string): StaffNote {
  return {
    id: row.id,
    body: row.notes ?? "",
    created_at: row.created_at ?? new Date().toISOString(),
    author: row.profiles?.full_name || row.profiles?.email || null,
    mine: row.actor_user_id === userId,
  };
}

export async function listLibraryNotes(libraryId: string): Promise<{ ok: true; notes: StaffNote[] } | { ok: false; error: string }> {
  const staff = await getLibraryMutationAccess(libraryId);
  if (!staff?.user) return { ok: false, error: "You can't see notes for this library." };
  const { data, error } = await supabaseServer
    .from("library_activity_logs")
    .select(NOTE_SELECT)
    .eq("library_branch_id", libraryId)
    .eq("action_type", NOTE_ACTION)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    console.error("Failed to load library notes:", error.message);
    return { ok: false, error: "Couldn't load notes. Try again in a moment." };
  }
  const userId = staff.user.id;
  return { ok: true, notes: ((data ?? []) as unknown as NoteRow[]).map((row) => toNote(row, userId)) };
}

export async function addLibraryNote(libraryId: string, text: string): Promise<{ ok: true; note: StaffNote } | { ok: false; error: string }> {
  const staff = await getLibraryMutationAccess(libraryId);
  if (!staff?.user) return { ok: false, error: "You can only add notes to libraries you can edit." };
  const body = String(text ?? "").trim();
  if (!body) return { ok: false, error: "Write a note first." };
  if (body.length > MAX_NOTE_LENGTH) return { ok: false, error: `Keep notes under ${MAX_NOTE_LENGTH} characters.` };
  const { data, error } = await supabaseServer
    .from("library_activity_logs")
    .insert({ library_branch_id: libraryId, actor_user_id: staff.user.id, action_type: NOTE_ACTION, changed_fields: [], notes: body })
    .select(NOTE_SELECT)
    .single();
  if (error || !data) {
    console.error("Failed to add library note:", error?.message);
    return { ok: false, error: "Couldn't save the note. Try again in a moment." };
  }
  return { ok: true, note: toNote(data as unknown as NoteRow, staff.user.id) };
}

/** Authors can remove their own notes; admins can remove any. */
export async function deleteLibraryNote(libraryId: string, noteId: string): Promise<{ ok: boolean; error?: string }> {
  const staff = await getLibraryMutationAccess(libraryId);
  if (!staff?.user) return { ok: false, error: "You can't change notes for this library." };
  let query = supabaseServer
    .from("library_activity_logs")
    .delete()
    .eq("id", noteId)
    .eq("library_branch_id", libraryId)
    .eq("action_type", NOTE_ACTION);
  if (staff.effectiveRole !== "admin") query = query.eq("actor_user_id", staff.user.id);
  const { error } = await query;
  if (error) {
    console.error("Failed to delete library note:", error.message);
    return { ok: false, error: "Couldn't remove the note. Try again." };
  }
  return { ok: true };
}
