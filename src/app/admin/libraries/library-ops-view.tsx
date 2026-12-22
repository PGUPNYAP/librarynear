import Link from "next/link";
import { Search } from "lucide-react";
import { EditLibraryModal, EditorQueue } from "./edit-modal";
import { VerificationStatusSelect } from "./verification-status-select";
import { AutoSubmitFilterForm } from "./filter-form";
import { InlinePhoneCell, InlineTimingsCell } from "./inline-cells";
import { NotesCell } from "./notes-cell";
import { getMissingProfileItems } from "@/lib/library-profile-score";
import { COMPLETE_SCORE, MISSING_FILTERS, STALE_DAYS, type AdminLibraryBranch, type LocalityOption } from "@/lib/library-ops";

export type LibraryOpsFiltersState = {
  q?: string;
  city?: string;
  locality?: string;
  missing?: string;
  sort?: string;
  verified?: string;
};

const selectClass =
  "w-full py-2 px-3 border border-border rounded-lg text-sm bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:bg-muted/50 disabled:text-muted-foreground";

const DAY_MS = 24 * 60 * 60 * 1000;

function buildHref(basePath: string, filters: LibraryOpsFiltersState, page: number) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  params.set("page", String(page));
  return `${basePath}?${params.toString()}`;
}

function LastEdited({ at }: { at: string | null }) {
  if (!at) return <>-</>;
  const date = new Date(at);
  return (
    <time dateTime={at} title={date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}>
      {date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
    </time>
  );
}

function StaleBadge({ reviewedAt, now }: { reviewedAt: string | null; now: number }) {
  const days = reviewedAt ? Math.floor((now - new Date(reviewedAt).getTime()) / DAY_MS) : null;
  if (days !== null && days < STALE_DAYS) return null;
  const label = days === null ? "Never reviewed" : `Reviewed ${days} days ago`;
  return (
    <span title={`${label}. Recheck fees and timings.`} className="ml-2 inline-flex shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
      Recheck
    </span>
  );
}

function ScoreBadge({ library }: { library: AdminLibraryBranch }) {
  const score = library.profile_completeness_score ?? 0;
  const missing = getMissingProfileItems(library);
  const tone = score >= COMPLETE_SCORE ? "bg-emerald-50 text-emerald-700" : score >= 50 ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700";
  const tip = missing.length ? `Missing: ${missing.join(", ")}` : "Nothing missing";
  return (
    <span title={tip} aria-label={`Score ${score}. ${tip}`} className={`cursor-help px-2 py-0.5 rounded-md text-xs font-medium ${tone}`}>
      {score}
    </span>
  );
}

export function LibraryOpsView({
  basePath,
  title,
  description,
  banner,
  allowDelete,
  filters,
  libraries,
  totalCount,
  pageSize,
  currentPage,
  cities,
  localities,
  localityNeedsCity,
}: {
  basePath: string;
  title: string;
  description: string;
  banner?: React.ReactNode;
  allowDelete: boolean;
  filters: LibraryOpsFiltersState;
  libraries: AdminLibraryBranch[];
  totalCount: number;
  pageSize: number;
  currentPage: number;
  cities: Array<{ slug: string; name: string }>;
  localities: LocalityOption[];
  localityNeedsCity: boolean;
}) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const localityDisabled = localityNeedsCity && !filters.city;
  const selectedLocality = localities.find((option) => option.id === filters.locality);
  const order = libraries.map((library) => library.id);
  const incomplete = libraries.filter((library) => (library.profile_completeness_score ?? 0) < COMPLETE_SCORE).map((library) => library.id);
  // eslint-disable-next-line react-hooks/purity -- server component: one timestamp per request.
  const now = Date.now();

  return (
    <div className="p-8">
      <div className="mb-6 flex flex-col gap-4">
        <div>
          <h1 className="mb-1 text-2xl font-bold text-black">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>

        <AutoSubmitFilterForm className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
              <Search className="h-4 w-4 text-muted-foreground" />
            </div>
            <input
              type="text"
              name="q"
              defaultValue={filters.q}
              placeholder="Search libraries..."
              className="w-full rounded-lg border border-border py-2 pl-9 pr-4 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <select name="city" defaultValue={filters.city || ""} aria-label="City" className={selectClass}>
            <option value="">All cities</option>
            {cities.map((option) => (
              <option key={option.slug} value={option.name}>
                {option.name}
              </option>
            ))}
          </select>

          <select
            key={filters.city || "none"}
            name="locality"
            defaultValue={filters.locality || ""}
            disabled={localityDisabled}
            aria-label="Locality"
            className={selectClass}
          >
            <option value="">{localityDisabled ? "Pick a city first" : "All localities"}</option>
            {localities.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
                {localityNeedsCity ? "" : `, ${option.city}`} · {option.complete}/{option.total} complete
              </option>
            ))}
          </select>

          <select name="missing" defaultValue={filters.missing || ""} aria-label="Missing data" className={selectClass}>
            <option value="">Any data</option>
            {MISSING_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <select name="verified" defaultValue={filters.verified || ""} aria-label="Verification" className={selectClass}>
            <option value="">All verification</option>
            <option value="verified">Verified only</option>
            <option value="unverified">Not verified</option>
          </select>

          <select name="sort" defaultValue={filters.sort || ""} aria-label="Sort" className={selectClass}>
            <option value="">Sort: Score (Hi-Lo)</option>
            <option value="score_asc">Sort: Score (Lo-Hi)</option>
            <option value="name_asc">Sort: Name (A-Z)</option>
            <option value="recent">Sort: Recently Updated</option>
          </select>

          <button type="submit" className="hidden" aria-hidden="true" />
        </AutoSubmitFilterForm>

        {selectedLocality ? (
          <div className="flex items-center gap-3 text-sm">
            <span className="font-medium text-black">{selectedLocality.name}</span>
            <div className="h-2 w-40 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.round((selectedLocality.complete / Math.max(1, selectedLocality.total)) * 100)}%` }} />
            </div>
            <span className="text-muted-foreground">
              {selectedLocality.complete} of {selectedLocality.total} complete
            </span>
          </div>
        ) : null}
      </div>

      {banner}

      <EditorQueue order={order} incomplete={incomplete}>
        <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="border-b border-border bg-muted/50 font-medium text-muted-foreground">
                <tr>
                  <th className="px-6 py-4">Name</th>
                  <th className="px-6 py-4">Locality</th>
                  <th className="px-6 py-4">City</th>
                  <th className="px-6 py-4">Phone</th>
                  <th className="px-6 py-4">Timings</th>
                  <th className="px-6 py-4 text-center" title="Hover a score to see what's missing">Score</th>
                  <th className="px-6 py-4">Verified</th>
                  <th className="px-6 py-4" title="Only admins and sales can see these">Notes</th>
                  <th className="px-6 py-4">Last edited</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {libraries.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-12 text-center text-muted-foreground">
                      No libraries match these filters.
                    </td>
                  </tr>
                ) : (
                  libraries.map((lib) => (
                    <tr key={lib.id} className="transition-colors hover:bg-muted/50">
                      <td className="px-6 py-4 font-semibold text-black">
                        <div className="flex max-w-64 items-center">
                          <span className="truncate" title={lib.display_name}>{lib.display_name}</span>
                          <StaleBadge reviewedAt={lib.last_sales_reviewed_at ?? null} now={now} />
                        </div>
                      </td>
                      <td className="max-w-45 truncate px-6 py-4 text-muted-foreground">{lib.locality || "-"}</td>
                      <td className="px-6 py-4 capitalize text-muted-foreground">{lib.city}</td>
                      <td className="px-6 py-4 text-muted-foreground">
                        <InlinePhoneCell key={`${lib.id}:${lib.phone_number ?? ""}`} id={lib.id} value={lib.phone_number} />
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        <InlineTimingsCell key={`${lib.id}:${lib.opening_time ?? ""}:${lib.closing_time ?? ""}`} id={lib.id} opening={lib.opening_time} closing={lib.closing_time} />
                      </td>
                      <td className="px-6 py-4 text-center">
                        <ScoreBadge library={lib} />
                      </td>
                      <td className="px-6 py-4">
                        <VerificationStatusSelect id={lib.id} value={lib.verification_status === "verified" ? "verified" : "unverified"} />
                      </td>
                      <td className="px-6 py-4">
                        <NotesCell key={lib.id} libraryId={lib.id} libraryName={lib.display_name} latest={lib.latest_note} canDeleteAny={allowDelete} />
                      </td>
                      <td className="px-6 py-4 text-muted-foreground"><LastEdited at={lib.updated_at} /></td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-4">
                          <EditLibraryModal library={lib} allowDelete={allowDelete} />
                          <Link href={`/${lib.city.toLowerCase()}/library/${lib.slug}`} target="_blank" className="whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            View public page
                          </Link>
                          {lib.map_link ? (
                            <Link href={lib.map_link} target="_blank" className="whitespace-nowrap text-xs font-medium text-primary hover:underline">
                              Open map link
                            </Link>
                          ) : (
                            <span className="text-xs text-muted-foreground">No map link</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </EditorQueue>

      <div className="mt-6 flex items-center justify-between text-sm">
        <p className="text-muted-foreground">
          Page {currentPage} of {totalPages} · {totalCount} libraries
        </p>
        <div className="flex items-center gap-2">
          {currentPage > 1 && (
            <Link href={buildHref(basePath, filters, currentPage - 1)} className="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">
              Previous
            </Link>
          )}
          {currentPage < totalPages && (
            <Link href={buildHref(basePath, filters, currentPage + 1)} className="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">
              Next
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
