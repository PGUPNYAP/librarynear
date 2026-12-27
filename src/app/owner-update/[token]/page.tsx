import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase-server";
import { findOutreach, outreachDb } from "@/lib/owner-outreach";
import { pricingFromSaved } from "@/lib/pricing-form";
import { OwnerUpdateForm } from "./owner-update-form";
import { GoogleLinkStep } from "./google-link-step";
import { citySlug } from "@/lib/places";
import { getSiteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Update your library | LibraryNear",
  robots: { index: false, follow: false },
};

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ saved?: string; removed?: string }>;
};

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-md px-5 py-10">{children}</main>;
}

export default async function OwnerUpdatePage({ params, searchParams }: PageProps) {
  const { token } = await params;
  const { saved, removed } = await searchParams;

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
    .select("display_name, city, opening_time, closing_time, total_seats, slug, offers")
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
        {library?.slug && library.city ? (
          <GoogleLinkStep pageUrl={`${getSiteUrl()}/${citySlug(library.city)}/library/${library.slug}?utm_source=google&utm_medium=organic&utm_campaign=gbp`} />
        ) : null}
      </Shell>
    );
  }

  const { data: planRows } = await supabaseServer
    .from("library_fee_plans")
    .select("plan_key, title, validity_days, slots, sale_starts_on, sale_ends_on, plan_category, duration_key, seat_type, hours_per_day, base_price, price, discount_percentage, offer_name, description, sort_order")
    .eq("library_branch_id", outreach.library_branch_id)
    .eq("is_active", true)
    .order("sort_order");
  // Older plans keep the price in `price` only.
  const initialPricing = pricingFromSaved((planRows ?? []).map((row) => ({ ...row, base_price: row.base_price ?? row.price })), library?.offers);

  return (
    <Shell>
      <p className="text-sm font-medium text-gray-500">LibraryNear</p>
      <h1 className="mt-1 text-2xl font-bold text-gray-900">{library?.display_name ?? "Your library"}</h1>
      <p className="mt-2 text-gray-600">
        Students ask us for your fees and timings. Fill what you can; it&apos;s free, and you can come back to this link for 30 days.
        <br />
        छात्र आपकी फीस और समय पूछते हैं। जो पता हो वो भरें, कोई चार्ज नहीं।
      </p>
      <OwnerUpdateForm
        token={token}
        initialPricing={initialPricing}
        initialOpening={library?.opening_time?.slice(0, 5) ?? ""}
        initialClosing={library?.closing_time?.slice(0, 5) ?? ""}
        initialSeats={library?.total_seats ? String(library.total_seats) : ""}
      />
    </Shell>
  );
}
