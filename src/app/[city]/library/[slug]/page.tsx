import { notFound, permanentRedirect } from "next/navigation";
import Link from "next/link";
import { unstable_cache } from "next/cache";
import { Armchair, ChevronDown, Clock, ExternalLink, IndianRupee, MapPin, Navigation, ShieldCheck, Star, TrainFront } from "lucide-react";
import { supabaseServer } from "@/lib/supabase-server";
import { getOptimizedImageUrl } from "@/lib/library-images";
import { logPerf, measureAsync } from "@/lib/perf";
import { EnquiryForm } from "@/components/enquiry-form";
import type { Tables } from "@/types/supabase";
import type { Metadata } from "next";
import { PlansSection } from "@/components/library-detail/plans-section";
import { monthlyPrice } from "@/lib/library-plans";
import { todayIST } from "@/lib/offers";
import type { Json } from "@/types/supabase";
import { ContactActions, MobileContactBar } from "@/components/library-detail/contact-actions";
import { AmenitiesGrid } from "@/components/amenities-grid";
import { MapEmbed } from "@/components/map-embed";
import { FocusxPlans, type BookablePlan } from "@/components/focusx-plans";
import type { FocusxOtherPlan } from "@/lib/focusx-plans";
import { LibraryDetailActions } from "@/components/library-detail-actions";
import { LibraryPhotoGallery } from "@/components/library-photo-gallery";
import { getSiteUrl } from "@/lib/site-url";
import { LibraryReviews } from "@/components/library-reviews";
import { citySlug, libraryTitleParts, toPlaceSlug } from "@/lib/places";
import { type LibraryCardData, runLibraryCardQuery, withCardImage } from "@/lib/library-card-data";
import {
  buildAnswerSummary,
  buildLibraryFaqs,
  buildOpeningHoursSpecification,
  faqPageSchema,
  formatInr,
  formatPriceRange,
  formatTimingLabel,
  getPriceRange,
} from "@/lib/library-seo";

type LibraryBranch = Tables<"library_branches">;
type FeePlan = Tables<"library_fee_plans">;
type LibraryImage = Pick<Tables<"library_images">, "imagekit_url" | "sort_order" | "is_cover" | "created_at">;

type LibraryDetailData = Pick<
  LibraryBranch,
  | "id"
  | "updated_at"
  | "slug"
  | "city"
  | "display_name"
  | "locality"
  | "district"
  | "formatted_address"
  | "full_address"
  | "latitude"
  | "longitude"
  | "map_link"
  | "nearest_metro"
  | "nearest_metro_distance_km"
  | "verification_status"
  | "opening_time"
  | "closing_time"
  | "pin_code"
  | "description"
  | "amenities_text"
  | "total_seats"
  | "phone_number"
  | "state"
  | "aggregate_rating"
  | "review_count"
> & {
  offers?: Json | null;
  library_fee_plans: FeePlan[] | null;
  library_images: LibraryImage[] | null;
  booking: Booking | null;
};

/** Set when the library is linked to FocusX and can be booked there. */
type Booking = { focusxLibraryId: string; plans: BookablePlan[] };

const LIBRARY_DETAIL_SELECT = `
  id,
  updated_at,
  slug,
  city,
  display_name,
  locality,
  district,
  formatted_address,
  full_address,
  latitude,
  longitude,
  map_link,
  nearest_metro,
  nearest_metro_distance_km,
  verification_status,
  opening_time,
  closing_time,
  pin_code,
  description,
  amenities_text,
  total_seats,
  phone_number,
  state,
  aggregate_rating,
  review_count,
  offers,
  library_fee_plans (
    id,
    library_branch_id,
    plan_name,
    price,
    currency,
    description,
    duration_label,
    seat_type,
    hours_per_day,
    base_price,
    discount_percentage,
    discounted_price,
    plan_category,
    offer_name,
    sort_order,
    is_active,
    plan_key,
    title,
    validity_days,
    slots,
    sale_starts_on,
    sale_ends_on,
    updated_at
  ),
  library_images (
    imagekit_url,
    sort_order,
    is_cover,
    created_at
  )
`;

interface PageProps {
  params: Promise<{ city: string; slug: string }>;
}

