/**
 * Add freshly scraped cities to library_branches without touching anything
 * already there.
 *
 * The old scripts/ingest.ts upserted every CSV in enriched_final by slug, so a
 * rerun overwrote existing listings and defaulted unknown cities to Delhi. This
 * script only ever INSERTS, and skips a scraped place when the same Google
 * place, or the same name within 75 m, is already listed. Nothing is deleted.
 *
 * Light cleaning only: tidy spacing and stray punctuation in names, take the
 * PIN code from the address, and use the area name unless it is just "PIN …".
 *
 * Usage:
 *   npx tsx scripts/ingest-new-cities.ts jaipur patna            # dry run, writes reports/
 *   npx tsx scripts/ingest-new-cities.ts jaipur patna --apply    # insert
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const APPLY = process.argv.includes("--apply");
const CITIES = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const SCRAPER_DIR = process.env.SCRAPER_DIR ?? path.resolve(process.cwd(), "../Compound/Desktop/Library Near/Library Scraper");

/** City name, state and a box around the city; places outside the box take their district as the city. */
const CITY_INFO: Record<string, { name: string; state: string; bbox: [number, number, number, number] }> = {
  jaipur: { name: "Jaipur", state: "Rajasthan", bbox: [26.72, 75.62, 27.06, 75.98] },
  patna: { name: "Patna", state: "Bihar", bbox: [25.48, 84.98, 25.7, 85.32] },
  indore: { name: "Indore", state: "Madhya Pradesh", bbox: [22.6, 75.72, 22.84, 76.0] },
  kota: { name: "Kota", state: "Rajasthan", bbox: [25.06, 75.74, 25.27, 75.96] },
  lucknow: { name: "Lucknow", state: "Uttar Pradesh", bbox: [26.7, 80.8, 27.0, 81.12] },
};

const DUPLICATE_DISTANCE_KM = 0.075;

type CsvRow = Record<string, string>;
type Existing = { slug: string; name: string; map_link: string | null; latitude: number | null; longitude: number | null };

export function googlePlaceId(mapLink: string | null | undefined): string | null {
  const match = /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(mapLink ?? "");
  return match ? match[1].toLowerCase() : null;
}

export function cleanName(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/[\s,.|\-–]+$/g, "")
    .replace(/^[\s,.|\-–]+/g, "")
    .trim();
}

/** Area names from the free map data, minus junk such as "mmmmm" or "PIN 324005". */
export function cleanArea(raw: string | undefined): string {
  const area = (raw ?? "").trim();
  if (!area || /^PIN\s/i.test(area) || area.length < 3) return "";
  if (/^(.)\1+$/i.test(area.replace(/\s/g, ""))) return "";
  if (/^[a-z\s]+$/i.test(area) && !/[aeiouy]/i.test(area)) return "";
  return area;
}

