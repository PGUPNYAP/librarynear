# Owner updates on WhatsApp (fees, timings, seats)

LibraryNear messages library owners on WhatsApp with a private link. The owner
opens it, fills in fees, timings and seats (about a minute), and the listing
updates right away. Everything is built; what's left is the Meta account setup,
which only you can do.

## How it works

1. `scripts/whatsapp-outreach.ts` picks listings that have a **mobile** number
   but no fees and no timings, and sends them an approved WhatsApp template
   with a button that opens `https://www.librarynear.com/owner-update/<token>`.
2. The owner fills the form (Hindi + English): timings, seats, and **every
   fee plan** in the same plan editor the owner and staff forms use (1 to 12
   months, fixed or any seat, hours a day for shift plans, discount, offer
   name, a note). It opens with the listing's current plans filled in, and
   checks plans with the same rules as the other forms. On Save, everything
   goes live at once and the owner's plan list replaces the old one (the link
   went to the listing's own number). Removing every plan asks to confirm.
   FocusX libraries are skipped: their plans come from FocusX.
3. Replies come back through `/api/whatsapp/webhook`:
   - "STOP" / "band karo" → number is never messaged again.
   - "Not my library" / "wrong number" → same, and the listing is flagged.
   - Any other text (e.g. "1200 per month, 7 to 10") → saved in
     `library_owner_updates` for the team, and the owner gets their link back.
4. Every listing page shows "Own this library? Update fees and timings on
   WhatsApp" once `NEXT_PUBLIC_WHATSAPP_BUSINESS_NUMBER` is set. That opens
   WhatsApp with `UPDATE <listing>` typed in; the webhook answers with a link.
   Owners who message you first can be answered freely, with no template
   and no opt-in question, so this path is the safest one.

Nothing sends until the WhatsApp settings below are set.

## After an owner saves: the Google Maps link

The thank-you screen asks the owner to add their LibraryNear page to their own
Google Maps listing (Edit profile → Contact → Website or Booking link), with a
Copy button and Hindi steps. The same text is sent on WhatsApp right after
saving; WhatsApp only delivers it inside a 24-hour window opened by the
owner's own message, so a failure there is ignored. The link carries
`utm_campaign=gbp`, so visits from Google Maps show up separately.

## What you need to do (about an hour, plus Meta's review time)

### 1. Create the database tables (2 minutes)
Open Supabase → SQL Editor, paste the whole file
`supabase/migrations/20261225000000_owner_whatsapp_updates.sql`, and press Run.
It only adds three new empty tables; nothing existing changes.

(The `DATABASE_URL` password in `.env.local` is out of date, so it couldn't be
applied from here. If you update it, use the pooler address
`aws-1-ap-southeast-1.pooler.supabase.com:5432` with user
`postgres.<project-ref>`; the direct `db.<ref>.supabase.co` host does not
resolve from an IPv4-only network.)

### 2. Meta Business and the WhatsApp number
1. Go to business.facebook.com, create or open the LibraryNear business, and
   start **Business verification** (GST certificate or Udyam + website). Until it
   is verified you can only message 250 numbers a day.
2. Go to developers.facebook.com → My Apps → Create app → type **Business** →
   add the **WhatsApp** product.
3. WhatsApp → API Setup → **Add phone number**. Use a new SIM (or a number
   that is *not* on the WhatsApp app; if it is, delete that WhatsApp account
   first). Set the display name to "LibraryNear". The name is reviewed.
4. Note the **Phone number ID** shown there.
5. Business Settings → Users → **System users** → Add (Admin) → Add assets:
   your app (full control) and the WhatsApp account → **Generate token** with
   `whatsapp_business_messaging` and `whatsapp_business_management`, and
   "never expires". This is `WHATSAPP_ACCESS_TOKEN`. Keep it secret.
6. App settings → Basic → **App secret** → this is `WHATSAPP_APP_SECRET`.

### 3. The message template (submit for approval)
WhatsApp Manager → Message templates → Create:

- **Name:** `library_details_update`
- **Category:** Utility (if Meta moves it to Marketing, that's fine, just
  costlier)