// Library pages are rendered on first request and cached (ISR). Pre-rendering
// all ~12k pages at build time is slow and costs build minutes for no benefit.
export async function generateStaticParams() {
  return [];
}

// Edits call revalidatePath() for the page, so a long window is safe and cheap.
// LibraryNear's WhatsApp Business number (digits only, e.g. 919876543210). Owners message
// "UPDATE <slug>" and get a private link back (src/app/api/whatsapp/webhook).
const OWNER_WHATSAPP_NUMBER = (process.env.NEXT_PUBLIC_WHATSAPP_BUSINESS_NUMBER ?? "").replace(/\D/g, "");

export const revalidate = 2592000; // 30 days (edits call revalidatePath)

function formatTimeLabel(value: string | null | undefined) {
  if (!value) return null;

  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return value;
  }

  const period = hours >= 12 ? "PM" : "AM";
  const normalizedHours = hours % 12 || 12;
  return `${normalizedHours}:${String(minutes).padStart(2, "0")} ${period}`;
}

function formatCurrency(value: number | null | undefined, currency = "INR") {
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function getStartingPrice(feePlans: FeePlan[]) {
  const prices = feePlans.map(monthlyPrice).filter((value): value is number => value !== null);

  if (prices.length === 0) return null;
  return Math.min(...prices);
}

function buildLibraryDescription(lib: LibraryDetailData, feePlans: FeePlan[], amenities: string[]) {
  const locationParts = [lib.locality, lib.district, lib.city].filter(Boolean);
  const locationLabel = locationParts.join(", ");
  const openingLabel = formatTimeLabel(lib.opening_time);
  const closingLabel = formatTimeLabel(lib.closing_time);
  const startingPrice = getStartingPrice(feePlans);
  const priceLabel = formatCurrency(startingPrice, feePlans[0]?.currency ?? "INR");
  const amenityHighlights = amenities.slice(0, 4).join(", ");

  const parts = [
    `${lib.display_name} is a study library in ${locationLabel || lib.city}.`,
    lib.nearest_metro
      ? lib.nearest_metro_distance_km
        ? `It is around ${lib.nearest_metro_distance_km} km from ${lib.nearest_metro} metro station.`
        : `It is located near ${lib.nearest_metro} metro station.`
      : null,
    openingLabel && closingLabel
      ? `Typical operating hours are from ${openingLabel} to ${closingLabel}.`
      : null,
    lib.total_seats ? `The library lists ${lib.total_seats} seats for students.` : null,
    priceLabel ? `Plans start from ${priceLabel}.` : null,
    amenityHighlights ? `Common amenities include ${amenityHighlights}.` : null,
  ];

  return parts.filter(Boolean).join(" ");
}

function buildMetadataDescription(lib: LibraryDetailData, feePlans: FeePlan[]) {
  const startingPrice = getStartingPrice(feePlans);
  const priceLabel = formatCurrency(startingPrice, feePlans[0]?.currency ?? "INR");

  // The name already carries the area ("X, Shaheen Bagh"), so the area is only
  // added when it is missing. Trailing dots in names would double up.
  const name = lib.display_name.replace(/[.\s]+$/, "");
  const area = lib.locality ?? lib.district ?? null;
  const place = [area && !name.toLowerCase().includes(area.toLowerCase()) ? area : null, lib.city]
    .filter(Boolean)
    .join(", ");
  const reviews = lib.review_count ?? 0;
  return [
    `${name}: a study library in ${place}`,
    lib.nearest_metro ? `Near ${lib.nearest_metro}` : null,
    priceLabel ? `Plans from ${priceLabel}` : null,
    reviews > 0 && lib.aggregate_rating ? `Rated ${Number(lib.aggregate_rating).toFixed(1)} by ${reviews} ${reviews === 1 ? "student" : "students"}` : null,
    "See photos, fees, timings and directions.",
  ]
    .filter(Boolean)
    .join(". ");
}

function normalizeLibraryDetail(data: LibraryDetailData): LibraryDetailData {
  const library_fee_plans = (data.library_fee_plans ?? [])
    .filter((plan) => plan.is_active !== false)
    .sort((a, b) => (a.sort_order ?? 999) - (b.sort_order ?? 999));

  const library_images = [...(data.library_images ?? [])].sort((a, b) => {
    const aPriority = a.is_cover ? 0 : 1;
    const bPriority = b.is_cover ? 0 : 1;
    if (aPriority !== bPriority) return aPriority - bPriority;
    return (a.sort_order ?? 999) - (b.sort_order ?? 999);
  });

  return {
    ...data,
    library_fee_plans,
    library_images,
  };
}

async function getBooking(slug: string): Promise<Booking | null> {
  const { data, error } = await supabaseServer
    .from("library_branches")
    .select("focusx_library_id, focusx_other_plans, library_fee_plans(focusx_plan_id, duration_key, duration_label, seat_type, hours_per_day, price, base_price, sort_order)")
    .eq("slug", slug)
    .eq("is_active", true)
    .not("focusx_library_id", "is", null)
    .maybeSingle();
  // Before the FocusX migration the column doesn't exist (42703) and nothing is bookable. Any other
  // failure must not be cached for a month as "not bookable", so the last good page stays up instead.
  if (error && error.code !== "42703") throw new Error(error.message);
  if (!data) return null;

  const row = data as unknown as {
    focusx_library_id: string;
    focusx_other_plans: FocusxOtherPlan[] | null;
    library_fee_plans: Array<Omit<FocusxOtherPlan, "focusx_plan_id"> & { focusx_plan_id: string | null; duration_key: string; sort_order: number | null }>;
  };
  const plans = [...row.library_fee_plans.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), ...(row.focusx_other_plans ?? [])].flatMap((plan) =>
    plan.focusx_plan_id
      ? [{
          focusxPlanId: plan.focusx_plan_id,
          // "3 months" rather than the site's "Quarterly": clearer next to 1, 6 and 12 months.
          duration: "duration_key" in plan ? plan.duration_key.replace(/^(\d+)_month$/, (_, months) => (months === "1" ? "1 month" : `${months} months`)) : plan.duration_label,
          reserved: plan.seat_type === "reserved",
          hoursPerDay: plan.hours_per_day,
          price: plan.price,
          basePrice: plan.base_price,
        }]
      : [],
  );
  return plans.length > 0 ? { focusxLibraryId: row.focusx_library_id, plans } : null;
}

