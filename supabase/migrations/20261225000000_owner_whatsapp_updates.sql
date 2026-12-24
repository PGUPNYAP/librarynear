-- Owners confirm fees, hours and seats through a private link sent on WhatsApp.
-- Only the server (service role) reads or writes these tables.

CREATE TABLE IF NOT EXISTS public.library_owner_outreach (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    library_branch_id UUID NOT NULL REFERENCES public.library_branches(id) ON DELETE CASCADE,
    phone_e164 TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    -- queued | sent | delivered | read | failed | opened | updated | wrong_number | opted_out
    status TEXT NOT NULL DEFAULT 'queued',
    origin TEXT NOT NULL DEFAULT 'outbound', -- outbound (we messaged) | inbound (owner messaged us)
    wa_message_id TEXT,
    error TEXT,
    sent_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,
    opened_at TIMESTAMPTZ,
    owner_updated_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_owner_outreach_library ON public.library_owner_outreach (library_branch_id);
CREATE INDEX IF NOT EXISTS idx_owner_outreach_phone ON public.library_owner_outreach (phone_e164);
CREATE INDEX IF NOT EXISTS idx_owner_outreach_message ON public.library_owner_outreach (wa_message_id);

-- Everything an owner sent, kept as history (form answers and free-text replies).
CREATE TABLE IF NOT EXISTS public.library_owner_updates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    library_branch_id UUID REFERENCES public.library_branches(id) ON DELETE SET NULL,
    outreach_id UUID REFERENCES public.library_owner_outreach(id) ON DELETE SET NULL,
    phone_e164 TEXT,
    kind TEXT NOT NULL, -- form | whatsapp_text | not_my_library
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    applied BOOLEAN NOT NULL DEFAULT false, -- true when written to the public listing
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_owner_updates_library ON public.library_owner_updates (library_branch_id);

-- Numbers that asked not to be messaged again. Checked before every send.
CREATE TABLE IF NOT EXISTS public.whatsapp_opt_outs (
    phone_e164 TEXT PRIMARY KEY,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.library_owner_outreach ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_owner_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_opt_outs ENABLE ROW LEVEL SECURITY;
