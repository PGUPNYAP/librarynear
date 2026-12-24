"""
Fill in Google Maps details (phone, address, rating, review count, opening
hours) for listings added by scripts/ingest-new-cities.ts.

Differences from scripts/fetch_details.py:
  - only touches rows from the new-city scrape that have not been enriched yet;
  - never writes the library's website into map_link (fetch_details did);
  - also reads the opening hours Google shows, when the owner has set them.

Usage (from the website folder):
  python scripts/fetch_new_details.py                 # all pending new-city rows
  python scripts/fetch_new_details.py --limit 20      # a few, to check
"""
from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from playwright.sync_api import Page, sync_playwright  # noqa: E402

import fetch_details as base  # noqa: E402  (loads .env.local and the Supabase client)

SOURCE = "scrape_2026_12"
DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def to_24h(text: str) -> str | None:
    """'7 am' / '10:30 pm' / '12 noon' -> 'HH:MM'."""
    text = text.strip().lower().replace(".", "").replace("noon", "pm").replace("midnight", "am")
    match = re.match(r"^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$", text)
    if not match:
        return None
    hour, minute, half = int(match.group(1)), int(match.group(2) or 0), match.group(3)
    if half == "pm" and hour != 12:
        hour += 12
    if half == "am" and hour == 12:
        hour = 0
    if hour > 23 or minute > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def parse_hours(label: str) -> tuple[str, str] | None:
    """Read one weekday's hours from Google's label ('Monday, 7 am to 10 pm; Tuesday, ...')."""
    label = label.replace("\u202f", " ").replace("\u2013", " to ").replace("–", " to ")
    for day in DAY_NAMES:
        match = re.search(rf"{day}[,:]?\s*([^;.]+)", label)
        if not match:
            continue
        value = match.group(1).strip().lower()
        if "24 hours" in value:
            return ("00:00", "00:00")  # how the site stores 24-hour libraries
        if "closed" in value:
            continue
        span = re.match(r"(.+?)\s+to\s+(.+?)(?:,|$)", value)
        if not span:
            continue
        start, end = span.group(1), span.group(2)
        # "7 to 10 pm": the opening time takes the closing half when it has none.
        if not re.search(r"am|pm|noon|midnight", start):
            tail = re.search(r"(am|pm)", end)
            start = f"{start} {tail.group(1)}" if tail else start
        opening, closing = to_24h(start), to_24h(end)
        if opening and closing:
            return (opening, closing)
    return None


RANGE = re.compile(r"(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)\s*(?:to|\u2013|-)\s*(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)", re.I)


def hours_from_label(label: str) -> tuple[str, str] | None:
    """Google's hours line, e.g. 'Friday, 6 AM to 10 PM, Hours might differ' or 'Open 24 hours'."""
    label = label.replace("\u202f", " ").replace("\u2009", " ")
    if re.search(r"open 24 hours", label, re.I):
        return ("00:00", "00:00")  # how the site stores 24-hour libraries
    match = RANGE.search(label)
    if not match:
        return None
    opening, closing = to_24h(match.group(1)), to_24h(match.group(2))
    return (opening, closing) if opening and closing else None


def extract_hours(page: Page) -> tuple[str, str] | None:
    try:
        labels = page.eval_on_selector_all("[aria-label]", "els => els.map(e => e.getAttribute('aria-label') || '')")
    except Exception:
        return None
    # Newer layout: one line for today ("..., Copy open hours"); older: the whole week.
    for label in labels:
        if "open hours" in label.lower() or "hours might differ" in label.lower():
            hours = hours_from_label(label)
            if hours:
                return hours
    for label in labels:
        if "Monday" in label and "Tuesday" in label:
            hours = parse_hours(label)
            if hours:
                return hours
    return None


def fetch_pending(limit: int | None) -> list[dict]:
    rows: list[dict] = []
    offset = 0
    while True:
        result = (
            base.supabase.table("library_branches")
            .select("id,name,display_name,locality,city,map_link,is_enriched")
            .eq("created_source", SOURCE)
            .order("id")
            .range(offset, offset + base.SUPABASE_PAGE_SIZE - 1)
            .execute()
        )
        batch = result.data or []
        rows.extend(row for row in batch if not row.get("is_enriched"))
        if len(batch) < base.SUPABASE_PAGE_SIZE:
            break
        offset += base.SUPABASE_PAGE_SIZE
    return rows[:limit] if limit else rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()

    rows = fetch_pending(args.limit)
    print(f"{len(rows)} new listings need details.", flush=True)
    filled = {"phone_number": 0, "formatted_address": 0, "aggregate_rating": 0, "review_count": 0, "opening_time": 0}

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(locale="en-US")
        page = context.new_page()
        try:
            for index, row in enumerate(rows, start=1):
                name = (row.get("name") or "").strip()
                display_name = (row.get("display_name") or name).strip()
                if page.is_closed():
                    page = context.new_page()
                try:
                    _, details = base.scrape_google_maps_images_and_details(
                        page, name, display_name, (row.get("locality") or "").strip(), (row.get("city") or "").strip(), (row.get("map_link") or "").strip()
                    )
                except Exception as exc:
                    print(f"[{index}/{len(rows)}] {display_name}: failed ({exc})", flush=True)
                    continue
                details = dict(details or {})
                # fetch_details puts the library's website here; the Google Maps link must stay.
                details.pop("map_link", None)
                hours = extract_hours(page)
                if hours:
                    details["opening_time"], details["closing_time"] = hours
                details["is_enriched"] = True
                for key in filled:
                    if details.get(key) not in (None, ""):
                        filled[key] += 1
                try:
                    base.supabase.table("library_branches").update(details).eq("id", row["id"]).execute()
                except Exception as exc:
                    print(f"  update failed: {exc}", flush=True)
                if index % 25 == 0 or index == len(rows):
                    print(f"[{index}/{len(rows)}] filled so far: {filled}", flush=True)
                time.sleep(1.5)
        finally:
            context.close()
            browser.close()
    print(f"Done. Filled: {filled}", flush=True)


if __name__ == "__main__":
    main()
