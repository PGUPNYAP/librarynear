/**
 * Shared helpers for city / locality / metro / amenity URL slugs and labels.
 *
 * URL slugs are always lowercase. Existing public URLs use
 * `name.toLowerCase().replace(/\s+/g, "-")`, so we keep that scheme to avoid
 * breaking indexed URLs.
 */

export const DEFAULT_CITY_SLUG = "delhi";
export const DEFAULT_CITY_NAME = "Delhi";

/** An area page is indexed only once it lists this many libraries; smaller ones are thin. */
export const LOCALITY_MIN_TO_INDEX = 5;
/** A "Top 10 in <area>" page is indexed only when there are ten libraries to rank. */
export const TOP_TEN_MIN_TO_INDEX = 10;

/** True when an area shares the city's name ("Meerut, Meerut"): its page would repeat the city page. */
export function localityRepeatsCity(localitySlug: string, citySlugValue: string): boolean {
  return !!localitySlug && localitySlug === citySlugValue;
}

export function toPlaceSlug(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[^\x00-\x7F]+/g, "")
    .toLowerCase()
    .replace(/\s+/g, "-");
}

/** True when a place name has characters a plain-ASCII slug cannot carry (other than dashes). */
export function hasNonAsciiName(value: string | null | undefined): boolean {
  return !!value && /[^\x00-\x7F]/.test(value.replace(/[\u2010-\u2015\u2212]/g, "-"));
}

export function citySlug(city: string | null | undefined): string {
  return toPlaceSlug(city) || DEFAULT_CITY_SLUG;
}

/** "mukherjee-nagar" -> "Mukherjee Nagar" (display fallback only). */
export function slugToLabel(slug: string): string {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // keep raw slug
  }
  return decoded
    .split("-")
    .filter(Boolean)
    .map((word) => (word.length <= 3 && /^[a-z]+$/.test(word) && KNOWN_ACRONYMS.has(word)
      ? word.toUpperCase()
      : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

const KNOWN_ACRONYMS = new Set(["ac", "ro", "cctv", "dtu", "iit", "ncr"]);

/**
 * Turns a URL slug into an ILIKE pattern that matches the stored name whether
 * the original used spaces or hyphens ("phase-1" matches "Phase 1" and
 * "Phase-1"). Wildcard characters in user input are escaped first.
 */
export function slugToIlikePattern(slug: string): string {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // keep raw slug
  }
  return decoded
    .trim()
    .toLowerCase()
    .replace(/[\\%]/g, "")
    .replace(/_/g, "\\_")
    .replace(/-/g, "_");
}

export function isLowercaseSlug(value: string) {
  return value === value.toLowerCase();
}

/** Join name parts without repeating the locality when it is already in the name. */
export function libraryTitleParts(displayName: string, locality?: string | null, city?: string | null) {
  const name = displayName.trim();
  const lowerName = name.toLowerCase();
  const parts = [name];
  if (locality && !lowerName.includes(locality.trim().toLowerCase())) {
    parts.push(locality.trim());
  }
  if (city && !parts.some((part) => part.toLowerCase().includes(city.trim().toLowerCase()))) {
    parts.push(city.trim());
  }
  return parts;
}