async function getLibraryDetailData(slug: string): Promise<LibraryDetailData | null> {
  const [{ data, error }, booking] = await Promise.all([
    supabaseServer
      .from("library_branches")
      .select(LIBRARY_DETAIL_SELECT)
      .eq("slug", slug)
      .eq("is_active", true)
      .single(),
    getBooking(slug),
  ]);

  if (error || !data) return null;
  return { ...normalizeLibraryDetail(data as unknown as LibraryDetailData), booking };
}

const getCachedLibraryDetailData = unstable_cache(
  async (slug: string) => getLibraryDetailData(slug),
  ["library-detail-data"],
  {
    revalidate: 2592000,
    tags: ["library-detail"],
  },
);

const getLibraryDetailForRoute =
  process.env.NODE_ENV === "development" ? getLibraryDetailData : getCachedLibraryDetailData;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { city, slug } = await params;
  const lib = await getLibraryDetailForRoute(slug);
  if (!lib) return { title: "Library not found", robots: { index: false, follow: true } };
  const feePlans = lib.library_fee_plans ?? [];
  const amenities = parseAmenities(lib.amenities_text);

  const siteUrl = getSiteUrl();
  // Canonical always uses the library's real city, whatever city is in the URL.
  const pageUrl = `${siteUrl}/${citySlug(lib.city)}/library/${slug}`;
  void city;
  const previewImage =
    (lib.library_images?.[0]?.imagekit_url
      ? getOptimizedImageUrl(lib.library_images[0].imagekit_url, "detailHero")
      : null) || `${siteUrl}/logo-icon.webp`;
  // The root layout template appends " | LibraryNear"; never add it here too.
  const previewTitle = libraryTitleParts(lib.display_name, lib.locality, lib.city).join(", ");
  const previewDescription = buildMetadataDescription(lib, feePlans);
  const keywords = [
    lib.display_name,
    lib.locality,
    lib.city,
    lib.nearest_metro ? `${lib.nearest_metro} metro` : null,
    "study library",
    "reading room",
    ...(amenities.slice(0, 4)),
  ].filter(Boolean) as string[];

  return {
    title: previewTitle,
    description: previewDescription,
    keywords,
    robots: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      type: "website",
      url: pageUrl,
      title: `${previewTitle} | LibraryNear`,
      description: previewDescription,
      siteName: "LibraryNear",
      images: [
        {
          url: previewImage,
          width: 1200,
          height: 800,
          alt: `${lib.display_name} on LibraryNear`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${previewTitle} | LibraryNear`,
      description: previewDescription,
      images: [previewImage],
    },
  };
}

function parseAmenities(amenitiesText: string | null): string[] {
  if (!amenitiesText) return [];
  return amenitiesText
    .split(/[,•|\n]/)
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 12);
}

type NearbyLibrary = LibraryCardData & { coverImageUrl: string | null };

async function getNearbyLibraries(city: string, locality: string | null, excludeId: string) {
  if (!locality) return [] as NearbyLibrary[];
  const rows = await runLibraryCardQuery((selectClause) =>
    supabaseServer
      .from("library_branches")
      .select(selectClause)
      .eq("is_active", true)
      .eq("city", city)
      .eq("locality", locality)
      .neq("id", excludeId)
      .order("profile_completeness_score", { ascending: false })
      .limit(6),
  );
  return rows.map(withCardImage) as NearbyLibrary[];
}

const getCachedNearbyLibraries = unstable_cache(getNearbyLibraries, ["library-detail-nearby-v1"], {
  revalidate: 2592000,
  tags: ["library-cards"],
});

type PublishedReview = {
  id: string;
  rating: number;
  review_text: string;
  created_at: string;
  reviewer_name: string | null;
  reviewer_photo_url: string | null;
  source: string | null;
  profiles: { full_name: string | null; avatar_url: string | null } | null;
};

async function getPublishedReviews(libraryId: string): Promise<PublishedReview[]> {
  const { data } = await supabaseServer
    .from("library_reviews")
    .select("id, rating, review_text, created_at, reviewer_name, reviewer_photo_url, source, profiles(full_name, avatar_url)")
    .eq("library_branch_id", libraryId)
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(50);
  return (data || []) as unknown as PublishedReview[];
}

const getCachedPublishedReviews = unstable_cache(getPublishedReviews, ["library-detail-reviews-v1"], {
  revalidate: 86400,
  tags: ["library-detail", "library-reviews"],
});

export default async function LibraryDetailPage({ params }: PageProps) {
  const { city, slug } = await params;

  const libraryMeasurement = await measureAsync(
    "libraryDetailData",
    () => getLibraryDetailForRoute(slug),
  );
  const lib = libraryMeasurement.result;
  // Runs before anything is streamed, so Google receives a real 404.
  if (!lib) notFound();

  // One URL per library: send /any-city/library/x to the library's real city.
  const canonicalCity = citySlug(lib.city);
  if (city !== canonicalCity) {
    permanentRedirect(`/${canonicalCity}/library/${slug}`);
  }

  const feePlans = lib.library_fee_plans ?? [];
  const isDev = process.env.NODE_ENV === "development";
  const [reviews, nearbyLibraries] = await Promise.all([
    isDev ? getPublishedReviews(lib.id) : getCachedPublishedReviews(lib.id),
    isDev
      ? getNearbyLibraries(lib.city, lib.locality, lib.id)
      : getCachedNearbyLibraries(lib.city, lib.locality, lib.id),
  ]);

  const images = (lib.library_images ?? [])
    .map((image, index) =>
      getOptimizedImageUrl(image.imagekit_url, index === 0 ? "detailHero" : "detailThumb"),
    )
    .filter((imageUrl): imageUrl is string => Boolean(imageUrl));
  const amenities = parseAmenities(lib.amenities_text);
  const fallbackDescription = buildLibraryDescription(lib, feePlans, amenities);
  logPerf(
    "libraryDetail",
    [libraryMeasurement.metric],
    `slug="${slug}" city="${city}" images=${images.length} feePlans=${feePlans.length}`,
  );

  const seoInput = {
    ...lib,
    amenities,
    feePlans,
  };
  const answerSummary = buildAnswerSummary(seoInput);
  const faqs = buildLibraryFaqs(seoInput);
  const timingLabel = formatTimingLabel(lib);
  const priceRangeLabel = formatPriceRange(feePlans);
  const priceRange = getPriceRange(feePlans);

  const walkingMins = lib.nearest_metro_distance_km
    ? Math.round(lib.nearest_metro_distance_km * 12)
    : null;
  const siteUrl = getSiteUrl();
  const cityName = lib.city;
  const pageUrl = `${siteUrl}/${canonicalCity}/library/${slug}`;
  const localitySlug = toPlaceSlug(lib.locality);
  const openingHoursSpecification = buildOpeningHoursSpecification(lib);

  // Only first-party reviews written on LibraryNear go into structured data.
  // Imported third-party (Google) reviews are not marked up, per Google's
  // review snippet guidelines, and anonymous reviews are skipped.
  const markupReviews = reviews.filter(
    (review) => review.source === "user" && Boolean(review.profiles?.full_name),
  );

  const librarySchema = {
    "@context": "https://schema.org",
    "@type": "Library",
    "@id": `${pageUrl}#library`,
    name: lib.display_name,
    url: pageUrl,
    description: lib.description || fallbackDescription,
    image: images.slice(0, 6),
    address: {
      "@type": "PostalAddress",
      streetAddress: lib.full_address ?? lib.formatted_address,
      addressLocality: lib.locality ?? lib.district ?? cityName,
      addressRegion: lib.state ?? undefined,
      postalCode: lib.pin_code,
      addressCountry: "IN",
    },
    areaServed: {
      "@type": "City",
      name: cityName,
    },
    ...(lib.latitude && lib.longitude
      ? {
          geo: {
            "@type": "GeoCoordinates",
            latitude: lib.latitude,
            longitude: lib.longitude,
          },
          hasMap: `https://www.google.com/maps/search/?api=1&query=${lib.latitude},${lib.longitude}`,
        }
      : {}),
    ...(lib.phone_number ? { telephone: lib.phone_number } : {}),
    ...(openingHoursSpecification ? { openingHoursSpecification } : {}),
    ...(priceRange
      ? {
          priceRange:
            priceRange.min === priceRange.max
              ? `₹${priceRange.min}`
              : `₹${priceRange.min}-₹${priceRange.max}`,
        }
      : {}),
    ...(amenities.length
      ? {
          amenityFeature: amenities.map((amenity) => ({
            "@type": "LocationFeatureSpecification",
            name: amenity,
            value: true,
          })),
        }
      : {}),
    ...(lib.total_seats ? { maximumAttendeeCapacity: lib.total_seats } : {}),
    ...(feePlans.length
      ? {
          makesOffer: feePlans.slice(0, 8).map((plan) => ({
            "@type": "Offer",
            priceCurrency: plan.currency || "INR",
            price: plan.discounted_price ?? plan.price,
            name: plan.plan_name,
            description: plan.description || plan.duration_label || undefined,
            availability: "https://schema.org/InStock",
          })),
        }
      : {}),
    ...(markupReviews.length
      ? {
          review: markupReviews.slice(0, 10).map((r) => ({
            "@type": "Review",
            author: { "@type": "Person", name: r.profiles?.full_name },
            datePublished: r.created_at?.split("T")[0],
            reviewRating: { "@type": "Rating", ratingValue: r.rating, bestRating: 5 },
            reviewBody: r.review_text,
          })),
        }
      : {}),
  };
  const breadcrumbItems = [
    { name: "Home", item: siteUrl },
    { name: cityName, item: `${siteUrl}/${canonicalCity}` },
    ...(lib.locality
      ? [{ name: lib.locality, item: `${siteUrl}/${canonicalCity}/locality/${localitySlug}` }]
      : []),
    { name: lib.display_name, item: pageUrl },
  ];
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      item: entry.item,
    })),
  };
  // Newest change to the listing, its plans or its photos.
  const lastUpdated =
    [lib.updated_at, ...(lib.library_fee_plans ?? []).map((plan) => plan.updated_at), ...(lib.library_images ?? []).map((image) => image.created_at)]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;
  const webPageSchema = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": pageUrl,
    url: pageUrl,
    name: libraryTitleParts(lib.display_name, lib.locality, cityName).join(", "),
    about: { "@id": `${pageUrl}#library` },
    isPartOf: { "@id": `${siteUrl}/#website` },
    publisher: { "@id": `${siteUrl}/#organization` },
    speakable: { "@type": "SpeakableSpecification", cssSelector: ["#library-summary"] },
    ...(lastUpdated ? { dateModified: lastUpdated } : {}),
  };
  const jsonLd = [librarySchema, breadcrumbSchema, webPageSchema, faqPageSchema(faqs)];

  const sourcePage = `/${canonicalCity}/library/${slug}`;
  const startingPrice = priceRange ? formatInr(priceRange.min) : null;
  const ratingLabel =
    lib.aggregate_rating && lib.review_count
      ? `${lib.aggregate_rating.toFixed(1)} (${lib.review_count} review${lib.review_count === 1 ? "" : "s"})`
      : null;
  const address = lib.full_address ?? lib.formatted_address;
  const metroLabel = lib.nearest_metro
    ? walkingMins && walkingMins <= 25
      ? `${walkingMins} min walk`
      : lib.nearest_metro_distance_km
        ? `${lib.nearest_metro_distance_km} km away`
        : "Nearby"
    : null;

  const facts = [
    { icon: IndianRupee, label: "Fees from", value: startingPrice ?? "Ask library", href: "#fees" },
    { icon: Clock, label: "Timings", value: timingLabel ?? "Ask library" },
    ...(lib.nearest_metro ? [{ icon: TrainFront, label: lib.nearest_metro, value: metroLabel ?? "Nearby", href: "#location" }] : []),
    ...(lib.total_seats ? [{ icon: Armchair, label: "Seats", value: String(lib.total_seats) }] : []),
  ];

  const sections = [
    { id: "fees", label: "Fees" },
    ...(amenities.length ? [{ id: "facilities", label: "Facilities" }] : []),
    { id: "location", label: "Location" },
    { id: "reviews", label: "Reviews" },
    { id: "about", label: "About" },
    { id: "faq", label: "FAQ" },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-white pb-24 lg:pb-0">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />

      {/* 1. Identity: where am I, what is this, can I trust it */}
      <div className="container mx-auto px-4 pt-5 md:px-10 md:pt-6">
        <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground md:text-sm">
          <Link href="/" className="hover:underline">Home</Link>
          <span aria-hidden>/</span>
          <Link href={`/${canonicalCity}`} className="hover:underline">{cityName}</Link>
          {lib.locality ? (
            <>
              <span aria-hidden>/</span>
              <Link href={`/${canonicalCity}/locality/${localitySlug}`} className="hover:underline">
                {lib.locality}
              </Link>
            </>
          ) : null}
          <span aria-hidden>/</span>
          <span className="truncate font-medium text-black">{lib.display_name}</span>
        </nav>

        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-black md:text-3xl">{lib.display_name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
              {ratingLabel ? (
                <a href="#reviews" className="inline-flex items-center gap-1 font-semibold text-black hover:underline">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden /> {ratingLabel}
                </a>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-4 w-4" aria-hidden />
                {[lib.locality, cityName].filter(Boolean).join(", ")}
              </span>
              {lib.verification_status === "verified" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-700">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Verified
                </span>
              ) : null}
            </div>
          </div>
          <LibraryDetailActions libraryId={lib.id} libraryName={lib.display_name} locality={lib.locality} city={lib.city} />
        </div>
      </div>

      {/* 2. Photos */}
      <div className="container mx-auto mt-5 px-4 md:px-10">
        <LibraryPhotoGallery images={images} libraryName={lib.display_name} />
      </div>

      {/* Section menu: jump straight to what you came for */}
      <nav aria-label="On this page" className="section-nav-sticky sticky z-30 mt-6 border-y border-border/70 bg-white/95 backdrop-blur">
        <div className="container mx-auto flex gap-1 overflow-x-auto px-4 md:px-10 [scrollbar-width:none]">
          {sections.map((section) => (
            <a key={section.id} href={`#${section.id}`} className="shrink-0 border-b-2 border-transparent px-3 py-3 text-sm font-semibold text-muted-foreground hover:border-black hover:text-black">
              {section.label}
            </a>
          ))}
        </div>
      </nav>

      <div className="container mx-auto grid grid-cols-1 gap-x-12 gap-y-10 px-4 pb-8 pt-6 md:px-10 md:pt-8 lg:grid-cols-3">
        {/* 3. Decide: key facts, then fees */}
        <div className="order-1 space-y-10 lg:col-span-2">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {facts.map((fact) => {
              const Icon = fact.icon;
              const body = (
                <>
                  <Icon className="h-5 w-5 text-primary" aria-hidden />
                  <dt className="mt-2 line-clamp-1 text-xs text-muted-foreground" title={fact.label}>{fact.label}</dt>
                  <dd className="mt-0.5 line-clamp-2 text-sm font-semibold leading-snug text-black">{fact.value}</dd>
                </>
              );
              return fact.href ? (
                <a key={fact.label} href={fact.href} className="rounded-2xl border border-border p-3.5 transition-colors hover:border-black">
                  {body}
                </a>
              ) : (
                <div key={fact.label} className="rounded-2xl border border-border p-3.5">
                  {body}
                </div>
              );
            })}
          </dl>

          <section id="fees" aria-labelledby="fees-heading" className="scroll-mt-36">
            {lib.booking ? (
              // Bookable on FocusX: pick a plan length and book it directly.
              <div aria-labelledby="fees-heading" className="rounded-2xl border border-primary/30 p-5 [&_#plans]:mb-0">
                <span id="fees-heading" className="sr-only">Fees &amp; plans</span>
                <FocusxPlans focusxUrl={process.env.FOCUSX_URL || "https://www.focusx.in"} focusxLibraryId={lib.booking.focusxLibraryId} slug={lib.slug} plans={lib.booking.plans} />
              </div>
            ) : (
              <>
                <div className="mb-4 flex items-end justify-between gap-3">
                  <h2 id="fees-heading" className="text-xl font-bold text-black">Fees &amp; plans</h2>
                  {priceRangeLabel && feePlans.length > 1 ? <p className="text-sm text-muted-foreground">{priceRangeLabel}</p> : null}
                </div>
                <PlansSection plans={feePlans} offers={lib.offers ?? null} phoneNumber={lib.phone_number} renderedOn={todayIST()} />
              </>
            )}
          </section>
        </div>

        {/* 4. Act: contact card (sidebar on desktop, right after fees on phones) */}
        <aside className="order-2 lg:col-start-3 lg:row-span-2 lg:row-start-1">
          <div id="enquire" className="scroll-mt-36 rounded-2xl border border-border p-5 shadow-sm lg:sticky lg:top-36">
            <p className="text-sm text-muted-foreground">{startingPrice ? "Fees from" : "Fees"}</p>
            <p className="text-2xl font-bold tracking-tight text-black">{startingPrice ?? "On request"}</p>
            {timingLabel ? (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" aria-hidden /> {timingLabel}
              </p>
            ) : null}
            <div className="mt-4">
              <ContactActions libraryId={lib.id} libraryName={lib.display_name} phoneNumber={lib.phone_number} mapLink={lib.map_link} sourcePage={sourcePage} />
            </div>
            <div className="mt-5">
              <EnquiryForm libraryBranchId={lib.id} sourcePage={sourcePage} />
            </div>
            <p className="mt-4 text-center text-xs text-muted-foreground">Free for students. You pay the library directly.</p>
            {OWNER_WHATSAPP_NUMBER ? (
              <a
                href={`https://wa.me/${OWNER_WHATSAPP_NUMBER}?text=${encodeURIComponent(`UPDATE ${lib.slug}`)}`}
                target="_blank"
                rel="nofollow noopener"
                className="mt-3 block text-center text-xs text-muted-foreground underline"
              >
                Own this library? Update fees and timings on WhatsApp
              </a>
            ) : null}
          </div>
        </aside>

        {/* 5. Confirm: facilities, location, what others say, then details */}
        <div className="order-3 space-y-12 lg:col-span-2">
          {amenities.length ? (
            <div id="facilities" className="scroll-mt-36">
              <AmenitiesGrid amenities={amenities} />
            </div>
          ) : null}

          <section id="location" aria-labelledby="location-heading" className="scroll-mt-36">
            <h2 id="location-heading" className="mb-4 text-xl font-bold text-black">Location</h2>
            <div className="overflow-hidden rounded-2xl border border-border">
              {lib.latitude && lib.longitude ? (
                <MapEmbed lat={lib.latitude} lng={lib.longitude} name={lib.display_name} />
              ) : (
                <div className="flex h-40 w-full items-center justify-center bg-muted">
                  <div className="text-center">
                    <Navigation className="mx-auto mb-2 h-7 w-7 text-muted-foreground/40" aria-hidden />
                    <p className="text-sm text-muted-foreground">Map not available</p>
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  {address ? <p className="text-sm font-medium text-black">{address}</p> : null}
                  <p className="text-sm text-muted-foreground">{[lib.locality, cityName, lib.pin_code].filter(Boolean).join(", ")}</p>
                  {lib.nearest_metro ? (
                    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <TrainFront className="h-4 w-4" aria-hidden />
                      {lib.nearest_metro}
                      {lib.nearest_metro_distance_km ? ` · ${lib.nearest_metro_distance_km} km` : ""}
                      {walkingMins && walkingMins <= 25 ? ` · about ${walkingMins} min walk` : ""}
                    </p>
                  ) : null}
                </div>
                {lib.map_link ? (
                  <a href={lib.map_link} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-black px-4 text-sm font-semibold text-white hover:bg-black/85">
                    Get directions <ExternalLink className="h-4 w-4" aria-hidden />
                  </a>
                ) : null}
              </div>
            </div>
          </section>

          <div id="reviews" className="scroll-mt-36">
            <LibraryReviews
              libraryBranchId={lib.id}
              reviews={reviews}
              aggregateRating={lib.aggregate_rating || 0}
              reviewCount={lib.review_count || 0}
            />
          </div>

          <section id="about" aria-labelledby="about-heading" className="scroll-mt-36">
            <h2 id="about-heading" className="mb-3 text-xl font-bold text-black">About {lib.display_name}</h2>
            {/* Answer-first summary: the sentence answer engines quote (speakable). */}
            <p id="library-summary" className="text-[15px] leading-7 text-black">{answerSummary}</p>
            {lastUpdated ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Details last updated{" "}
                <time dateTime={lastUpdated}>
                  {new Date(lastUpdated).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
                </time>
              </p>
            ) : null}
            {/* The generated description only repeats the summary, so show the owner's own text only. */}
            {lib.description ? <p className="mt-3 whitespace-pre-wrap leading-7 text-muted-foreground">{lib.description}</p> : null}
          </section>

          <section id="faq" aria-labelledby="library-faq-heading" className="scroll-mt-36">
            <h2 id="library-faq-heading" className="mb-4 text-xl font-bold text-black">
              Questions about {lib.display_name}
            </h2>
            <div className="divide-y divide-border rounded-2xl border border-border">
              {faqs.map((faq) => (
                <details key={faq.question} className="group p-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-black">
                    {faq.question}
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <p className="mt-2 text-sm leading-7 text-muted-foreground">{faq.answer}</p>
                </details>
              ))}
            </div>
          </section>

          {nearbyLibraries.length > 0 ? (
            <section aria-labelledby="nearby-heading">
              <div className="mb-4 flex items-end justify-between gap-4">
                <h2 id="nearby-heading" className="text-xl font-bold text-black">
                  More libraries in {lib.locality}
                </h2>
                <Link href={`/${canonicalCity}/locality/${localitySlug}`} className="text-sm font-semibold text-primary hover:underline">
                  See all
                </Link>
              </div>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {nearbyLibraries.map((other) => (
                  <li key={other.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
                    <div className="min-w-0">
                      <Link href={`/${canonicalCity}/library/${other.slug}`} className="block truncate font-semibold text-black hover:text-primary">
                        {other.display_name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {other.nearest_metro ? `Near ${other.nearest_metro}` : other.locality}
                        {other.aggregate_rating && other.review_count ? ` · ${other.aggregate_rating.toFixed(1)} ★` : ""}
                      </p>
                    </div>
                    <Link
                      href={`/compare?ids=${lib.id},${other.id}`}
                      rel="nofollow"
                      className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-semibold text-black hover:border-primary hover:text-primary"
                    >
                      Compare
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      <MobileContactBar libraryId={lib.id} phoneNumber={lib.phone_number} sourcePage={sourcePage} priceLabel={startingPrice} bookable={Boolean(lib.booking)} />
    </div>
  );
}
