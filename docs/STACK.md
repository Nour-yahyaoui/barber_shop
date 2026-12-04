# The stack behind Barber TN

Two Vercel projects over one npm-workspace monorepo: a **Next.js** storefront and a
**NestJS** API, with **Neon Postgres** provisioned for persistence and **Vercel Blob**
for barber-uploaded photos. This page explains what each layer is, why it was chosen,
and what is still missing.

```
browser ──▶ barber-tn.vercel.app (Next.js, apps/web)
                 │  /api/* rewrite (server side)
                 ▼
            barber-api-xi.vercel.app (NestJS on Vercel Functions, apps/api)
                 │                                   │
                 ▼                                   ▼
            Neon Postgres (db/001_schema.sql)   Vercel Blob (photos)
```

## At a glance

| Layer | Technology | Why this one |
| :--- | :--- | :--- |
| Frontend | Next.js 16 (App Router) + React 19 + TypeScript 5.9 | Server rendering for SEO on `/salons/[slug]`, instant static shell for the app page, one deploy target |
| Styling | Hand-written CSS in `apps/web/app/globals.css` | No build step and no utility-class churn; the design is a small, fixed set of tokens and components |
| Fonts | `@fontsource` DM Sans, DM Serif Display, Noto Sans Arabic | Self-hosted, so no third-party request and Arabic renders with the right glyphs |
| Backend | NestJS 11 on Express 5, exported as a Vercel Function | Decorators and modules give structure; the same code runs on a laptop and as a serverless handler |
| Database | Neon serverless Postgres | Branchable Postgres with pooled connections — fits Vercel's short-lived functions |
| Files | Vercel Blob (`@vercel/blob`) | No bucket to administer; uploads stay inside the deployment's own account |
| Hosting | Vercel (two projects, one repo) | GitHub-to-production builds, per-project environment variables, free TLS |

## Repository layout

```
apps/web        Next.js storefront (root directory of the barber-web project)
apps/api        NestJS API (root directory of the barber-api project)
db              Neon schema and migrations
docs            architecture, release gates, this page
scripts         dev runner and Playwright smoke scripts
tests           domain tests (node:test)
```

npm workspaces (`apps/*`) keep a single lockfile, so `npm ci` at the root installs
both apps and CI checks them together.

## Frontend — `apps/web`

- **App Router.** `/` is a client shell (`components/barber-app.tsx`) that holds the
  booking, loyalty and barber flows; `/salons/[slug]` is a server-rendered page so each
  salon has its own title, description and `HairSalon` JSON-LD for search engines.
- **`sitemap.ts` / `robots.ts`** generate `/sitemap.xml` and `/robots.txt` from
  `NEXT_PUBLIC_SITE_URL`, so the canonical host lives in one environment variable.
- **Bilingual by construction.** A `Bidi` component wraps every string; `t(fr, ar)`
  picks the locale and isolates direction, and the page flips to RTL for Arabic.
  Attributes that cannot hold a component (such as `alt` and `aria-label`) go through
  `s(fr, ar)`, which returns the plain string.
- **QR codes** are produced in the browser with `qrcode` and read back with `jsqr`
  (camera scan for the barber), so no server round-trip is needed to validate a stamp.
- **`/api/*` rewrite.** `next.config.ts` proxies every API call to
  `API_INTERNAL_URL`. The browser only ever talks to `barber-tn.vercel.app`, which is
  what keeps cookies `SameSite` and avoids CORS entirely.

## Backend — `apps/api`

- **One controller, explicit routes.** `ApiController` implements a single `@All('*path')`
  handler and dispatches on `req.path`, so adding an endpoint never means touching the
  module wiring. Unknown paths return a 404 JSON error rather than an HTML page.
- **Domain logic stays pure.** `src/domain.ts` contains the booking state machine,
  stamp balance, referral and reward rules as functions over a `World` value. It has no
  HTTP, no database and no clock of its own — that is what `tests/domain.test.ts` exercises.
