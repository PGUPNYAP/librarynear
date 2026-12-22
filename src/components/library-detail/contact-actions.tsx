"use client";

import { MessageCircle, Navigation, Phone } from "lucide-react";
import { track } from "@/lib/analytics";
import { formatIndianPhone, toTelHref, toWhatsAppHref } from "@/lib/phone";

type ContactProps = {
  libraryId: string;
  libraryName: string;
  phoneNumber: string | null;
  mapLink: string | null;
  sourcePage: string;
};

function useTracker(libraryId: string, sourcePage: string) {
  return (event: string) => track(event, { library_id: libraryId, source_page: sourcePage });
}

/** Call / WhatsApp / Directions buttons for the contact card. */
export function ContactActions({ libraryId, libraryName, phoneNumber, mapLink, sourcePage }: ContactProps) {
  const fire = useTracker(libraryId, sourcePage);
  const telHref = toTelHref(phoneNumber);
  const waHref = toWhatsAppHref(phoneNumber);
  const waText = encodeURIComponent(`Hi, I found ${libraryName} on LibraryNear. Is a seat available, and what are the current fees?`);

  if (!telHref && !waHref && !mapLink) return null;

  return (
    <div className="space-y-2">
      {telHref ? (
        <a
          href={telHref}
          onClick={() => fire("library_call_clicked")}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-white hover:bg-primary/90"
        >
          <Phone className="h-4 w-4" aria-hidden /> Call {formatIndianPhone(phoneNumber)}
        </a>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {waHref ? (
          <a
            href={`${waHref}?text=${waText}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => fire("library_whatsapp_clicked")}
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-border text-sm font-semibold text-black hover:border-black"
          >
            <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
          </a>
        ) : null}
        {mapLink ? (
          <a
            href={mapLink}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => fire("library_directions_clicked")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border border-border text-sm font-semibold text-black hover:border-black ${waHref ? "" : "col-span-2"}`}
          >
            <Navigation className="h-4 w-4" aria-hidden /> Directions
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** Bottom bar on phones: the price and the two actions that matter, always in reach. */
export function MobileContactBar({ libraryId, phoneNumber, sourcePage, priceLabel, bookable = false }: { libraryId: string; phoneNumber: string | null; sourcePage: string; priceLabel: string | null; bookable?: boolean }) {
  const fire = useTracker(libraryId, sourcePage);
  const telHref = toTelHref(phoneNumber);

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          {priceLabel ? (
            <>
              <p className="text-[11px] text-muted-foreground">Fees from</p>
              <p className="truncate text-base font-bold text-black">{priceLabel}</p>
            </>
          ) : (
            <p className="text-sm font-semibold text-black">Fees on request</p>
          )}
        </div>
        {telHref ? (
          <a
            href={telHref}
            onClick={() => fire("library_call_clicked")}
            aria-label="Call the library"
            className="flex h-11 items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold text-black"
          >
            <Phone className="h-4 w-4" aria-hidden /> Call
          </a>
        ) : null}
        {bookable ? (
          <a href="#fees" onClick={() => fire("library_book_bar_clicked")} className="flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white">
            Book now
          </a>
        ) : (
          <a href="#enquire" onClick={() => fire("library_enquire_bar_clicked")} className="flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white">
            Enquire
          </a>
        )}
      </div>
    </div>
  );
}
