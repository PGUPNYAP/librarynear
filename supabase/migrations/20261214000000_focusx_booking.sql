-- FocusX booking: a listing can be linked to its library on FocusX (focusx.in).
-- FocusX then owns its fee plans: they are copied here, and each has a Book now link.
-- Additive: nothing changes for listings that are not linked.

ALTER TABLE public.library_branches
  ADD COLUMN IF NOT EXISTS focusx_library_id TEXT,
  ADD COLUMN IF NOT EXISTS focusx_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS focusx_plans_hash TEXT,
  -- Day passes and odd lengths. Kept out of library_fee_plans so a one-day price
  -- never becomes the "from" price or counts in the monthly fee averages.
  ADD COLUMN IF NOT EXISTS focusx_other_plans JSONB;

CREATE UNIQUE INDEX IF NOT EXISTS idx_library_branches_focusx_library_id
  ON public.library_branches (focusx_library_id)
  WHERE focusx_library_id IS NOT NULL AND is_active;

ALTER TABLE public.library_fee_plans
  ADD COLUMN IF NOT EXISTS focusx_plan_id TEXT;

-- Every staff and owner screen saves plans through this function. For a linked listing
-- it now leaves the plans alone (no error, so the other fields still save).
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
    hours_per_day, description, offer_name, sort_order, is_active
  )
  SELECT
    p_library_branch_id, plan.plan_name, plan.plan_type, plan.plan_category, plan.duration_key,
    plan.duration_label, plan.price, plan.base_price, plan.discount_percentage,
    plan.discounted_price, COALESCE(plan.currency, 'INR'), plan.seat_type, plan.hours_per_day,
    plan.description, plan.offer_name, COALESCE(plan.sort_order, 0), COALESCE(plan.is_active, true)
  FROM jsonb_to_recordset(p_plans) AS plan(
    plan_name TEXT, plan_type TEXT, plan_category TEXT, duration_key TEXT, duration_label TEXT,
    price INTEGER, base_price INTEGER, discount_percentage INTEGER, discounted_price INTEGER,
    currency TEXT, seat_type TEXT, hours_per_day INTEGER, description TEXT, offer_name TEXT,
    sort_order INTEGER, is_active BOOLEAN
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.replace_library_fee_plans(UUID, JSONB) FROM authenticated, anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_library_fee_plans(UUID, JSONB) TO service_role;

-- Copy a linked library's plans from FocusX. Returns true when something changed.
-- p_plans NULL = not bookable on FocusX now: keep the prices, drop the Book now links.
CREATE OR REPLACE FUNCTION public.sync_focusx_plans(
  p_library_branch_id UUID,
  p_focusx_library_id TEXT,
  p_plans JSONB,
  p_other_plans JSONB,
  p_read_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.library_branches;
  v_hash TEXT := md5(COALESCE(p_plans::text, 'none') || COALESCE(p_other_plans::text, ''));
BEGIN
  SELECT * INTO v_row FROM public.library_branches WHERE id = p_library_branch_id FOR UPDATE;
  IF NOT FOUND OR v_row.focusx_library_id IS DISTINCT FROM p_focusx_library_id THEN
    RETURN false;
  END IF;
  -- Nothing new, or an older reading that finished late.
  IF v_row.focusx_plans_hash = v_hash OR v_row.focusx_synced_at > p_read_at THEN
    RETURN false;
  END IF;

  IF p_plans IS NULL THEN
    UPDATE public.library_fee_plans SET focusx_plan_id = NULL WHERE library_branch_id = p_library_branch_id;
  ELSE
    DELETE FROM public.library_fee_plans WHERE library_branch_id = p_library_branch_id;
    INSERT INTO public.library_fee_plans (
      library_branch_id, focusx_plan_id, plan_name, plan_type, plan_category, duration_key,
      duration_label, price, base_price, discount_percentage, discounted_price, currency,
      seat_type, hours_per_day, sort_order, is_active
    )
    SELECT
      p_library_branch_id, plan.focusx_plan_id, plan.plan_name, 'standard', 'regular',
      plan.duration_key, plan.duration_label, plan.price, plan.base_price,
      plan.discount_percentage, plan.price, 'INR', plan.seat_type, plan.hours_per_day,
      plan.sort_order, true
    FROM jsonb_to_recordset(p_plans) AS plan(
      focusx_plan_id TEXT, plan_name TEXT, duration_key TEXT, duration_label TEXT,
      price INTEGER, base_price INTEGER, discount_percentage INTEGER, seat_type TEXT,
      hours_per_day INTEGER, sort_order INTEGER
    );
  END IF;

  UPDATE public.library_branches
  SET focusx_other_plans = p_other_plans, focusx_plans_hash = v_hash, focusx_synced_at = p_read_at
  WHERE id = p_library_branch_id;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_focusx_plans(UUID, TEXT, JSONB, JSONB, TIMESTAMPTZ) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_focusx_plans(UUID, TEXT, JSONB, JSONB, TIMESTAMPTZ) TO service_role;