- **Language:** English
- **Body:**
  ```
  Hello! {{1}} is listed on LibraryNear, where students in your area look for study libraries.

  Many students ask us for your fees and timings. Could you confirm them? It takes 1 minute and is free.

  छात्र आपकी फीस और समय पूछ रहे हैं। एक मिनट में अपडेट करें, कोई चार्ज नहीं।
  ```
  Sample for {{1}}: `Shiksha Library, Malviya Nagar`
- **Footer:** `Reply STOP to never get messages from us`
- **Buttons:**
  1. Visit website: text `Update details`, **Dynamic** URL
     `https://www.librarynear.com/owner-update/{{1}}`, sample
     `0123456789abcdef0123456789abcdef01234567`
  2. Quick reply: `Not my library`
  3. Quick reply: `Stop`

Keep the URL button first: the code fills button index 0.

### 4. Webhook
WhatsApp → Configuration → Webhook → Edit:
- Callback URL: `https://www.librarynear.com/api/whatsapp/webhook`
- Verify token: any long random string you choose → `WHATSAPP_VERIFY_TOKEN`
- Then **Subscribe** to the `messages` field.

(Set the Vercel variables in step 5 and redeploy *before* pressing Verify.)

### 5. Settings
Add to Vercel (project lnwebsite → Settings → Environment Variables, Production)
**and** to `.env.local` on the computer that runs the sending script:

| Name | Value |
|---|---|
| `WHATSAPP_ACCESS_TOKEN` | system user token (step 2.5) |
| `WHATSAPP_PHONE_NUMBER_ID` | phone number ID (step 2.4) |
| `WHATSAPP_APP_SECRET` | app secret (step 2.6) |
| `WHATSAPP_VERIFY_TOKEN` | the string you chose (step 4) |
| `NEXT_PUBLIC_WHATSAPP_BUSINESS_NUMBER` | the number, digits only, e.g. `919876543210` |
| `WHATSAPP_TEMPLATE_NAME` | optional, default `library_details_update` |

Redeploy after adding them.

## Sending

```
npx tsx scripts/whatsapp-outreach.ts                                  # dry run: counts and a preview
npx tsx scripts/whatsapp-outreach.ts --test-to +919XXXXXXXXX --apply  # one message to your own phone
npx tsx scripts/whatsapp-outreach.ts --city Jaipur --limit 50 --apply
```

Open the test message, tap **Update details**, fill the form, and check the
listing. Then send for real, slowly:

- **Week 1:** 50 a day. Watch WhatsApp Manager → Phone numbers → **Quality
  rating**. If it turns yellow, pause for two days.
- **After that:** 200–250 a day while green. Each number is messaged once
  per 30 days at most; the script handles that.
- The script stops by itself if Meta starts limiting the number.

## Rules that keep the number safe

- WhatsApp's policy expects people to have agreed to hear from you. These
  numbers are business numbers published on Google Maps, and the message is
  about their own public listing, but some owners will still tap "Block".
  Too many blocks and Meta lowers your sending limit or bans the number.
  That's why the volume starts small, there's a one-tap Stop, and nobody is
  messaged twice in 30 days.
- Use a dedicated number for this, not your FocusX or personal number.
- Never promise anything in the template (offers, paid listings); keep it a
  plain request to confirm their details. That keeps it in Utility.
- Check Meta's current price list for India (WhatsApp → Pricing). Utility
  templates cost a small amount per message delivered; replies within 24 hours
  of an owner's message are free.

## Seeing results

- Supabase table `library_owner_outreach`: one row per message (`status`:
  sent → delivered → read → opened → updated, or failed / wrong_number /
  opted_out).
- `library_owner_updates`: what owners sent (form answers and free-text
  replies). Rows with `kind = 'whatsapp_text'` need a person to read them.
- `library_activity_logs` with `action_type = 'owner_whatsapp_update'`.

## Other ways to get real fees and timings (in order of value)

1. **This WhatsApp flow.** Highest reach; owners answer on the app they
   already use.
2. **Google Maps hours.** `scripts/fetch_new_details.py` already reads
   the opening hours owners set on Google (only where they set them).
3. **FocusX libraries** sync their own fees automatically.
4. **Sales quick-fill** (`/sales/quick-fill`): the team calls landline-only
   listings and fills the same fields.
5. **Missed-call / IVR** (Exotel, Knowlarity): for landlines with no WhatsApp,
   an automated call that asks the owner to press 1 to receive the link by SMS.
   Not built; worth it only after the WhatsApp list is exhausted.
