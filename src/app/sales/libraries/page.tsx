import { getLibraryOpsPage, getLocalityOptions } from "@/lib/library-ops";
import { requireApprovedStaff } from "@/lib/staff-access";
import { getActiveCities } from "@/lib/cities-server";
import { supabaseServer } from "@/lib/supabase-server";
import { LibraryOpsView } from "@/app/admin/libraries/library-ops-view";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SalesLibrariesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; city?: string; locality?: string; missing?: string; sort?: string; verified?: string; page?: string }>;
}) {
  const staff = await requireApprovedStaff(["sales", "admin"]);
  const { q, city, locality: rawLocality, missing, sort, verified, page } = await searchParams;
  const currentPage = Math.max(1, Number(page ?? "1") || 1);
  const isSales = staff.effectiveRole === "sales";

  const { data: assignments } = await supabaseServer
    .from("sales_locality_assignments")
    .select("locality, city, locality_id")
    .eq("user_id", staff.user.id);

  const normalizedAssignments = (assignments ?? []).filter((assignment) => !city || assignment.city === city);
  const assignedIds = normalizedAssignments
    .map((assignment) => assignment.locality_id)
    .filter((value): value is string => Boolean(value));
  const allowedLocalityIds = isSales ? assignedIds : undefined;

  // Sales pick from their own localities; admins need a city first.
  let locality = rawLocality && UUID_PATTERN.test(rawLocality) ? rawLocality : undefined;
  if (locality && isSales && !assignedIds.includes(locality)) locality = undefined;
  if (locality && !isSales && !city) locality = undefined;

  const [{ libraries, totalCount, pageSize, error }, cities, localities] = await Promise.all([
    getLibraryOpsPage({ q, city, localityId: locality, missing, verified, sort, page: currentPage, allowedLocalityIds }),
    getActiveCities(),
    isSales ? getLocalityOptions({ city, onlyIds: assignedIds }) : city ? getLocalityOptions({ city }) : Promise.resolve([]),
  ]);

  if (error) {
    return <div className="p-8 text-red-500">Error loading libraries: {error.message}</div>;
  }

  return (
    <LibraryOpsView
      basePath="/sales/libraries"
      title="Assigned Libraries"
      description="Review libraries page by page. Showing 100 libraries per page. Hover a score to see what's missing."
      banner={
        isSales ? (
          <div className="mb-5 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
            Assigned localities:{" "}
            {normalizedAssignments.length > 0 ? normalizedAssignments.map((item) => `${item.locality}, ${item.city}`).join(" | ") : "No locality assignments yet"}
          </div>
        ) : null
      }
      allowDelete={false}
      filters={{ q, city, locality, missing, sort, verified }}
      libraries={libraries}
      totalCount={totalCount}
      pageSize={pageSize}
      currentPage={currentPage}
      cities={cities}
      localities={localities}
      localityNeedsCity={!isSales}
    />
  );
}
