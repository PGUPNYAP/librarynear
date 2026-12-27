"""
fetch_new_images.py
-------------------
Fill in photos for active listings that have none.

Reuses the Google Maps photo finder in fetch_images.py, then:
  * asks Google for its 2048 px size and keeps the original when it is
    500 KB or less; otherwise re-saves as JPEG (quality 90 down) under 500 KB,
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

# ImageKit accounts in the order they are filled. When one is full (six
# uploads in a row fail), the run moves to the next; it stops after the last.
IK_KEYS = [k for k in (os.environ.get(name, "").strip() for name in (
    "IMAGEKIT_NEW_PRIVATE_KEY", "IMAGEKIT_3_PRIVATE_KEY")) if k] or [base.IK_PRIVATE_KEY]
base.IK_PRIVATE_KEY = IK_KEYS[0]

SITE_URL = os.environ.get("SITE_URL", "https://www.librarynear.com").rstrip("/")
REVALIDATE_SECRET = os.environ.get("REVALIDATE_SECRET", "").strip()


def refresh_pages(ids: list[str], lists: bool = False) -> None:
    """Tell the live site to rebuild these library pages (they are cached for 30 days)."""
    if not ids or not REVALIDATE_SECRET:
        return
    for start in range(0, len(ids), 200):
        chunk = ids[start:start + 200]
        for attempt in range(5):
            try:
                r = base.HTTP.post(
                    f"{SITE_URL}/api/cron/revalidate-libraries",
                    json={"ids": chunk, "lists": lists and start + 200 >= len(ids)},
                    headers={"Authorization": f"Bearer {REVALIDATE_SECRET}"},
                    timeout=60,
                )
                if r.ok:
                    print(f"  (site told to rebuild {len(chunk)} pages)", flush=True)
                    break
                print(f"  [Refresh {r.status_code}] {r.text[:200]}", flush=True)
            except Exception as exc:
                print(f"  [Refresh error] {exc}", flush=True)
            time.sleep(10 * (attempt + 1))


# Listings already searched with no photo found; skipped on later runs.
TRIED_FILE = Path(os.environ.get("PHOTO_TRIED_FILE") or Path(__file__).resolve().parent.parent / "scratch" / "photo-tried.txt")


def load_tried() -> set[str]:
    try:
        return set(TRIED_FILE.read_text(encoding="utf-8").split())
    except FileNotFoundError:
        return set()


def mark_tried(library_id: str) -> None:
    TRIED_FILE.parent.mkdir(parents=True, exist_ok=True)
    with TRIED_FILE.open("a", encoding="utf-8") as fh:
        fh.write(library_id + "\n")


MAX_WIDTH = 2048
TARGET_BYTES = 500_000
MIN_SOURCE_WIDTH = 400


def bigger_google_url(url: str) -> tuple[str | None, str | None]:
    candidate = (url or "").strip()
    if "googleusercontent" not in candidate:
        return None, None
    stem = candidate.split("=")[0]
    if not stem.startswith("http"):
        return None, None
    return stem, f"{stem}=w2048-h1536-k-no"


# Ask Google for its larger size everywhere fetch_images builds photo URLs.
base.normalize_google_image_url = bigger_google_url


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
    if len(data) <= TARGET_BYTES and img.width <= MAX_WIDTH:
        return data  # already small enough: keep Google's original untouched
    if img.width > MAX_WIDTH:
        img = img.resize((MAX_WIDTH, round(img.height * MAX_WIDTH / img.width)), Image.LANCZOS)
    out = b""
    for quality in (90, 85, 80, 74, 68, 60):
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality, optimize=True, progressive=True)
        out = buf.getvalue()
        if len(out) <= TARGET_BYTES:
            break
    return out


def already_has_photos(library_id: str) -> bool:
    """Last check before uploading, in case another copy saved photos meanwhile."""
    try:
        rows = (base.supabase.table("library_images").select("id")
                .eq("library_branch_id", library_id).limit(1).execute().data)
        return bool(rows)
    except Exception:
        return False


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
    for attempt in range(5):
        try:
            base.supabase.table("library_images").insert(records).execute()
            return
        except Exception as exc:
            print(f"    [DB retry {attempt + 1}] {exc}", flush=True)
            time.sleep(5 * (attempt + 1))
    raise RuntimeError("could not save photo rows after 5 tries")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--per-library", type=int, default=2)
    parser.add_argument("--city", default=None)
    parser.add_argument("--max-kb", type=int, default=500)
    parser.add_argument("--retry-empty", action="store_true", help="also search listings that found no photo before")
    parser.add_argument("--refresh-since", default=None, help="YYYY-MM-DD: only ask the site to rebuild pages of listings that got photos since then, then exit")
    parser.add_argument("--shard", default=None, help="i/N: take every Nth listing starting at i (0-based), to run N copies at once")
    args = parser.parse_args()
    global TARGET_BYTES
    TARGET_BYTES = args.max_kb * 1000

    if args.refresh_since:
        rows = base.fetch_all_rows("library_images", "library_branch_id,created_at")
        ids = sorted({r["library_branch_id"] for r in rows if (r.get("created_at") or "") >= args.refresh_since})
        print(f"Asking the site to rebuild {len(ids)} library pages.", flush=True)
        refresh_pages(ids, lists=True)
        return

    libraries = base.fetch_all_rows(
        "library_branches",
        "id,name,display_name,locality,city,map_link,is_active,created_source,created_at",
    )
    have = {r["library_branch_id"] for r in base.fetch_all_rows("library_images", "library_branch_id")}
    tried = set() if args.retry_empty else load_tried()
    todo = [
        lib for lib in libraries
        if lib.get("is_active") and lib["id"] not in have and lib["id"] not in tried
        and (not args.city or (lib.get("city") or "").lower() == args.city.lower())
    ]
    todo.sort(key=lib_order)
    if args.shard:
        i, n_shards = (int(x) for x in args.shard.split("/"))
        # Split by listing id, not by position: each copy builds its own list a
        # few seconds apart, so positions shift and two copies could pick the
        # same listing and upload its photos twice.
        todo = [lib for lib in todo
                if int(hashlib.sha1(lib["id"].encode()).hexdigest(), 16) % n_shards == i]
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(todo)} active listings need photos.", flush=True)

    saved_libs = saved_photos = total_bytes = failed_uploads = 0
    pending_refresh: list[str] = []
    refresh_batches = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=base.HEADLESS)
        context = browser.new_context(locale="en-US")
        page = context.new_page()
        try:
            for n, lib in enumerate(todo, start=1):
                name = (lib.get("name") or lib.get("display_name") or "").strip()
                display = (lib.get("display_name") or name or "Library").strip()
                print(f"[{n}/{len(todo)}] {display}, {lib.get('city')}", flush=True)
                if already_has_photos(lib["id"]):
                    print("  -> already has photos, skipped", flush=True)
                    continue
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
                    url = base.upload_to_imagekit(small, f"photo_{i}.jpg", f"/libraries/{lib['id']}")
                    if url:
                        uploaded.append(url)
                        total_bytes += len(small)
                        failed_uploads = 0
                    else:
                        failed_uploads += 1
                        if failed_uploads >= 6:
                            at = IK_KEYS.index(base.IK_PRIVATE_KEY)
                            if at + 1 >= len(IK_KEYS):
                                raise SystemExit("Six uploads in a row failed (ImageKit limit?). Stopping.")
                            base.IK_PRIVATE_KEY = IK_KEYS[at + 1]
                            failed_uploads = 0
                            print(f"  == ImageKit account {at + 1} looks full; moving to account {at + 2}", flush=True)
                    if len(uploaded) >= args.per_library:
                        break

                if uploaded:
                    try:
                        add_images(lib["id"], display, uploaded)
                    except Exception as exc:
                        print(f"  [Error] {exc}", flush=True)
                        continue
                    saved_libs += 1
                    pending_refresh.append(lib["id"])
                    if len(pending_refresh) >= 20:
                        # Every 10th batch (about 200 listings) also refreshes the
                        # city pages and search, so photos show there before the
                        # run ends.
                        refresh_batches += 1
                        refresh_pages(pending_refresh, lists=refresh_batches % 10 == 0)
                        pending_refresh = []
                    saved_photos += len(uploaded)
                    print(f"  -> saved {len(uploaded)} photos", flush=True)
                else:
                    print("  -> no photos", flush=True)
                    if not found:
                        mark_tried(lib["id"])
                if n % 50 == 0:
                    print(f"== progress: {saved_libs} listings, {saved_photos} photos, "
                          f"{total_bytes / 1e6:.1f} MB uploaded", flush=True)
                time.sleep(base.LIBRARY_DELAY_SECONDS)
        except KeyboardInterrupt:
            print("Stopped by user.", flush=True)
        finally:
            context.close()
            browser.close()
            refresh_pages(pending_refresh, lists=True)
    print(f"Done: {saved_libs} listings got {saved_photos} photos, {total_bytes / 1e6:.1f} MB.", flush=True)


def lib_order(lib: dict) -> tuple:
    is_new = lib.get("created_source") == "scrape_2026_12"
    return (is_new, lib.get("created_at") or "")


if __name__ == "__main__":
    main()
