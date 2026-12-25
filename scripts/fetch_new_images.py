"""
fetch_new_images.py
-------------------
Fill in photos for active listings that have none.

Reuses the Google Maps photo finder in fetch_images.py, then:
  * shrinks each photo to at most 1280 px wide and about 90 KB (WebP),
  * uploads to the ImageKit account in IMAGEKIT_NEW_PRIVATE_KEY
    (falls back to IMAGEKIT_PRIVATE_KEY),
  * only ADDS rows to library_images; it never deletes photos.
The database trigger sets library_branches.cover_image_url from the first photo.

Older listings go first (they already get traffic), then the newly added cities.

Usage:
    PYTHONIOENCODING=utf-8 python scripts/fetch_new_images.py --limit 5
    PYTHONIOENCODING=utf-8 python scripts/fetch_new_images.py            # everything
Options:
    --per-library N   photos to keep per listing (default 2)
    --city NAME       only this city
"""

from __future__ import annotations

import argparse
import hashlib
import io
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ.setdefault("FETCH_IMAGES_HEADLESS", "true")

from PIL import Image, ImageOps  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

import fetch_images as base  # noqa: E402  (loads .env.local and the Supabase client)

NEW_KEY = os.environ.get("IMAGEKIT_NEW_PRIVATE_KEY", "").strip()
if NEW_KEY:
    base.IK_PRIVATE_KEY = NEW_KEY

MAX_WIDTH = 1280
TARGET_BYTES = 90_000
MIN_SOURCE_WIDTH = 400


def shrink(data: bytes) -> bytes | None:
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception as exc:
        print(f"    [Skip] not an image: {exc}", flush=True)
        return None
    if img.width < MIN_SOURCE_WIDTH:
        print(f"    [Skip] too small ({img.width}px)", flush=True)
        return None
    if img.width > MAX_WIDTH:
        img = img.resize((MAX_WIDTH, round(img.height * MAX_WIDTH / img.width)), Image.LANCZOS)
    out = b""
    for quality in (78, 70, 62, 54, 46):
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=quality, method=5)
        out = buf.getvalue()
        if len(out) <= TARGET_BYTES:
            break
    return out


def add_images(library_id: str, display_name: str, urls: list[str]) -> None:
    records = [
        {
            "library_branch_id": library_id,
            "imagekit_url": url,
            "alt_text": f"{display_name} photo {i + 1}",
            "is_cover": i == 0,
            "sort_order": i,
        }
        for i, url in enumerate(urls)
    ]
    base.supabase.table("library_images").insert(records).execute()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--per-library", type=int, default=2)
    parser.add_argument("--city", default=None)
    args = parser.parse_args()

    libraries = base.fetch_all_rows(
        "library_branches",
        "id,name,display_name,locality,city,map_link,is_active,created_source,created_at",
    )
    have = {r["library_branch_id"] for r in base.fetch_all_rows("library_images", "library_branch_id")}
    todo = [
        lib for lib in libraries
        if lib.get("is_active") and lib["id"] not in have
        and (not args.city or (lib.get("city") or "").lower() == args.city.lower())
    ]
    todo.sort(key=lib_order)
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(todo)} active listings need photos.", flush=True)

    saved_libs = saved_photos = total_bytes = failed_uploads = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=base.HEADLESS)
        context = browser.new_context(locale="en-US")
        page = context.new_page()
        try:
            for n, lib in enumerate(todo, start=1):
                name = (lib.get("name") or lib.get("display_name") or "").strip()
                display = (lib.get("display_name") or name or "Library").strip()
                print(f"[{n}/{len(todo)}] {display}, {lib.get('city')}", flush=True)
                try:
                    found = base.scrape_google_maps_images(
                        page, name, display, (lib.get("locality") or "").strip(),
                        (lib.get("city") or "").strip(), (lib.get("map_link") or "").strip(),
                    )
                except Exception as exc:
                    print(f"  [Error] {exc}", flush=True)
                    found = []

                uploaded: list[str] = []
                seen: set[str] = set()
                for i, src in enumerate(found, start=1):
                    raw = base.download_image(src)
                    small = shrink(raw) if raw else None
                    if not small:
                        continue
                    digest = hashlib.sha256(small).hexdigest()
                    if digest in seen:
                        continue
                    seen.add(digest)
                    url = base.upload_to_imagekit(small, f"photo_{i}.webp", f"/libraries/{lib['id']}")
                    if url:
                        uploaded.append(url)
                        total_bytes += len(small)
                        failed_uploads = 0
                    else:
                        failed_uploads += 1
                        if failed_uploads >= 6:
                            raise SystemExit("Six uploads in a row failed (ImageKit limit?). Stopping.")
                    if len(uploaded) >= args.per_library:
                        break

                if uploaded:
                    add_images(lib["id"], display, uploaded)
                    saved_libs += 1
                    saved_photos += len(uploaded)
                    print(f"  -> saved {len(uploaded)} photos", flush=True)
                else:
                    print("  -> no photos", flush=True)
                if n % 50 == 0:
                    print(f"== progress: {saved_libs} listings, {saved_photos} photos, "
                          f"{total_bytes / 1e6:.1f} MB uploaded", flush=True)
                time.sleep(base.LIBRARY_DELAY_SECONDS)
        except KeyboardInterrupt:
            print("Stopped by user.", flush=True)
        finally:
            context.close()
            browser.close()
    print(f"Done: {saved_libs} listings got {saved_photos} photos, {total_bytes / 1e6:.1f} MB.", flush=True)


def lib_order(lib: dict) -> tuple:
    is_new = lib.get("created_source") == "scrape_2026_12"
    return (is_new, lib.get("created_at") or "")


if __name__ == "__main__":
    main()
