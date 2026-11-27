/** Shown instantly while an admin page loads its data. */
export default function AdminLoading() {
  return (
    <div className="p-8" aria-busy="true" aria-label="Loading">
      <div className="h-7 w-48 animate-pulse rounded-lg bg-muted" />
      <div className="mt-2 h-4 w-72 animate-pulse rounded bg-muted" />
      <div className="mt-8 space-y-3">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="h-12 animate-pulse rounded-xl bg-white" />
        ))}
      </div>
    </div>
  );
}
