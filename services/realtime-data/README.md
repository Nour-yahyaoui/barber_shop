# barber / realtime-data — staged transport

Actix Web invalidation-only SSE service, intended for a separate Render deployment.
**Not connected to the runnable demo and not compiled in the initial sandbox (Rust
was unavailable). Do not call this a verified or deployed realtime integration.**
The demo safely refreshes its private API state every 20 seconds while visible.

## Contract
- `GET /realtime-data/health`: public health, no shop/customer data.
- `GET /realtime-data/events`: `Authorization: Bearer <ticket>` required. Ticket is
  `base64url(JSON({scope,exp})).base64url(HMAC-SHA256(secret,encoded-body))`.
  Expiry ≤120 seconds; scope MUST be constructed by Nest from verified membership,
  not requested by the browser. No credentials in URLs. Use fetch streaming, not
  native EventSource (which cannot add an Authorization header).
- `POST /realtime-data/publish`: private Nest-only call, JSON `{scope}`; headers
  `X-Barber-Timestamp: <unix-seconds>` and `X-Barber-Signature` = base64url HMAC of
  `<timestamp>.<scope>`. A replay within 30 seconds only requests a refresh, never
  modifies data. Do not publish personal data or domain actions.
- Each event only says `invalidate`. Browser re-fetches authorized Nest state.
  Nest remains the ONLY authority for bookings, subscriptions and loyalty.
- Streams expire and room count is bounded. Infrastructure must additionally limit
  connections/IP and apply trusted proxy limits. No wildcard CORS is enabled.

## Before activation
1. `cargo fmt --check && cargo test && cargo clippy -- -D warnings`; pin Cargo.lock
   after verification; build Docker. Review dependencies and runtime resource caps.
2. Add Nest ticket issuance with paid-role/membership validation and test expiry,
   tenant separation, revoked subscriptions, rate limits, and reconnect behavior.
3. Add private publish-after-commit/outbox integration; no publish before commit.
4. Proxy `/realtime-data/events` through the frontend origin and pass Authorization;
   do not proxy `/publish` publicly. Configure timeouts suitable for SSE.
5. Add fetch-stream client with jittered reconnect/backoff; keep last known state;
   show “On prépare votre fauteuil…” on cold start, then useful retry/offline state.
6. Load-test expected concurrency. This single-instance in-memory hub needs a
   broker before scaling to multiple instances; do not silently lose events.

Deploy manually using `render.yaml`, with a random secret shared securely with
Nest. No credentials go in the repository. Render availability, cold-start time,
and any free-tier limits must be verified on the actual selected plan.
