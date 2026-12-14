import Link from "next/link";
import { FormSubmitButton } from "@/components/form-submit-button";
import { fetchFocusxLibraries } from "@/lib/focusx";
import { distinctiveWord, type FocusxLibrary } from "@/lib/focusx-plans";
import { normalizeIndianPhone } from "@/lib/phone";
import { citySlug } from "@/lib/places";
import { requireApprovedStaff } from "@/lib/staff-access";
import { supabaseServer } from "@/lib/supabase-server";
import { linkFocusxLibrary, unlinkFocusxLibrary } from "./actions";

export const dynamic = "force-dynamic";

type Branch = { id: string; slug: string; city: string; display_name: string; locality: string | null; full_address: string | null };
type LinkedBranch = Branch & { focusx_library_id: string; focusx_synced_at: string | null };
type Suggestion = Branch & { samePhone: boolean };

const BRANCH_FIELDS = "id, slug, city, display_name, locality, full_address";

/** Listings that look like this library. Staff always choose; nothing links by itself. */
async function suggest(library: FocusxLibrary): Promise<Suggestion[]> {
  const unlinked = () =>
    supabaseServer.from("library_branches").select(BRANCH_FIELDS).eq("is_active", true).is("focusx_library_id", null).limit(6);
  const phones = (library.phones ?? []).map((phone) => normalizeIndianPhone(phone)).filter((phone): phone is string => Boolean(phone));
  const word = distinctiveWord(library.name);

  const [byPhone, byName] = await Promise.all([
    phones.length
      ? unlinked().or(phones.flatMap((phone) => [`phone_number.ilike.%${phone}`, `whatsapp_number.ilike.%${phone}`]).join(","))
      : null,
    word && library.city ? unlinked().ilike("display_name", `%${word}%`).ilike("city", `%${library.city.replace(/[%_,()]/g, " ").trim().replace(/^new\s+(?=delhi)/i, "")}%`) : null,
  ]);
  const matches = new Map<string, Suggestion>();
  for (const row of (byPhone?.data ?? []) as unknown as Branch[]) matches.set(row.id, { ...row, samePhone: true });
  for (const row of (byName?.data ?? []) as unknown as Branch[]) if (!matches.has(row.id)) matches.set(row.id, { ...row, samePhone: false });
  return [...matches.values()].slice(0, 6);
}

function place(branch: { locality: string | null; city: string | null }) {
  return [branch.locality, branch.city].filter(Boolean).join(", ");
}

