import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase-server";

// The outreach tables are newer than the generated database types.
export const outreachDb = supabaseServer as unknown as SupabaseClient;

export type Outreach = {
  id: string;
  library_branch_id: string;
  phone_e164: string;
  status: string;
  expires_at: string;
};

/** The outreach behind a private update link, or null when unknown, expired or turned down. */
export async function findOutreach(token: string): Promise<Outreach | null> {
  if (!/^[a-f0-9]{40}$/.test(token)) return null;
  const { data } = await outreachDb
    .from("library_owner_outreach")
    .select("id, library_branch_id, phone_e164, status, expires_at")
    .eq("token", token)
    .maybeSingle();
  if (!data || new Date(data.expires_at).getTime() < Date.now()) return null;
  if (data.status === "wrong_number" || data.status === "opted_out") return null;
  return data as Outreach;
}
