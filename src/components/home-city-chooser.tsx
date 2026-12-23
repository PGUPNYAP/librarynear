"use client";

import { useRouter } from "next/navigation";
import { ChevronRight, MapPin } from "lucide-react";
import { CityIcon } from "@/components/city-icon";
import { CityPicker, rememberCity, type PickerCity } from "@/components/city-picker";

const SHOWN = 6;

function countLabel(count: number) {
  return `${count.toLocaleString("en-IN")} ${count === 1 ? "library" : "libraries"}`;
}

/**
 * "Choose your city" on the home page: the biggest cities as one-tap chips with
 * their library counts, then "More cities" for the searchable list.
 * Picking a city remembers it, so the search bar opens on it next time.
 */
export function HomeCityChooser({ cities }: { cities: PickerCity[] }) {
  const router = useRouter();
  const shown = cities.slice(0, SHOWN);
  const more = cities.length - shown.length;

  const go = (slug: string) => {
    rememberCity(slug);
    router.push(`/${slug}`);
  };

  return (
    <nav aria-labelledby="choose-city-heading" className="mt-5">
      <p id="choose-city-heading" className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold text-black">
        <MapPin className="h-4 w-4 text-primary" aria-hidden />
        Choose your city
      </p>
      {/* Scrolls sideways on phones; wraps on wider screens so the city dropdown isn't clipped. */}
      <ul className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        {shown.map((city) => (
          <li key={city.slug} className="shrink-0">
            <a
              href={`/${city.slug}`}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                go(city.slug);
              }}
              className="group flex items-center gap-2.5 rounded-2xl border border-border bg-white py-2 pl-2 pr-4 transition-colors hover:border-primary hover:bg-primary/[0.03]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <CityIcon slug={city.slug} className="h-5 w-5" />
              </span>
              <span className="leading-tight">
                <span className="block text-sm font-semibold text-black group-hover:text-primary">{city.name}</span>
                {city.libraryCount > 0 ? <span className="block text-[11px] text-muted-foreground">{countLabel(city.libraryCount)}</span> : null}
              </span>
            </a>
          </li>
        ))}
        {more > 0 ? (
          <li className="shrink-0">
            <CityPicker
              citySlug=""
              cityLabel={`More cities: ${more} more`}
              onSelect={(city) => router.push(`/${city.slug}`)}
              triggerClassName="flex h-full min-h-[54px] items-center gap-1 rounded-2xl border border-dashed border-border bg-white px-4 text-sm font-semibold text-black transition-colors hover:border-primary hover:text-primary"
              trigger={
                <>
                  +{more} more <ChevronRight className="h-4 w-4" aria-hidden />
                </>
              }
            />
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
