# Architecture and trust boundaries

## Runnable pre-release

Next.js → same-origin `/api/*` rewrite → one NestJS application → pure synchronous
demo-domain functions. Each random HttpOnly cookie maps to a server-held role and
isolated demo world. Role switches rotate cookies and invalidate the previous one.

A world has at most 150 bookings; sessions expire at 24 h; inactive worlds/sessions
are pruned; creation and request rate are bounded. No raw credential or QR token
is stored client-side as an entitlement. UI/localStorage preferences have no
financial authority. No production DB, billing or Google account can be modified.

Mutation requests require a JSON object, custom same-origin client header and no
cross-site fetch metadata. No CORS opening is configured. These reduce browser
CSRF exposure, but do not replace real production authentication/authorization.

Domain mutation is synchronous and atomic inside **one process only**. Booking
status prevents repeat completion; referral simulation is once-only; tokens are
random 256-bit, SHA-256 stored, two-minute expiry, replaced on reissue, one-use.
State is never trusted from request price/stamp/paid/status fields. The demo API
ignores those fields and computes them itself.

A barber can operate only on the fixed demo tenant `atelier`. Customers see only
their seeded demo identity. Unpaid barber state contains no protected booking/event
rows. Protected mutations re-check server subscription on every request. Changing
the DOM or directly calling protected routes cannot override this. The explicit
`/demo/subscription` route is NOT a production billing backdoor: it mutates only
throwaway simulation state. Do not wire demo routes to production persistence.

## Production destination—not yet connected

- Google authorization-code flow with PKCE/state, verified issuer/audience/expiry,
  account linking by stable Google subject, secure server sessions and revocation.
- Neon schema draft uses integer **millimes** (TND has three decimal places), UUID
  identifiers, composite tenant foreign keys, bounded text, unique credit sources,
  agenda/customer indexes and no duplicated running loyalty count.
- Separate non-owner/non-superuser/non-BYPASSRLS application connection role.
  Resolve membership from the signed session. BEGIN → set_config(..., true) for
  trusted actor/tenant → operation → COMMIT; SET LOCAL prevents pool leakage.
- RLS draft is deliberately read-mostly and fail-closed for sensitive writes. Do
  not relax policies to get an adapter working. Add reviewed transactional commands
  for booking/award/redemption, and integration-test the actual runtime role.
- Lock per shop/customer and per bookable resource; transactionally validate status,
  paid subscription, payment evidence and credit uniqueness. Use row locks plus
  unique source keys for durable idempotency, balance check + -9 event atomically.
- RLS is a defense, not a replacement for ownership/role/subscription checks.
- Keyset pagination `(starts_at,id)` for real scale; demo returns a bounded 20-row
  page and UI progressively shows six at a time. Full production cursor navigation
  is a release gate, not claimed complete.
- Public SEO pages query a sanitized public projection. Do not open private tenant
  rows just for search engines. Structured rating data only from genuine completed
  session reviews, with applicable consent/moderation and search eligibility rules.

## Realtime destination

Separate Actix Web invalidation-only SSE transport in `services/realtime-data`.
It has no database credentials and cannot award anything. Signed, expiring,
server-resolved scopes only; private HMAC publish; browser re-fetches Nest state.
The demo uses a 20-second visible-page refresh instead. The Rust code is staged
and unverified here. Before activation: Rust checks, load test, Nest ticket/publish
integration, trusted proxy, stream limits, subscription revocation and reconnect
UX. See its README. Never send raw QR secrets through broadcasts.

## Data minimization / 500 MB

No profile photos, uploaded images, binaries, duplicated analytics payloads, or
entire-platform JSON rows in Neon. Store only necessary relational facts. Monitor
actual heap + index size with `pg_total_relation_size`, review retention, run
EXPLAIN against representative data. An empty schema is not proof of a 500 MB
budget at scale. Never delete loyalty evidence merely to save space.