export default async function FocusxPage() {
  await requireApprovedStaff(["admin"]);

  const [libraries, linkedResult] = await Promise.all([
    fetchFocusxLibraries().catch((error) => {
      console.error("FocusX list failed:", error);
      return null;
    }),
    supabaseServer
      .from("library_branches")
      .select(`${BRANCH_FIELDS}, focusx_library_id, focusx_synced_at`)
      .not("focusx_library_id", "is", null)
      .eq("is_active", true),
  ]);
  const linked = (linkedResult.data ?? []) as unknown as LinkedBranch[];
  const linkedIds = new Set(linked.map((branch) => branch.focusx_library_id));
  const waiting = await Promise.all(
    (libraries ?? []).filter((library) => !linkedIds.has(library.id)).map(async (library) => ({ library, suggestions: await suggest(library) })),
  );

  return (
    <div className="space-y-8 p-8">
      <div>
        <h1 className="mb-1 text-2xl font-bold text-black">FocusX booking</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Link a listing to its library on FocusX. Its FocusX plans then replace the fees on the listing, each with a Book now
          button, and stay up to date by themselves. From then on, fees are changed on FocusX only.
        </p>
      </div>

      {linkedResult.error ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          This page needs the FocusX migration (20261214000000_focusx_booking.sql).
        </p>
      ) : null}
      {libraries === null ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          FocusX didn&apos;t answer, so new libraries can&apos;t be shown. Reload this page to try again.
        </p>
      ) : null}

      <section className="rounded-xl border border-border bg-white p-6">
        <h2 className="mb-4 text-lg font-bold text-black">Not linked yet ({waiting.length})</h2>
        {waiting.length === 0 ? <p className="text-sm text-muted-foreground">Every FocusX library is linked.</p> : null}
        <ul className="divide-y divide-border">
          {waiting.map(({ library, suggestions }) => (
            <li key={library.id} className="space-y-3 py-5 first:pt-0 last:pb-0">
              <div>
                <p className="font-semibold text-black">{library.name}</p>
                <p className="text-sm text-muted-foreground">
                  {library.address || place(library)} · {library.plans.length} {library.plans.length === 1 ? "plan" : "plans"}
                </p>
              </div>
              {library.plans.length === 0 ? (
                <p className="text-sm text-muted-foreground">It has no plans on FocusX yet. It can be linked once the librarian adds them.</p>
              ) : (
                <>
                  {suggestions.map((branch) => (
                    <form key={branch.id} action={linkFocusxLibrary} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                      <input type="hidden" name="focusx_id" value={library.id} />
                      <input type="hidden" name="listing" value={branch.slug} />
                      <span className="min-w-0">
                        <Link href={`/${citySlug(branch.city)}/library/${branch.slug}`} target="_blank" className="font-semibold text-black hover:text-primary">
                          {branch.display_name}
                        </Link>
                        {branch.samePhone ? <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Same phone</span> : null}
                        <span className="block text-xs text-muted-foreground">{branch.full_address || place(branch)}</span>
                      </span>
                      <FormSubmitButton className="rounded-md bg-black px-4 py-2 text-sm font-medium text-white" pendingLabel="Linking...">
                        Link this listing
                      </FormSubmitButton>
                    </form>
                  ))}
                  <form action={linkFocusxLibrary} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="focusx_id" value={library.id} />
                    <input
                      name="listing"
                      required
                      placeholder={suggestions.length ? "Or paste another LibraryNear link" : "No match found. Paste its LibraryNear link"}
                      aria-label={`LibraryNear link for ${library.name}`}
                      className="min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm"
                    />
                    <FormSubmitButton className="rounded-md border border-border bg-white px-4 py-2 text-sm font-medium text-black hover:bg-muted" pendingLabel="Linking...">
                      Link
                    </FormSubmitButton>
                  </form>
                </>
              )}
            </li>
          ))}
        </ul>
        {waiting.length ? (
          <p className="mt-5 text-xs text-muted-foreground">
            Not on LibraryNear at all? Add it with the <Link href="/for-owners" className="font-semibold text-primary hover:underline">owner form</Link>, approve it in Owner Submissions, then link it here.
          </p>
        ) : null}
      </section>

      <section className="rounded-xl border border-border bg-white p-6">
        <h2 className="mb-4 text-lg font-bold text-black">Linked ({linked.length})</h2>
        {linked.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
        <ul className="divide-y divide-border">
          {linked.map((branch) => {
            const library = libraries?.find((item) => item.id === branch.focusx_library_id);
            const paused = libraries !== null && (!library || library.plans.length === 0);
            return (
              <li key={branch.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <Link href={`/${citySlug(branch.city)}/library/${branch.slug}`} target="_blank" className="font-semibold text-black hover:text-primary">
                    {branch.display_name}
                  </Link>
                  <span className="text-muted-foreground"> · {place(branch)}</span>
                  <span className={`block text-xs ${paused ? "text-amber-800" : "text-muted-foreground"}`}>
                    {paused
                      ? library
                        ? "No plans on FocusX now, so Book now is hidden."
                        : "Not approved on FocusX now, so Book now is hidden."
                      : branch.focusx_synced_at
                        ? `Plans last changed ${new Date(branch.focusx_synced_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}`
                        : "Waiting for its plans"}
                  </span>
                </span>
                <form action={unlinkFocusxLibrary}>
                  <input type="hidden" name="branch_id" value={branch.id} />
                  <FormSubmitButton className="rounded-md bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100" pendingLabel="Unlinking...">
                    Unlink
                  </FormSubmitButton>
                </form>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
