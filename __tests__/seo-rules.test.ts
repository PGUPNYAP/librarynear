import { describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server", () => ({ supabaseServer: { from: query } }));
vi.mock("@/lib/cities-server", () => ({ getActiveCities: vi.fn(async () => []) }));
vi.mock("@/sanity/lib/client", () => ({ client: {} }));

import { hasNonAsciiName, localityRepeatsCity, toPlaceSlug } from "@/lib/places";
import { nearPageCanonicals, type CoachingPlace } from "@/lib/aspirant-pages";
import { buildPlacesEntries } from "@/lib/sitemap-data";
import { chunkForHour } from "@/lib/warm-pages";

function place(slug: string, ids: string[]): CoachingPlace {
  return { slug, name: slug, lat: 0, lng: 0, nearby: ids.map((id, index) => ({ id, km: index / 100 }) as CoachingPlace["nearby"][number]) };
}

describe("place slugs", () => {
  it("turns dashes and accents into plain letters", () => {
    expect(toPlaceSlug("Sector 55–56")).toBe("sector-55-56");
    expect(toPlaceSlug("Medchal–Malkajgiri")).toBe("medchal-malkajgiri");
    expect(toPlaceSlug("Lakmé Academy")).toBe("lakme-academy");
    expect(toPlaceSlug("Mukherjee Nagar")).toBe("mukherjee-nagar");
  });

  it("flags names a plain slug can't carry, but not dashes", () => {
    expect(hasNonAsciiName("Lakmé Academy")).toBe(true);
    expect(hasNonAsciiName("புது வண்ணாரப்பேட்டை")).toBe(true);
    expect(hasNonAsciiName("Sector 55–56")).toBe(false);
    expect(hasNonAsciiName("Laxmi Nagar")).toBe(false);
  });

  it("spots an area named like its city", () => {
    expect(localityRepeatsCity("meerut", "meerut")).toBe(true);
    expect(localityRepeatsCity("shastri-nagar", "meerut")).toBe(false);
  });
});

describe("near-page groups", () => {
  it("points a page that repeats a busier page's libraries at that page", () => {
    const shared = Array.from({ length: 30 }, (_, i) => `lib-${i}`);
    const map = nearPageCanonicals([
      place("small-institute", shared.slice(0, 24)),
      place("big-institute", shared),
      place("far-away", Array.from({ length: 24 }, (_, i) => `other-${i}`)),
    ]);
    expect(map.get("big-institute")).toBe("big-institute");
    expect(map.get("small-institute")).toBe("big-institute");
    expect(map.get("far-away")).toBe("far-away");
  });

  it("keeps pages that only partly overlap", () => {
    const a = Array.from({ length: 24 }, (_, i) => `lib-${i}`);
    const b = [...a.slice(0, 12), ...Array.from({ length: 12 }, (_, i) => `new-${i}`)];
    const map = nearPageCanonicals([place("a", a), place("b", b)]);
    expect(map.get("b")).toBe("b");
  });
});

describe("area pages in the sitemap", () => {
  it("lists only areas with five or more libraries, never the city's own name or non-plain names", async () => {
    const rows = [
      ...Array(5).fill({ city: "Delhi", locality: "Laxmi Nagar" }),
      ...Array(4).fill({ city: "Delhi", locality: "Tiny Area" }),
      ...Array(12).fill({ city: "Meerut", locality: "Meerut" }),
      ...Array(6).fill({ city: "Delhi", locality: "Lakmé Colony" }),
      ...Array(10).fill({ city: "Delhi", locality: "Mukherjee Nagar" }),
    ].map((row) => ({ ...row, nearest_metro: null, pin_code: null, amenities_text: null, opening_time: null, closing_time: null, updated_at: null }));
    const chain = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), range: vi.fn() };
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.order.mockReturnValue(chain);
    chain.range.mockResolvedValue({ data: rows, error: null });
    query.mockReturnValue(chain);

    const urls = (await buildPlacesEntries()).map((entry) => entry.url.replace("https://www.librarynear.com/", ""));
    expect(urls).toContain("delhi/locality/laxmi-nagar");
    expect(urls).not.toContain("delhi/locality/tiny-area");
    expect(urls.some((url) => url.includes("meerut/locality/meerut"))).toBe(false);
    expect(urls.some((url) => url.includes("lakm"))).toBe(false);
    expect(urls).toContain("delhi/top-10/locality/mukherjee-nagar");
    expect(urls).not.toContain("delhi/top-10/locality/laxmi-nagar");
  });
});

describe("cache warming", () => {
  it("rolls through every slice of the list hour by hour", () => {
    const seen = new Set<number>();
    for (let hour = 0; hour < 11; hour += 1) seen.add(chunkForHour(15_800, hour).chunk);
    expect(seen.size).toBe(11);
    expect(chunkForHour(15_800, 10).end).toBe(15_800);
    expect(chunkForHour(0, 5)).toMatchObject({ start: 0, end: 0 });
  });
});
