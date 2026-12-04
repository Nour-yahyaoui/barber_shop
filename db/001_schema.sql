-- PROPOSED production schema. Not executed by the ephemeral pre-release.
-- Run with a migration owner, NEVER with the runtime role.
-- Runtime must be a separate non-owner, non-superuser, NOBYPASSRLS role.
BEGIN;
CREATE SCHEMA IF NOT EXISTS barber;
CREATE TABLE barber.shops (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,80}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  address text NOT NULL CHECK (length(address) <= 200),
  subscribed_until timestamptz
);
CREATE TABLE barber.users (
  id uuid PRIMARY KEY,
  google_subject text NOT NULL UNIQUE,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100)
);
CREATE TABLE barber.memberships (
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  user_id uuid NOT NULL REFERENCES barber.users(id),
  PRIMARY KEY (shop_id, user_id)
);
CREATE TABLE barber.receipts (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  user_id uuid NOT NULL REFERENCES barber.users(id),
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 3145728),
  storage text NOT NULL CHECK (storage IN ('blob', 'db')),
  url text,
  data bytea,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- payment proofs are deleted after three months (apps/api/src/payments.ts)
CREATE INDEX receipts_created_idx ON barber.receipts (created_at);

CREATE TABLE barber.payment_requests (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  user_id uuid NOT NULL REFERENCES barber.users(id),
  plan text NOT NULL CHECK (plan IN ('month', 'quarter', 'year')),
  method text NOT NULL CHECK (method IN ('d17', 'cash')),
  amount_millimes integer NOT NULL CHECK (amount_millimes > 0),
  note text CHECK (length(note) <= 280),
  receipt_id uuid REFERENCES barber.receipts(id) ON DELETE SET NULL,
  status smallint NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2)),
  admin_note text CHECK (length(admin_note) <= 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX payment_requests_shop_idx ON barber.payment_requests (shop_id, created_at DESC);
CREATE INDEX payment_requests_status_idx ON barber.payment_requests (status, created_at DESC);

CREATE TABLE barber.settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE barber.services (
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  id smallint NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  minutes smallint NOT NULL CHECK (minutes BETWEEN 5 AND 240),
  price_millimes integer NOT NULL CHECK (price_millimes >= 0),
  PRIMARY KEY (shop_id, id)
);
CREATE TABLE barber.bookings (
  id uuid NOT NULL,
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  customer_id uuid NOT NULL REFERENCES barber.users(id),
  service_id smallint NOT NULL,
  starts_at timestamptz NOT NULL,
  -- Snapshots preserve the booked contract if the service changes later.
  minutes smallint NOT NULL CHECK (minutes BETWEEN 5 AND 240),
  price_millimes integer NOT NULL CHECK (price_millimes >= 0),
  status smallint NOT NULL DEFAULT 0 CHECK (status BETWEEN 0 AND 3),
  PRIMARY KEY (shop_id, id),
  FOREIGN KEY (shop_id, service_id) REFERENCES barber.services(shop_id, id)
);
CREATE INDEX bookings_agenda ON barber.bookings (shop_id, starts_at, id) WHERE status IN (0,1);
CREATE INDEX bookings_customer ON barber.bookings (shop_id, customer_id, starts_at DESC, id);
CREATE TABLE barber.referrals (
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  inviter_id uuid NOT NULL REFERENCES barber.users(id),
  invited_id uuid NOT NULL REFERENCES barber.users(id),
  credited_booking_id uuid,
  PRIMARY KEY (shop_id, invited_id),
  CHECK (inviter_id <> invited_id),
  FOREIGN KEY (shop_id, credited_booking_id) REFERENCES barber.bookings(shop_id, id)
);
CREATE TABLE barber.rewards (
  id uuid NOT NULL,
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  customer_id uuid NOT NULL REFERENCES barber.users(id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  PRIMARY KEY (shop_id, id)
);
CREATE INDEX rewards_customer ON barber.rewards(shop_id, customer_id) WHERE redeemed_at IS NULL;
CREATE TABLE barber.loyalty_events (
  shop_id uuid NOT NULL REFERENCES barber.shops(id),
  customer_id uuid NOT NULL REFERENCES barber.users(id),
  -- kind: 0 paid booking, 1 referral, 2 redemption, 3 audited reversal.
  kind smallint NOT NULL CHECK (kind BETWEEN 0 AND 3),
  source_id uuid NOT NULL,
  delta smallint NOT NULL CHECK ((kind IN (0,1) AND delta = 1) OR (kind = 2 AND delta = -9) OR (kind = 3 AND delta IN (-1,1,9))),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, customer_id, kind, source_id)
);
CREATE TABLE barber.reviews (
  shop_id uuid NOT NULL,
  booking_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES barber.users(id),
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
  PRIMARY KEY (shop_id, booking_id),
  FOREIGN KEY (shop_id, booking_id) REFERENCES barber.bookings(shop_id, id)
);
-- Each transaction sets these from a VERIFIED server session and resolved membership.
-- NEVER use a shop/user/role provided by the browser as trusted context.
CREATE FUNCTION barber.tenant_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.shop_id', true), '')::uuid $$;
CREATE FUNCTION barber.actor_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION barber.is_barber() RETURNS boolean LANGUAGE sql STABLE
AS $$ SELECT current_setting('app.is_barber', true) = 'true' $$;
ALTER TABLE barber.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE barber.shops FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON barber.shops USING (id = barber.tenant_id()) WITH CHECK (id = barber.tenant_id());
ALTER TABLE barber.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE barber.users FORCE ROW LEVEL SECURITY;
CREATE POLICY self_profile ON barber.users USING (id = barber.actor_id()) WITH CHECK (id = barber.actor_id());
ALTER TABLE barber.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE barber.memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY own_membership ON barber.memberships FOR SELECT USING (user_id = barber.actor_id());
-- No runtime INSERT/UPDATE/DELETE membership policy: provisioning is privileged.
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['services','bookings','referrals','rewards','loyalty_events','reviews'] LOOP
    EXECUTE format('ALTER TABLE barber.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE barber.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_scope ON barber.%I AS RESTRICTIVE FOR ALL USING (shop_id = barber.tenant_id()) WITH CHECK (shop_id = barber.tenant_id())', t);
  END LOOP;
END $policies$;
CREATE POLICY read_services ON barber.services FOR SELECT USING (true);
CREATE POLICY manage_services ON barber.services FOR ALL USING (barber.is_barber()) WITH CHECK (barber.is_barber());
CREATE POLICY read_bookings ON barber.bookings FOR SELECT USING (customer_id = barber.actor_id() OR barber.is_barber());
CREATE POLICY read_rewards ON barber.rewards FOR SELECT USING (customer_id = barber.actor_id() OR barber.is_barber());
CREATE POLICY read_stamps ON barber.loyalty_events FOR SELECT USING (customer_id = barber.actor_id() OR barber.is_barber());
CREATE POLICY read_referrals ON barber.referrals FOR SELECT USING (inviter_id = barber.actor_id() OR invited_id = barber.actor_id() OR barber.is_barber());
CREATE POLICY read_reviews ON barber.reviews FOR SELECT USING (true);
-- Intentionally NO runtime mutation policies for financial/loyalty records yet.
-- Before production: narrowly scoped transaction commands, audit actor, paid gate,
-- advisory customer locks, exclusion constraint for overlaps, OAuth identity/session
-- storage, and policy tests using the actual restricted runtime role are required.
-- Never add a permissive FOR ALL policy merely to make writes work.
COMMIT;
