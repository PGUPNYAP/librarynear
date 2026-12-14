import { NextResponse } from "next/server";
import { syncAllFocusxLibraries } from "@/lib/focusx";

/**
 * Nightly (Vercel Cron, see vercel.json): re-read the plans of every library linked to
 * FocusX, in case an update was missed. Protected by CRON_SECRET.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await syncAllFocusxLibraries();
    return NextResponse.json(result, { status: result.failed ? 500 : 200 });
  } catch (error) {
    console.error("Nightly FocusX sync failed:", error);
    return NextResponse.json({ error: "Sync failed" }, { status: 502 });
  }
}
