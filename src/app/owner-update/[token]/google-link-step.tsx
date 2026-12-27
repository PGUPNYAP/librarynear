"use client";

import { useState } from "react";

/**
 * Shown after an owner saves their details: asks them to add their LibraryNear
 * page to their own Google Maps listing (only the owner can do that).
 */
export function GoogleLinkStep({ pageUrl }: { pageUrl: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(pageUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="mt-8 rounded-2xl border border-gray-200 bg-gray-50 p-5">
      <h2 className="text-base font-bold text-gray-900">One more step: get more students from Google Maps</h2>
      <p className="mt-1 text-sm text-gray-600">
        Add your LibraryNear page to your Google listing, so students who find you on Maps can see your fees and photos.
        <br />
        अपने Google Maps पेज पर यह लिंक जोड़ें, ताकि Maps पर ढूंढने वाले छात्र आपकी फीस और फ़ोटो देख सकें।
      </p>

      <div className="mt-4 flex items-center gap-2">
        <input
          readOnly
          value={pageUrl}
          aria-label="Your LibraryNear page link"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800"
          onFocus={(event) => event.currentTarget.select()}
        />
        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-gray-700">
        <li>Open Google Maps, search your library and tap <b>You manage this Business Profile</b> (or open business.google.com).</li>
        <li>Tap <b>Edit profile</b> → <b>Contact</b>.</li>
        <li>Paste the link in <b>Website</b> (or in <b>Booking / Appointment link</b> if you already have a website) and save.</li>
      </ol>
      <p className="mt-2 text-xs text-gray-500">
        Google Maps → अपनी लाइब्रेरी → Edit profile → Contact → Website में लिंक पेस्ट करें। Google इसे कुछ दिनों में दिखाता है।
      </p>
      <a
        href="https://business.google.com/"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 inline-block text-sm font-semibold text-blue-700 underline"
      >
        Open Google Business Profile
      </a>
    </section>
  );
}
