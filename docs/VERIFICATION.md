# Verification · 2026-12-03

## Executed and passing

- `npm run typecheck`: Next and Nest TypeScript checks.
- `npm test`: **17** domain tests. Ownership/role/subscription gates, client-supplied
  price/status rejection, overlap validation, accepted→completed transition,
  duplicate completion/referral rejection, one review per completed own session,
  QR entropy/hash/expiry/reissue/single-use, world isolation, repeated reward cycles,
  and blocked new bookings at an unpaid demo shop.
- `npm run build`: compiled Nest and optimized Next production build. Public salon
  pages are server-rendered; root demo page built successfully.
- `npm run test:api`: exercised actual HTTP through the frontend rewrite, including
  CSRF metadata rejection, cookie rotation, unpaid 402, private state omission,
  duplicate credits, nine-stamp issuance and one-time cross-role redemption.
- `npm run test:browser`: Chromium end-to-end discovery, favorites, client login,
  booking, rating, barber accept/paid completion, referral simulation, unpaid lock,
  direct locked API denial, reactivation, loyalty, language/theme and salon booking.
  Checked loyalty overflow at **320, 390, 768, 1440 px**, plus mobile home.
- `npm run test:a11y`: axe WCAG 2 A/AA + 2.1 AA automated scans on mobile/desktop
  home, login, loyalty, dark loyalty and Arabic dark loyalty: **zero detected
  violations on those six states** after correcting light/dark text contrast.
- `npm audit --omit=dev`: **zero reported vulnerabilities** at verification time.
- Browser screenshots reviewed for home, barber agenda, locked state, loyalty,
  mobile, Arabic and dark mode. Screenshots are scratch artifacts, not committed.
- `git diff --check`: no whitespace errors.

The HTTP/browser/accessibility smoke suites also passed against `npm start`
(compiled Nest + production Next), not only the development server.

## Known limitations—not verified

- No live Google OAuth, Neon credentials/database, migration execution, RLS
  integration or concurrency across processes. Demo synchronous atomicity is not
  proof of production DB correctness.
- Rust/Cargo unavailable: staged Actix service and its tests **not compiled/run**.
  Docker/Render manifests not deployed or build-tested.
- QR camera implementation reviewed; no physical phone camera/printed QR tested.
  Manual token issuance/redemption tested over HTTP, including replays and expiry
  domain tests. Browser clipboard tested in supported sandbox context.
- No manual screen-reader certification, real-user usability test, full legal
  review, exhaustive visual regression, load/chaos test or cloud cold-start test.
- No actual payment, notification delivery, cross-account invitation credit or
  real review indexing claimed. All visible catalog/review fixtures are fictional.

## Test environment notes

Normal Playwright browser CDN download was blocked by the outbound host allowlist.
Used the Chromium executable and NSPR/NSS libraries shipped by the npm package
`@sparticuz/chromium`. No system package or browser binary is committed. Initial
320px loyalty overflow, CSS font import and contrast failures were corrected,
then suites rerun; no ignored failing check is represented as passing.
