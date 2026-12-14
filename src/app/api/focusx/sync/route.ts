import { NextResponse } from "next/server";
import { findLinkedBranch, isFocusxRequest, syncFocusxLibrary } from "@/lib/focusx";

export const dynamic = "force-dynamic";

/** FocusX calls this when a library's plans or approval change. We then read the plans back from FocusX. */
export async function POST(request: Request) {
  if (!isFocusxRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { libraryId?: unknown } | null;
  const libraryId = typeof body?.libraryId === "string" ? body.libraryId.trim() : "";
  if (!libraryId || libraryId.length > 64) return NextResponse.json({ error: "libraryId is required" }, { status: 400 });

  try {
    const branchId = await findLinkedBranch(libraryId);
    if (!branchId) return NextResponse.json({ linked: false });
    return NextResponse.json({ linked: true, ...(await syncFocusxLibrary(branchId, libraryId)) });
  } catch (error) {
    console.error("FocusX plan sync failed:", error);
    return NextResponse.json({ error: "Sync failed" }, { status: 502 });
  }
}
