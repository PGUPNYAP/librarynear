import { distinctiveWord, type FocusxLibrary } from "@/lib/focusx-plans";
import { hoursError } from "@/lib/library-form";
import { normalizeIndianMobile, normalizeIndianPhone } from "@/lib/phone";

/**
 * The listing fields FocusX owns once a library is linked. Pure code, no database.
 * City is left out on purpose: it is part of the listing's web address.
 */
export type ListingFields = Partial<{
  display_name: string;
  full_address: string;
  locality: string;
  district: string;
  state: string;
  pin_code: string;
  phone_number: string;
  whatsapp_number: string;
  opening_time: string;
  closing_time: string;
  total_seats: number;
  amenities_text: string;
  description: string;
  map_link: string;
  latitude: number;
  longitude: number;
  nearest_metro: string | null;
  nearest_metro_line: string | null;
  nearest_metro_distance_km: number | null;
}>;

/** Trimmed text, or undefined when FocusX has nothing real there ("Unknown" is its old placeholder). */
function text(value: string | null | undefined, max: number): string | undefined {
  const tidy = value?.trim();
  return tidy && !/^(unknown|n\/?a|-+)$/i.test(tidy) ? tidy.slice(0, max) : undefined;
}

/** "New Delhi" is listed under "Delhi" here. */
export function listingCity(city: string | null | undefined): string | undefined {
  const tidy = text(city, 80)?.replace(/\s+/g, " ");
  if (!tidy) return undefined;
  if (/^(new )?delhi$/i.test(tidy)) return "Delhi";
  return tidy.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/** What FocusX has filled in. A field it left empty is absent, so it never wipes what the listing has. */
export function mapFocusxDetails(library: FocusxLibrary): { fields: ListingFields; photos: string[] | null; mapUrl: string | null } {
  const opening = library.openingTime?.trim().slice(0, 5) ?? "";
  const closing = library.closingTime?.trim().slice(0, 5) ?? "";
  const allDay = opening === "00:00" && (closing === "00:00" || closing === "23:59");
  // The same time twice (06:00 to 06:00) could mean 12 or 24 hours, so it is not copied.
  const hoursKnown = Boolean(opening && closing) && hoursError({ mode: allDay ? "24h" : "set", opening, closing }, true) === null;
  // Librarians often write the PIN only in the address.
  const pin = library.pinCode?.replace(/\s/g, "") || library.address?.match(/\b[1-9]\d{5}\b(?!.*\b[1-9]\d{5}\b)/)?.[0];
  const seats = library.totalSeats;
  const photos = [...new Set((library.photos ?? []).filter((url) => /^https:\/\/ik\.imagekit\.io\/\S+$/.test(url)))].slice(0, 10);

  const fields: Record<string, string | number | undefined> = {
    display_name: text(library.name, 200)?.replace(/\s+/g, " "),
    full_address: text(library.address, 500),
    locality: text(library.locality, 120),
    district: text(library.district, 120),
    state: text(library.state, 120),
    pin_code: pin && /^[1-9]\d{5}$/.test(pin) ? pin : undefined,
    phone_number: normalizeIndianPhone(library.phone) ?? undefined,
    whatsapp_number: normalizeIndianMobile(library.whatsapp) ?? undefined,
    opening_time: hoursKnown ? opening : undefined,
    closing_time: hoursKnown ? (allDay ? "00:00" : closing) : undefined,
    total_seats: seats && seats > 0 && seats <= 5000 ? seats : undefined,
    amenities_text: library.facilities?.map((item) => item.trim()).filter(Boolean).join(", ") || undefined,
    description: text(library.description, 3000),
  };
  return {
    fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as ListingFields,
    photos: photos.length ? photos : null,
    mapUrl: text(library.googleMapsUrl, 4000) ?? null,
  };
}

function comparable(value: unknown) {
  if (value === undefined || value === "") return null;
  if (typeof value === "number") return Number(value.toFixed(6));
  if (typeof value === "string" && /^\d{2}:\d{2}:00$/.test(value)) return value.slice(0, 5);
  return value;
}

/** Names of the fields that would really change on a saved listing. */
export function changedDetails(saved: Record<string, unknown>, savedPhotos: string[], fields: ListingFields, photos: string[] | null): string[] {
  const changed = Object.entries(fields).filter(([key, value]) => comparable(saved[key]) !== comparable(value)).map(([key]) => key);
  if (photos && photos.join("\n") !== savedPhotos.join("\n")) changed.push("photos");
  return changed;
}

/** What a library still needs on FocusX before it can have its own page here. Said to staff as is. */
export function missingForListing(fields: ListingFields, city: string | undefined): string[] {
  return [
    !fields.display_name && "name",
    !fields.full_address && "address",
    !fields.locality && "locality",
    !city && "city",
    !fields.pin_code && "PIN code",
    (fields.latitude === undefined || fields.longitude === undefined) && "Google Maps link",
  ].filter((item): item is string => Boolean(item));
}

export type NearbyListing = { display_name: string; phone_number: string | null; whatsapp_number: string | null; latitude: number | null; longitude: number | null };

/**
 * Could this existing listing be the same library? Decides only whether a new page may be
 * made without asking, so it leans towards yes: staff then choose.
 */
export function mayBeSameLibrary(fields: ListingFields, listing: NearbyListing): boolean {
  const phones = [fields.phone_number, fields.whatsapp_number].filter(Boolean);
  if ([listing.phone_number, listing.whatsapp_number].some((phone) => phone && phones.includes(normalizeIndianPhone(phone) ?? phone))) return true;
  const word = distinctiveWord(fields.display_name ?? "");
  if (word) return listing.display_name.toLowerCase().includes(word);
  // "The Study Room" has no word of its own, so anything within about 300 m could be it.
  if (listing.latitude === null || listing.longitude === null || fields.latitude === undefined || fields.longitude === undefined) return true;
  return Math.abs(listing.latitude - fields.latitude) < 0.003 && Math.abs(listing.longitude - fields.longitude) < 0.003;
}

/** "Kripa Library", "Mandawali" -> "kripa-library-mandawali" */
export function listingSlug(name: string, area: string): string {
  return `${name} ${area}`.trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9\s-]/g, "").replace(/[\s-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150);
}
