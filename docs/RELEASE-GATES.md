# Release gates — demo versus real customers

## Safe to demonstrate now

- Fictional customer/barber workflows, isolated browser sessions and demo-only
  entitlement toggles. No real payment or real appointment is created.
- Explain the labels and switch roles in the same browser for the walkthrough.

## BLOCKED before a real pilot

1. **OAuth:** registered Google app, correct HTTPS callback/origin, state/PKCE,
   verified identity, secure cookies, logout/revocation, abuse tests. No email/PIN
   login fallback. No browser-provided role or owner creation without checks.
2. **Neon:** connect through a secure server secret, separate restricted role,
   migrations/staging, tested forced RLS, no context leakage through pooling.
   SQL draft not executed, runtime writes intentionally denied until reviewed.
3. **Durable correctness:** transactions and cross-process tests for overlapping
   booking acceptance, stamp uniqueness, simultaneous reward redeem/reissue,
   refunds/cancellation reversals, recovery and tamper-evident actor audit.
4. **Referrals:** genuine friend identity + invite attribution, first-visit rule,
   no self-referral, duplicate/multi-account controls and human fraud handling;
   anti-fraud terms. Simulation is not identity verification.
5. **Billing:** agree price/terms, choose supported provider, verify webhook signature,
   replay handling, server-authoritative subscription status, no client unlock.
   Remove demo toggles from the production identity/data path entirely.
6. **Realtime:** build/test Rust; connect ticket/publish after commit, private signed
   scopes, no personal-data leaks, revoked-subscription behavior, reconnect/backoff,
   visible cold-start skeleton, concurrency/bandwidth budgets; deploy to Render.
7. **Operations:** production host/proxy headers, TLS/secure cookies, distributed
   rate limits, monitoring with redacted logs, restore-tested backup, rollback,
   staging smoke test, real device camera/keyboard/screen-reader review.
8. **Product:** confirm loyalty per shop, free-service value, invite eligibility,
   cancellation/no-show/refund rules, booking hours/staff, business onboarding,
   public-page publication/consent, privacy/retention/delete workflow.
9. **SEO:** replace fictional fixtures, publish verified shops, canonical URLs,
   sitemap/robots, genuine review markup only then remove noindex.

**No real subscription, reward or customer booking should be accepted before the
applicable gates pass.** No deployment, Google registration, Neon migration, or
payment-provider setup has been performed automatically.
