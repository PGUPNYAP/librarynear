-- FocusX owns the whole listing, not only the plans: name, address, location, hours,
-- phone, seats, amenities, description and photos. The web address, ratings, reviews,
-- enquiries and saves stay with the LibraryNear listing.
-- Additive: nothing changes for listings that are not linked.

ALTER TABLE public.library_branches
  ADD COLUMN IF NOT EXISTS focusx_details_at TIMESTAMPTZ,
  -- The FocusX map link the saved coordinates were read from, so it is only read again when it changes.
  ADD COLUMN IF NOT EXISTS focusx_map_url TEXT,
  -- What LibraryNear had before FocusX first replaced it. Kept so a wrong link can be undone.
  ADD COLUMN IF NOT EXISTS focusx_previous JSONB;

-- p_fields holds only the fields FocusX has filled in; a missing key keeps the saved value.
-- p_photos NULL = FocusX has no photos: keep the saved ones.
-- Returns true when it was saved.
CREATE OR REPLACE FUNCTION public.sync_focusx_details(
  p_library_branch_id UUID,
  p_focusx_library_id TEXT,
  p_fields JSONB,
  p_photos TEXT[],
  p_map_url TEXT,
  p_read_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.library_branches;
  v_previous JSONB;
BEGIN
  SELECT * INTO v_row FROM public.library_branches WHERE id = p_library_branch_id FOR UPDATE;
  IF NOT FOUND OR v_row.focusx_library_id IS DISTINCT FROM p_focusx_library_id THEN
    RETURN false;
  END IF;
  -- An older reading that finished late.
  IF v_row.focusx_details_at > p_read_at THEN
    RETURN false;
  END IF;

  v_previous := v_row.focusx_previous;
  IF v_previous IS NULL THEN
    v_previous := jsonb_build_object(
      'saved_at', p_read_at,
      'fields', to_jsonb(v_row) - ARRAY['focusx_previous', 'focusx_other_plans', 'geography'],
      'photos', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('url', li.imagekit_url, 'alt_text', li.alt_text, 'is_cover', li.is_cover, 'sort_order', li.sort_order) ORDER BY li.sort_order)
        FROM public.library_images li WHERE li.library_branch_id = p_library_branch_id
      ), '[]'::jsonb)
    );
  END IF;

  v_row := jsonb_populate_record(v_row, p_fields);
  UPDATE public.library_branches SET
    name = v_row.display_name,
    display_name = v_row.display_name,
    locality = v_row.locality,
    district = v_row.district,
    state = v_row.state,
    pin_code = v_row.pin_code,
    full_address = v_row.full_address,
    map_link = v_row.map_link,
    latitude = v_row.latitude,
    longitude = v_row.longitude,
    nearest_metro = v_row.nearest_metro,
    nearest_metro_line = v_row.nearest_metro_line,
    nearest_metro_distance_km = v_row.nearest_metro_distance_km,
    phone_number = v_row.phone_number,
    whatsapp_number = v_row.whatsapp_number,
    opening_time = v_row.opening_time,
    closing_time = v_row.closing_time,
    total_seats = v_row.total_seats,
    amenities_text = v_row.amenities_text,
    description = v_row.description,
    focusx_previous = v_previous,
    focusx_map_url = COALESCE(p_map_url, focusx_map_url),
    focusx_details_at = p_read_at
  WHERE id = p_library_branch_id;

  IF p_photos IS NOT NULL AND cardinality(p_photos) > 0 THEN
    DELETE FROM public.library_images WHERE library_branch_id = p_library_branch_id;
    INSERT INTO public.library_images (library_branch_id, imagekit_url, is_cover, sort_order)
    SELECT p_library_branch_id, photo.url, photo.position = 1, photo.position - 1
    FROM unnest(p_photos) WITH ORDINALITY AS photo(url, position);
  END IF;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_focusx_details(UUID, TEXT, JSONB, TEXT[], TEXT, TIMESTAMPTZ) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_focusx_details(UUID, TEXT, JSONB, TEXT[], TEXT, TIMESTAMPTZ) TO service_role;
