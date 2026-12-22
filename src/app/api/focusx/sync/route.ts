import { NextResponse } from "next/server";
import { isFocusxRequest, syncFocusxLibrary } from "@/lib/focusx";

export const dynamic = "force-dynamic";

/** FocusX calls this when a library is approved or anything on it changes. We then read it back from FocusX. */
export async function POST(request: Request) {
  if (!isFocusxRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { libraryId?: unknown } | null;
  const libraryId = typeof body?.libraryId === "string" ? body.libraryId.trim() : "";
  if (!libraryId || libraryId.length > 64) return NextResponse.json({ error: "libraryId is required" }, { status: 400 });

  try {
    return NextResponse.json(await syncFocusxLibrary(libraryId));
  } catch (error) {
    console.error("FocusX sync failed:", error);
    return NextResponse.json({ error: "Sync failed" }, { status: 502 });
  }
}
