# barber — pre-release brief

## Goal

Show prospective customers and shop owners a delightful, credible mobile-first
preview of finding a barber, reserving, returning, and earning a free haircut.
User authorized implementation on 2026-12-03 after supplying these requirements.

## Agreed requirements

- Brand: **barber**, a logo; no personal creator name in the app.
- UX first: bottom mobile navigation, light default and dark support, no generic
  blue/purple gradient aesthetic. Arabic second language; bidi-kit for mixed text;
  actix-icons for UI icons.
- Google is the ONLY real login path; customer/barber demo choices beneath it.
- Customer booking, barber acceptance, completion/payment confirmation, reviews.
  Two actions for suggested-slot booking and any rating; accept in one.
- Nine qualifying stamps unlock the next haircut free, repeating. A playful SVG
  map encourages progress. QR validated by the barber, not client-side counters.
- Referral: a friend's first completed paid visit gives the friend their first
  stamp and the inviter one. Booking alone does not count; no duplicate awards.
- Unpaid barber sees their locked menu and privacy-safe other-shop activity, not
  protected data. Browser DOM changes cannot unlock API authorization.
- Next.js frontend, one NestJS backend, Neon Postgres (~500 MB target), RLS,
  pagination, lean schema; separate Actix Web realtime deployment on Render.
- Indexable real barber pages later, without promising Google will show ratings.

## Explicitly selected demo scope

Frontend and server-checked ephemeral domain workflows are implemented now.
Real OAuth, durable production DB commands, billing and realtime deployment are
release gates, NOT silently replaced by fake integrations. Demo fixtures and
simulations are labelled; public demo pages intentionally disallow indexing.

## Assumptions awaiting product confirmation

French first, Arabic second; Tunisian dinar; loyalty per shop; only a friend's first
qualifying visit at that shop counts; free sessions do not earn stamps; gift covers
the base haircut, not paid extras. Cancellation is allowed before completion.
Pricing, cancellation cutoff, refunds/reversal policy, shop schedule management,
fraud review, multi-staff permissions and entitlement terms still need agreement.
