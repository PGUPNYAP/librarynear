import { getLibraryOpsPage, getLocalityOptions } from "@/lib/library-ops";
import { requireApprovedStaff } from "@/lib/staff-access";
import { getActiveCities } from "@/lib/cities-server";
import { LibraryOpsView } from "./library-ops-view";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminLibrariesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; city?: string; locality?: string; missing?: string; sort?: string; verified?: string; page?: string }>;
}) {
  await requireApprovedStaff(["admin"]);

  const { q, city, locality: rawLocality, missing, sort, verified, page } = await searchParams;
  const currentPage = Math.max(1, Number(page ?? "1") || 1);
  // Localities belong to a city, so the filter only applies with a city chosen.
  const locality = city && rawLocality && UUID_PATTERN.test(rawLocality) ? rawLocality : undefined;

  const [{ libraries, totalCount, pageSize, error }, cities, localities] = await Promise.all([
    getLibraryOpsPage({ q, city, localityId: locality, missing, verified, sort, page: currentPage }),
    getActiveCities(),
    city ? getLocalityOptions({ city }) : Promise.resolve([]),
  ]);

  if (error) {
    return <div className="p-8 text-red-500">Error loading libraries: {error.message}</div>;
  }

  return (
    <LibraryOpsView
      basePath="/admin/libraries"
      title="Libraries Editor"
      description="Clean, verify, and review libraries. Showing 100 libraries per page. Hover a score to see what's missing."
      allowDelete
      filters={{ q, city, locality, missing, sort, verified }}
      libraries={libraries}
      totalCount={totalCount}
      pageSize={pageSize}
      currentPage={currentPage}
      cities={cities}
      localities={localities}
      localityNeedsCity
    />
  );
}
