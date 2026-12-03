# barber.

**Un bon barbier. Un créneau qui vous va. Et c’est vous, en mieux.**

A mobile-first, French/Arabic pre-release for a multi-tenant barbershop platform.
Light-first, dark-mode support, a custom scissors mark, neighborhood discovery,
and a winding SVG loyalty journey. The UI uses **actix-icons** and **bidi-kit**.

## Try the pre-release

```sh
npm ci
npm run dev
# Next.js: port 3000 · NestJS API: port 4000
```

Open the website, choose **Se connecter → Continuer en démo**, then **client** or
**barbier**. You can switch roles without losing your isolated demonstration.
No account, payment, external API key, or database is required for this preview.

### A useful five-minute walkthrough

1. **Client:** explore the three fictional shops; filter, search, save a favorite.
2. Reserve L’Atelier with the suggested service and tomorrow’s slot: **Réserver →
   Confirmer**. Prices and availability are checked by Nest, not accepted from UI.
3. On **Rendez-vous**, rate the seeded completed session: **Donner mon avis → star**.
4. Switch to **barbier**. Accept the new booking, then **Terminer & encaisser →
   confirm paid**. The customer receives one stamp, never one per refresh.
5. Try the explicitly labelled **first-referral scenario**. The inviter moves from
   four to five stamps (if no other completed sessions), the simulated friend gets
   one. Repeating validation is rejected.
6. Switch back to customer → **Mes récompenses** to see the loyalty map.
7. To test the reward, finish five qualifying customer bookings, or four plus the
   referral. At nine stamps, generate a QR. Copy its test code, switch to barber,
   **Scanner**, paste, validate within two minutes. Reuse/expired tokens fail.
   Camera scanning is also implemented, with permission/error/manual fallback.
8. **Mon salon → Simuler un compte impayé**. Agenda/loyalty stay visibly locked,
   private bookings disappear, and protected API calls return 402. Community shows
   only clearly labelled fictional examples, never other tenants’ private records.
9. Try mobile bottom navigation, Arabic, dark mode, and public `/salons/<slug>` pages.

## What is working, and what is not

| Area                                | This pre-release                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Frontend                            | Working Next.js / React / TypeScript, local fonts, light/dark, mobile nav                                                |
| Backend                             | Working single NestJS API; isolated in-memory demo worlds                                                                |
| Authentication                      | HttpOnly demo sessions. Google is the only planned real login; its button honestly reports OAuth is not configured       |
| Booking                             | Working selection, price calculation, overlap rejection, accept, complete/payment confirmation, cancel                   |
| Reviews                             | Working completed-session ownership check, 1–5 score, once only                                                          |
| Loyalty                             | Working server-owned stamp count, repeated nine-stamp cycles, hashed/expiring/single-use QR redemption                   |
| Referrals                           | Working exactly-once **simulated** barber-validated first visit; cross-account invitation attribution is NOT implemented |
| Subscription lock                   | Working server-side demo paid/unpaid checks; no real billing or payment verification                                     |
| Privacy                             | Separate random-cookie demo world per browser; no cross-world booking or QR access                                       |
| Persistence                         | **Ephemeral**. Expires within 24 hours and resets on API restart; not Neon-backed                                        |
| Neon / RLS                          | Proposed lean relational schema in `db/001_schema.sql`, deliberately not executed or connected                           |
| Realtime                            | Visible-page API refresh every 20 seconds. Separate Actix Web service staged, not wired, compiled, tested, or deployed   |
| SEO / AEO                           | Server-rendered salon detail/service/FAQ pages and metadata. Demo is `noindex`; no fabricated structured ratings         |
| Real payments, email, notifications | Not implemented; no claims that these were sent                                                                          |

**This is a demonstrator, not a production security certification.** Do not put
real customers, money, or benefits into the in-memory demo. Test-only role and
subscription switching are intentionally available inside isolated demo worlds;
these must never be connected to production identities or subscription state.

## Project map

```text
apps/web/                   Next.js frontend, routes, components, local assets
apps/api/                   NestJS HTTP adapter + pure demo domain rules
services/realtime-data/      staged Actix Web invalidation SSE service + Render config
db/001_schema.sql           proposed Neon schema / fail-closed RLS baseline
tests/domain.test.ts        domain authorization, reward, rating and integrity tests
scripts/*smoke.mjs          API / browser flow checks
docs/                       brief, style, architecture, release gates and handoff
```

The previous plain-Node app is retained unmodified (`server.js`, `views/`, `public/`,
`api/`). It is **not served by the new frontend**. `npm run legacy` runs it separately;
its former documentation is archived in `docs/LEGACY.md`. Legacy demo PINs and
single-JSON storage are not production recommendations for the new platform.

## Checks

```sh
npm run typecheck
npm test
npm run build
# With the app running:
npm run test:api
npm run test:browser
```

Browser tests use Playwright and an npm-provided Chromium executable because the
sandbox cannot access the normal browser CDN. On a machine with Chromium installed,
set `CHROMIUM_PATH`. The initial sandbox also needed `LD_LIBRARY_PATH` pointing to
the NSPR/NSS libraries shipped inside `@sparticuz/chromium/bin/al2023.tar.br`.
See `docs/VERIFICATION.md` for actual results and limits.

## Configuration and deployment

`.env.example` lists names only. Supply values through your deployment’s secure
secret mechanism. The demo intentionally does not read `DATABASE_URL` or Google
credentials yet; setting them alone will not enable production features.

`npm run build && npm start` runs the compiled Nest API and Next frontend together.
A root Dockerfile is supplied for this combined demo; the browser talks only to
same-origin `/api`, proxied internally to Nest. Only expose port 3000 publicly.
`API_INTERNAL_URL` is evaluated by Next at build time; defaults work in the combined
container. Set `COOKIE_SECURE=true` behind HTTPS; the container does so by default.
No cloud deployment was performed. Do not reuse the legacy root `vercel.json` or
`api/index.js` for the new Next application.

Before collecting real data, complete **[the production gates](docs/RELEASE-GATES.md)**.

## Assets

The scissors logo is a project SVG in `apps/web/public/brand/mark.svg`.
The hero and Maison 13 images are AI-generated illustrations; the third image was
retained from the starter. All establishments, people, prices, counts and ratings
are fictional demo fixtures. Local DM Sans, DM Serif Display and Noto Sans Arabic
font licenses are included under `apps/web/public/fonts/licenses/`.