- **Sessions.** Google accounts get a signed, self-contained cookie (subject, role,
  name, expiry) verified with HMAC-SHA256 from `SESSION_SECRET` (falling back to the
  Google client secret) — no server-side session store, so a cold start or a new
  deployment never logs anyone out. Demo guests keep the random-cookie map.
  Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` on https.
- **One account, two spaces.** Nobody picks "client" or "barber" when signing in. The
  signed cookie carries the *active space* (`POST /api/mode` re-signs it), so the same
  person books sessions as a client and later opens their agenda — including a session
  inside their own salon. `/state` marks each row with `mine` so a barber can cancel
  their own visit without leaving the agenda.
- **Owner-created salons.** `POST /api/shops` (Google-signed accounts only) inserts a
  row in `barber.shops`, links the owner through `barber.memberships`, seeds the three
  services and returns the shop. The salon then shows up in `GET /api/catalog`, has its
  own `/salons/<slug>` page, and its bookings land in the owner's agenda.
- **A team per salon.** The owner adds colleagues by Google address
  (`POST /api/shops/staff`); both rows live in `barber.memberships` (`role = owner |
  staff`) and share the agenda, while each keeps their own client space. Only an owner
  can open a second salon.
- **No prices in the product.** Prices stay in the data model for later work, but the
  UI shows durations and the wording *prix au salon* instead of amounts.
- **Persistence.** Bookings are rows in `barber.bookings` (stable UUIDs for the three
  catalog shops, seeded with their price list). Stamps, referrals and rewards live in a
  per-user `barber.worlds` snapshot. Both are written after every mutation and reloaded
  on the next instance, so an agenda survives redeploys. Demo guests stay in memory.
  The barber's agenda reads every customer's rows for the shop.
- **Guard rails.** Mutations must be JSON, same-origin (`Sec-Fetch-Site`) and carry the
  `X-Barber-Client: web` header; responses are `no-store` + `nosniff`; a per-IP bucket
  allows 240 requests per minute; expired worlds and sessions are swept every minute.
- **Local and serverless from the same source.** `src/main.ts` boots an HTTP server on
  `API_PORT` (4000) unless `VERCEL` is set; `api/index.ts` caches the Nest application
  between invocations and hands it to the platform. `vercel.json` rewrites everything
  to that entrypoint.

## Data — Neon Postgres

`db/001_schema.sql` defines a dedicated `barber` schema:

| Table | Purpose |
| :--- | :--- |
| `shops` | Salon profile, address, geo, opening hours |
| `users` | Customer and barber identities (Google subject for linking) |
| `memberships` | Who belongs to which shop, with a role |
| `services` | Per-shop price list |
| `bookings` | The agenda; integer **millimes** because TND has three decimals |
| `referrals`, `rewards`, `loyalty_events` | Gift-a-friend and the 10th-cut reward, with unique credit sources |
| `reviews` | Ratings tied to a completed booking |

The runtime creates what it needs on first use — `barber.users`, `barber.shops`,
`barber.services`, `barber.bookings` and `barber.worlds` — and seeds the shops and
services from the catalog with fixed UUIDs, so a catalog id always maps to one row.

The schema uses UUID identifiers, composite tenant foreign keys, bounded text columns and
row-level-security policies. The API already opens a `pg` `Pool` from `DATABASE_URL`
(`apps/api/src/main.ts`), so moving state out of memory is a matter of replacing the
`World` store with queries — not of changing the transport.

## Environment variables

| Project | Variable | Purpose |
| :--- | :--- | :--- |
| `barber-web` | `API_INTERNAL_URL` | Where `/api/*` is proxied (see the note below) |
| `barber-web` | `NEXT_PUBLIC_SITE_URL` | Canonical URL for `sitemap.xml`, `robots.txt` and JSON-LD |
| `barber-api` | `DATABASE_URL` | Neon connection string (`sslmode=require`) |
| `barber-api` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client; the secret doubles as the session HMAC key |
| `barber-api` | `SESSION_SECRET` | Optional dedicated signing key |
| `barber-api` | `BLOB_READ_WRITE_TOKEN` | Vercel Blob uploads |
| `barber-api` | `COOKIE_SECURE`, `DEMO_ENABLED`, `ALLOW_DEMO` | Cookie hardening and demo-mode switches |

> **Deployment Protection caveat.** Both projects use the
> `all_except_custom_domains` protection setting, which means the auto-generated
> `barber-api-alpha-pixel-projects.vercel.app` alias answers with a redirect to
> `vercel.com/sso-api` (and therefore a CORS failure in the browser). The project's own
> domain — `https://barber-api-xi.vercel.app` — is exempt, so `API_INTERNAL_URL` must
> point there. Reusing the deployment alias breaks every API call.

## Local development

```
npm ci
npm run dev            # API on :4000, web on :3000, web proxies /api to 127.0.0.1:4000
```

`apps/web/next.config.ts` falls back to `http://127.0.0.1:4000` when `API_INTERNAL_URL`
is unset, so no `.env` file is required to start.

## Quality gates

`.github/workflows/checks.yml` runs on every push and pull request: `npm ci`,
`npm run typecheck` (both apps), `npm test` (`node:test` via `tsx`, 17 domain tests) and
`npm run build`. Optional browser scripts (`npm run test:api`, `test:browser`,
`test:a11y`) drive Playwright against a running stack.

## Known gaps

1. **Loyalty is still a snapshot.** Stamps, referrals and rewards live in
   `barber.worlds` rather than `barber.loyalty_events` / `referrals` / `rewards`, so
   they are durable but not yet queryable per event. Bookings are already normalized.
2. **Row-level security is not applied.** `db/001_schema.sql` ships RLS policies; the
   runtime tables are created without them, so tenant isolation rests on the API
   filtering by the signed-in subject.
3. **The barber side is an allowlist.** `BARBER_EMAILS` decides who gets the barber
   agenda; there is no salon-onboarding flow yet.
4. **Observer mode remains.** The demo role picker is kept for reviewing both sides of
   the product without an account.

## Abonnements, paiements et administration

- **Plans** (`apps/api/src/payments.ts`) : 1 mois / 30 j / 29 000 millimes, 3 mois / 90 j / 79 000, 12 mois / 365 j / 249 000. Les montants restent des entiers en millimes et n'apparaissent que dans le parcours de paiement, jamais sur les cartes salon ou service.
- **Parcours** : un propriétaire ouvre « Détails du paiement » depuis son profil. D17 → il envoie une capture ; espèces → il envoie une demande simple. Une seule demande en attente par salon.
- **Reçus** : `PUT` dans Vercel Blob quand `BLOB_READ_WRITE_TOKEN` est présent, sinon en `bytea` dans `barber.receipts`. TTL 90 jours, purge au fil des requêtes (`purgeOldReceipts`). Lecture serveur uniquement : `GET /api/receipts/:id` exige le propriétaire ou l'admin.
- **Décision** : `POST /api/admin/requests/:id/approve|reject`. L'`UPDATE ... WHERE status = 0` est le verrou : impossible de prolonger deux fois. Un accord ajoute les jours du plan à la suite de l'échéance en cours.
- **Garde-fous** : `ADMIN_EMAILS` (séparés par virgules) + l'adresse du salon `iyedomri922@gmail.com` par défaut. Chaque route admin revérifie l'e-mail en base de session ; le `paid` du monde est recalculé depuis `shops.subscribed_until` à chaque requête, donc une échéance passée ferme l'agenda côté serveur. `/api/demo/subscription` refuse les comptes réels.
- **Coordonnées D17 / RIB** : table `barber.settings`, saisies dans le tableau de bord, jamais codées en dur.

### Activer Vercel Blob (une fois)

1. Vercel → ce projet `barber-api` → **Storage** → **Create** → **Blob** → connecter au projet.
2. `BLOB_READ_WRITE_TOKEN` apparaît tout seul dans les variables d'environnement.
3. Redéployer. `/api/health` affiche `"receiptStorage":"blob"` ; sinon les nouveaux reçus restent en base Postgres et le tableau de bord l'indique.
