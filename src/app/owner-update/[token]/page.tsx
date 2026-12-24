import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase-server";
import { findOutreach, outreachDb } from "@/lib/owner-outreach";
import { markNotMyLibrary, saveOwnerUpdate } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Update your library | LibraryNear",
  robots: { index: false, follow: false },
};

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ saved?: string; removed?: string; error?: string }>;
};

const ERRORS: Record<string, string> = {
  empty: "Fill at least one field. / कम से कम एक जानकारी भरें।",
  save: "We couldn't save that. Please try again. / सेव नहीं हुआ, फिर से कोशिश करें।",
  busy: "Too many tries. Please wait an hour. / बहुत बार कोशिश हुई, एक घंटे बाद करें।",
};

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-md px-5 py-10">{children}</main>;
}

export default async function OwnerUpdatePage({ params, searchParams }: PageProps) {
  const { token } = await params;
  const { saved, removed, error } = await searchParams;

  if (removed) {
    return (
      <Shell>
        <h1 className="text-xl font-bold text-gray-900">Thank you. We won&apos;t message this number again.</h1>
        <p className="mt-2 text-gray-600">धन्यवाद। हम इस नंबर पर दोबारा मैसेज नहीं करेंगे।</p>
      </Shell>
    );
  }

  const outreach = await findOutreach(token);
  if (!outreach) {
    return (
      <Shell>
        <h1 className="text-xl font-bold text-gray-900">This link has expired.</h1>
        <p className="mt-2 text-gray-600">
          Reply on WhatsApp and we&apos;ll send a new one. / यह लिंक पुराना हो गया है, WhatsApp पर जवाब दें तो नया लिंक भेजेंगे।
        </p>
      </Shell>
    );
  }

  const { data: library } = await supabaseServer
    .from("library_branches")
    .select("display_name, city, opening_time, closing_time, total_seats, slug")
    .eq("id", outreach.library_branch_id)
    .maybeSingle();

  if (!saved && !outreach.status.startsWith("updated")) {
    await outreachDb
      .from("library_owner_outreach")
      .update({ opened_at: new Date().toISOString(), ...(["sent", "delivered", "read"].includes(outreach.status) ? { status: "opened" } : {}) })
      .eq("id", outreach.id)
      .is("opened_at", null);
  }

  if (saved) {
    return (
      <Shell>
        <h1 className="text-xl font-bold text-gray-900">Saved. Thank you!</h1>
        <p className="mt-2 text-gray-600">
          Students will see these details on {library?.display_name ?? "your listing"} shortly. / आपकी जानकारी जल्द ही पेज पर दिखेगी।
        </p>
        <p className="mt-4 text-sm text-gray-500">You can open this link again any time in the next 30 days to change them.</p>
      </Shell>
    );
  }

  const save = saveOwnerUpdate.bind(null, token);
  const notMine = markNotMyLibrary.bind(null, token);
  const is24 = library?.opening_time === "00:00" && library?.closing_time === "00:00";
  const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base text-gray-900";

  return (
    <Shell>
      <p className="text-sm font-medium text-gray-500">LibraryNear</p>
      <h1 className="mt-1 text-2xl font-bold text-gray-900">{library?.display_name ?? "Your library"}</h1>
      <p className="mt-2 text-gray-600">
        Students ask us for your fees and timings. Fill what you can; it takes a minute and it&apos;s free.
        <br />
        छात्र आपकी फीस और समय पूछते हैं। जो पता हो वो भरें, एक मिनट लगेगा, कोई चार्ज नहीं।
      </p>

      {error && ERRORS[error] ? <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{ERRORS[error]}</p> : null}

      <form action={save} className="mt-6 space-y-5">
        <fieldset>
          <legend className="font-semibold text-gray-900">Timings / समय</legend>
          <label className="mt-2 flex items-center gap-2 text-gray-800">
            <input type="checkbox" name="open_24h" defaultChecked={is24} className="h-5 w-5" /> Open 24 hours / 24 घंटे खुला
          </label>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <label className="text-sm text-gray-700">
              Opens / खुलता है
              <input type="time" name="opening_time" defaultValue={is24 ? "" : library?.opening_time ?? ""} className={input} />
            </label>
            <label className="text-sm text-gray-700">
              Closes / बंद होता है
              <input type="time" name="closing_time" defaultValue={is24 ? "" : library?.closing_time ?? ""} className={input} />
            </label>
          </div>
        </fieldset>

        <fieldset>
          <legend className="font-semibold text-gray-900">Monthly fee / महीने की फीस (₹)</legend>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <label className="text-sm text-gray-700">
              Any free seat / कोई भी सीट
              <input inputMode="numeric" name="fee_unreserved" placeholder="e.g. 800" className={input} />
            </label>
            <label className="text-sm text-gray-700">
              Fixed seat / फिक्स सीट
              <input inputMode="numeric" name="fee_reserved" placeholder="e.g. 1200" className={input} />
            </label>
          </div>
        </fieldset>

        <label className="block text-sm text-gray-700">
          <span className="font-semibold text-gray-900">Total seats / कुल सीटें</span>
          <input inputMode="numeric" name="total_seats" defaultValue={library?.total_seats ?? ""} className={input} />
        </label>

        <label className="block text-sm text-gray-700">
          <span className="font-semibold text-gray-900">Anything else? (AC, Wi-Fi, girls only…) / कुछ और?</span>
          <textarea name="note" rows={3} className={input} />
        </label>

        <button type="submit" className="w-full rounded-lg bg-gray-900 py-3 text-base font-semibold text-white">
          Save / सेव करें
        </button>
      </form>

      <form action={notMine} className="mt-6 text-center">
        <button type="submit" className="text-sm text-gray-500 underline">
          This is not my library / यह मेरी लाइब्रेरी नहीं है
        </button>
      </form>
    </Shell>
  );
}