export function normalizeForMatch(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function slugBase(...parts: string[]): string {
  return parts
    .join(" ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function titleCase(value: string) {
  return value.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function loadExisting(): Promise<Existing[]> {
  const rows: Existing[] = [];
  for (let page = 0; page < 100; page++) {
    const { data, error } = await supabase
      .from("library_branches")
      .select("slug, name, map_link, latitude, longitude")
      .order("id")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(`Could not load existing listings: ${error.message}`);
    rows.push(...((data ?? []) as Existing[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function main() {
  if (CITIES.length === 0 || CITIES.some((city) => !CITY_INFO[city])) {
    console.error(`Name one or more of: ${Object.keys(CITY_INFO).join(", ")}`);
    process.exit(1);
  }

  const existing = await loadExisting();
  const slugs = new Set(existing.map((row) => row.slug));
  const placeIds = new Set(existing.map((row) => googlePlaceId(row.map_link)).filter((id): id is string => !!id));
  // Bucket existing points by ~1 km cell so the 75 m name check stays fast.
  const cell = (lat: number, lng: number) => `${Math.round(lat * 100)}:${Math.round(lng * 100)}`;
  const byCell = new Map<string, Existing[]>();
  for (const row of existing) {
    if (row.latitude == null || row.longitude == null) continue;
    const key = cell(row.latitude, row.longitude);
    byCell.set(key, [...(byCell.get(key) ?? []), row]);
  }
  const nearbySameName = (name: string, lat: number, lng: number) => {
    const target = normalizeForMatch(name);
    for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLng = -1; dLng <= 1; dLng++) {
        const key = `${Math.round(lat * 100) + dLat}:${Math.round(lng * 100) + dLng}`;
        for (const row of byCell.get(key) ?? []) {
          if (normalizeForMatch(row.name) === target && distanceKm(lat, lng, row.latitude!, row.longitude!) <= DUPLICATE_DISTANCE_KM) return row.slug;
        }
      }
    }
    return null;
  };

  const report: Array<Record<string, string>> = [];
  const toInsert: Array<Record<string, unknown>> = [];

  for (const cityKey of CITIES) {
    const info = CITY_INFO[cityKey];
    const file = path.join(SCRAPER_DIR, "enriched_final", `${cityKey}_libraries_enriched.csv`);
    const parsed = Papa.parse<CsvRow>(fs.readFileSync(file, "utf8"), { header: true, skipEmptyLines: true });
    let added = 0;
    let skipped = 0;

    for (const row of parsed.data) {
      const name = cleanName(row["Name"] ?? "");
      const lat = Number(row["Latitude"]);
      const lng = Number(row["Longitude"]);
      const mapLink = row["Map Link"] || null;
      const placeId = googlePlaceId(mapLink);
      const note = (reason: string, extra = "") => report.push({ city: cityKey, name, reason, extra, map_link: mapLink ?? "" });

      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        note("skipped: no name or location");
        skipped++;
        continue;
      }
      if (placeId && placeIds.has(placeId)) {
        note("skipped: already listed (same Google place)");
        skipped++;
        continue;
      }
      const twin = nearbySameName(name, lat, lng);
      if (twin) {
        note("skipped: already listed (same name within 75 m)", twin);
        skipped++;
        continue;
      }

      const [south, west, north, east] = info.bbox;
      const inCity = lat >= south && lat <= north && lng >= west && lng <= east;
      const district = (row["Locality District"] ?? "").trim();
      // Just outside the box (suburbs, nearby towns) take their district as the city.
      // Far away means the map position is wrong; keep the city the search was for.
      const nearBox = lat >= south - 0.5 && lat <= north + 0.5 && lng >= west - 0.5 && lng <= east + 0.5;
      const city = inCity || !district || !nearBox ? info.name : titleCase(district.replace(/\s+district$/i, ""));
      const rawArea = cleanArea(row["Display Locality"]);
      // "Indore City", "Kota", "Jaipur Municipal Corporation" say nothing about where in the city.
      const area = new RegExp(`^${info.name}(\\s+(city|tehsil|municipal corporation|nagar nigam))?$`, "i").test(rawArea) ? "" : rawArea;
      const address = (row["Formatted Address"] ?? "").trim();
      const pin = /\b(\d{6})\b(?!.*\b\d{6}\b)/.exec(address)?.[1] ?? row["Pin Code"] ?? "";
      const displayName = area && !name.toLowerCase().includes(area.toLowerCase()) ? `${name}, ${area}` : name;

      // Add the area (or city) to the address unless the name already has it.
      const place = area || city;
      const base = (name.toLowerCase().includes(place.toLowerCase()) ? slugBase(name) : slugBase(name, place)) || `library-${cityKey}`;
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
      slugs.add(slug);
      if (placeId) placeIds.add(placeId);
      const key = cell(lat, lng);
      byCell.set(key, [...(byCell.get(key) ?? []), { slug, name, map_link: mapLink, latitude: lat, longitude: lng }]);

      const metroKm = Number(row["Nearest Metro Distance Km"]);
      const hasMetro = Boolean(row["Nearest Metro"]) && Number.isFinite(metroKm) && metroKm <= 5;
      toInsert.push({
        slug,
        name,
        display_name: displayName,
        pin_code: pin || "000000",
        city,
        state: info.state,
        locality: area || null,
        district: district || null,
        formatted_address: address || null,
        latitude: lat,
        longitude: lng,
        map_link: mapLink,
        nearest_metro: hasMetro ? row["Nearest Metro"] : null,
        nearest_metro_line: hasMetro ? row["Nearest Metro Line"] || null : null,
        nearest_metro_distance_km: hasMetro ? metroKm : null,
        created_source: "scrape_2026_12",
        is_active: true,
      });
      note(inCity ? "added" : city === info.name ? "added (map position outside the city)" : `added (outside ${info.name}: city set to ${city})`, slug);
      added++;
    }
    console.log(`${info.name}: ${added} to add, ${skipped} already listed or unusable (of ${parsed.data.length} scraped)`);
  }

  const reportPath = path.resolve("reports", `ingest-${CITIES.join("-")}-${APPLY ? "applied" : "dry-run"}.csv`);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, Papa.unparse(report));
  console.log(`Report: ${reportPath}`);

  if (!APPLY) {
    console.log(`Dry run: ${toInsert.length} listings would be added. Run again with --apply to insert them.`);
    return;
  }

  let inserted = 0;
  for (let index = 0; index < toInsert.length; index += 200) {
    const batch = toInsert.slice(index, index + 200);
    const { error } = await supabase.from("library_branches").insert(batch);
    if (error) throw new Error(`Insert failed after ${inserted} rows: ${error.message}`);
    inserted += batch.length;
  }
  console.log(`Inserted ${inserted} new listings.`);
}

if (process.argv[1]?.includes("ingest-new-cities")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
