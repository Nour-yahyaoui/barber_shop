# Handoff · 2026-12-03

## What changed

- Added a Next.js/NestJS pre-release alongside the unchanged legacy app.
- Customer/barber demo flows, SVG loyalty trail, QR camera/manual validation,
  reviews, referral scenario, subscription locks, French/Arabic, dark/mobile UI.
- Added domain/API/browser tests, production schema draft, staged Actix transport,
  Docker/Render examples, security/release documentation.

## Assumptions

French primary, loyalty per shop, TND, first paid referral only, base haircut gift,
no stamps for free redemptions. Chosen neighborhood-studio visual style is awaiting
user review. Demo auth/entitlements are intentionally switchable and ephemeral.

## What is not done

Real Google OAuth, Neon runtime adapter/transaction commands, actual cross-account
referral attribution, payments, production notifications, live Actix integration,
production cursor navigation, real device camera and a human accessibility audit.
Rust was not installed, so its code was NOT compiled or tested. Schema draft was
NOT executed or tested against Neon. Old app is not migrated or deleted.

## What to check

- Review the visual direction on a phone, especially Arabic and the reward map.
- Follow README walkthrough, including paid lock and QR reuse rejection.
- Use docs/VERIFICATION.md for checks and docs/RELEASE-GATES.md before a real pilot.

## Next

User visual/product review, then configure real Google/Neon securely and implement
transactional persistence with RLS tests before accepting real customers.
