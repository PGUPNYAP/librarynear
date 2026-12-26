-- Plans like FocusX: any number of days, a plan's own name, time slots, offer
-- plans with sale dates, and offers that change prices by themselves.
-- Only adds columns and replaces two functions; existing data keeps working.

-- 1. Plans ------------------------------------------------------------------
ALTER TABLE public.library_fee_plans
  ADD COLUMN IF NOT EXISTS plan_key TEXT,
  ADD COLUMN IF NOT EXISTS title TEXT,
  ADD COLUMN IF NOT EXISTS validity_days INTEGER,
  -- The hours a plan includes: [{"name":"Morning","start":360,"end":720}],
  -- minutes after midnight. Empty: any time of the day.
  ADD COLUMN IF NOT EXISTS slots JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS sale_starts_on DATE,
  ADD COLUMN IF NOT EXISTS sale_ends_on DATE;

-- Days from the month keys every earlier plan has: 1 month = 30, yearly = 365.
CREATE OR REPLACE FUNCTION public.library_plan_days_from_key(p_key TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_key = '12_month' THEN 365
    WHEN p_key ~ '^[0-9]+_month$' THEN split_part(p_key, '_', 1)::INTEGER * 30
    ELSE 30
  END
$$;

UPDATE public.library_fee_plans
SET validity_days = public.library_plan_days_from_key(duration_key)
WHERE validity_days IS NULL;

-- Rows written without days (the FocusX copy, older code) get them from their month key.
CREATE OR REPLACE FUNCTION public.library_fee_plans_fill_days()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.validity_days IS NULL THEN
    NEW.validity_days := public.library_plan_days_from_key(NEW.duration_key);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_library_fee_plans_fill_days ON public.library_fee_plans;
CREATE TRIGGER trg_library_fee_plans_fill_days
  BEFORE INSERT OR UPDATE ON public.library_fee_plans
  FOR EACH ROW EXECUTE FUNCTION public.library_fee_plans_fill_days();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_fee_plans_validity_days_range') THEN
    ALTER TABLE public.library_fee_plans
      ADD CONSTRAINT library_fee_plans_validity_days_range CHECK (validity_days BETWEEN 1 AND 3650);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_fee_plans_title_length') THEN
    ALTER TABLE public.library_fee_plans
      ADD CONSTRAINT library_fee_plans_title_length CHECK (title IS NULL OR char_length(title) <= 120);
  END IF;
END $$;

-- 2. Offers, stored on the library ---------------------------------------------
ALTER TABLE public.library_branches
  ADD COLUMN IF NOT EXISTS offers JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.owner_library_submissions
  ADD COLUMN IF NOT EXISTS offers JSONB;

-- 3. Saving plans keeps the new columns ----------------------------------------
CREATE OR REPLACE FUNCTION public.replace_library_fee_plans(
  p_library_branch_id UUID,
  p_plans JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Waits for a link or a FocusX update in progress on the same listing.
  PERFORM 1 FROM public.library_branches WHERE id = p_library_branch_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.library_branches
    WHERE id = p_library_branch_id AND focusx_library_id IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  DELETE FROM public.library_fee_plans
  WHERE library_branch_id = p_library_branch_id;

  IF p_plans IS NULL OR jsonb_typeof(p_plans) <> 'array' OR jsonb_array_length(p_plans) = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.library_fee_plans (
    library_branch_id, plan_name, plan_type, plan_category, duration_key, duration_label,
    price, base_price, discount_percentage, discounted_price, currency, seat_type,
    hours_per_day, description, offer_name, sort_order, is_active,
    plan_key, title, validity_days, slots, sale_starts_on, sale_ends_on
  )
  SELECT
    p_library_branch_id, plan.plan_name, plan.plan_type, plan.plan_category, plan.duration_key,
    plan.duration_label, plan.price, plan.base_price, plan.discount_percentage,
    plan.discounted_price, COALESCE(plan.currency, 'INR'), plan.seat_type, plan.hours_per_day,
    plan.description, plan.offer_name, COALESCE(plan.sort_order, 0), COALESCE(plan.is_active, true),
    plan.plan_key, plan.title, plan.validity_days, COALESCE(plan.slots, '[]'::jsonb),
    plan.sale_starts_on, plan.sale_ends_on
  FROM jsonb_to_recordset(p_plans) AS plan(
    plan_name TEXT, plan_type TEXT, plan_category TEXT, duration_key TEXT, duration_label TEXT,
    price INTEGER, base_price INTEGER, discount_percentage INTEGER, discounted_price INTEGER,
    currency TEXT, seat_type TEXT, hours_per_day INTEGER, description TEXT, offer_name TEXT,
    sort_order INTEGER, is_active BOOLEAN,
    plan_key TEXT, title TEXT, validity_days INTEGER, slots JSONB, sale_starts_on DATE, sale_ends_on DATE
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.replace_library_fee_plans(UUID, JSONB) FROM authenticated, anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_library_fee_plans(UUID, JSONB) TO service_role;

-- Same as before, plus offers.
CREATE OR REPLACE FUNCTION public.update_library_with_plans(
  p_library_id UUID,
  p_fields JSONB,
  p_plans JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.library_branches;
BEGIN
  SELECT * INTO v_row FROM public.library_branches WHERE id = p_library_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'library % not found', p_library_id USING ERRCODE = 'P0002';
  END IF;

  v_row := jsonb_populate_record(v_row, p_fields);

  UPDATE public.library_branches SET
    display_name = v_row.display_name,
    locality = v_row.locality,
    city = v_row.city,
    district = v_row.district,
    state = v_row.state,
    pin_code = v_row.pin_code,
    full_address = v_row.full_address,
    nearest_metro = v_row.nearest_metro,
    nearest_metro_line = v_row.nearest_metro_line,
    nearest_metro_distance_km = v_row.nearest_metro_distance_km,
    latitude = v_row.latitude,
    longitude = v_row.longitude,
    opening_time = v_row.opening_time,
    closing_time = v_row.closing_time,
    phone_number = v_row.phone_number,
    whatsapp_number = v_row.whatsapp_number,
    description = v_row.description,
    amenities_text = v_row.amenities_text,
    map_link = v_row.map_link,
    total_seats = v_row.total_seats,
    offers = COALESCE(v_row.offers, '[]'::jsonb),
    last_sales_reviewed_at = v_row.last_sales_reviewed_at,
    last_sales_reviewer_id = v_row.last_sales_reviewer_id,
    last_owner_updated_at = v_row.last_owner_updated_at,
    updated_at = NOW()
  WHERE id = p_library_id;

  IF p_plans IS NOT NULL THEN
    PERFORM public.replace_library_fee_plans(p_library_id, p_plans);
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.update_library_with_plans(UUID, JSONB, JSONB) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_library_with_plans(UUID, JSONB, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';
