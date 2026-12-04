import type { Booking, World } from './domain';
import { shops as catalogShops, services as catalogServices } from './catalog';
import {
  CODE_TO_REQUEST_STATUS,
  PLANS,
  REQUEST_STATUS_TO_CODE,
  TRIAL_DAYS,
  type PaymentMethod,
  type PlanId,
  type RequestStatus,
} from './payments';

/** Minimal surface shared by a `pg` Pool and PGlite in tests. */
export type QueryFn = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<{ rows: T[] }>;

export type Db = {
  query: QueryFn;
  transaction?: <T>(fn: (query: QueryFn) => Promise<T>) => Promise<T>;
};

/** Stable UUIDs so a catalog id always maps to the same row in Postgres. */
export const SHOP_IDS: Record<string, string> = {
  atelier: '0f0f0f0f-0000-4000-8000-000000000001',
  maison: '0f0f0f0f-0000-4000-8000-000000000002',
  coin: '0f0f0f0f-0000-4000-8000-000000000003',
};
export const SHOP_IDS_BY_UUID: Record<string, string> = Object.fromEntries(
  Object.entries(SHOP_IDS).map(([slug, uuid]) => [uuid, slug]),
);

/** service.id is a smallint in the schema; the catalog uses strings. */
export const SERVICE_IDS: Record<string, number> = { cut: 1, beard: 2, combo: 3 };
export const SERVICE_IDS_BY_NUMBER: Record<number, string> = Object.fromEntries(
  Object.entries(SERVICE_IDS).map(([id, number]) => [number, id]),
);

const STATUS_TO_CODE: Record<Booking['status'], number> = {
  pending: 0,
  accepted: 1,
  completed: 2,
  cancelled: 3,
};
const CODE_TO_STATUS: Record<number, Booking['status']> = {
  0: 'pending',
  1: 'accepted',
  2: 'completed',
  3: 'cancelled',
};

const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Tunis',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Tunis',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Tunisia has been on UTC+1 without DST since 2009. */
export function startsAt(date: string, time: string): string {
  return `${date}T${time}:00+01:00`;
}

/** Idempotent DDL: the runtime tables this app actually needs. */
export async function ensureSchema(db: Db): Promise<void> {
  await db.query('CREATE SCHEMA IF NOT EXISTS barber');
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.users (
       id uuid PRIMARY KEY,
       google_subject text NOT NULL UNIQUE,
       display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100)
     )`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.shops (
       id uuid PRIMARY KEY,
       slug text NOT NULL UNIQUE,
       name text NOT NULL,
       address text NOT NULL,
       subscribed_until timestamptz
     )`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.services (
       shop_id uuid NOT NULL REFERENCES barber.shops(id),
       id smallint NOT NULL,
       name text NOT NULL,
       minutes smallint NOT NULL,
       price_millimes integer NOT NULL,
       PRIMARY KEY (shop_id, id)
     )`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.bookings (
       id uuid NOT NULL,
       shop_id uuid NOT NULL REFERENCES barber.shops(id),
       customer_id uuid NOT NULL REFERENCES barber.users(id),
       service_id smallint NOT NULL,
       starts_at timestamptz NOT NULL,
       minutes smallint NOT NULL,
       price_millimes integer NOT NULL,
       status smallint NOT NULL DEFAULT 0,
       PRIMARY KEY (shop_id, id),
       FOREIGN KEY (shop_id, service_id) REFERENCES barber.services(shop_id, id)
     )`,
  );
  await db.query('ALTER TABLE barber.shops ADD COLUMN IF NOT EXISTS area text');
  // Salons opened before billing existed get the same trial as a new one, not a lockout.
  await db.query(
    `UPDATE barber.shops SET subscribed_until = now() + ($1::int * interval '1 day')
     WHERE subscribed_until IS NULL`,
    [TRIAL_DAYS],
  );
  await db.query('ALTER TABLE barber.users ADD COLUMN IF NOT EXISTS email text');
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.memberships (
       shop_id uuid NOT NULL REFERENCES barber.shops(id),
       user_id uuid NOT NULL REFERENCES barber.users(id),
       created_at timestamptz NOT NULL DEFAULT now(),
       PRIMARY KEY (shop_id, user_id)
     )`,
  );
  await db.query(
    "ALTER TABLE barber.memberships ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'owner'",
  );
  await db.query('CREATE INDEX IF NOT EXISTS memberships_user_idx ON barber.memberships (user_id)');
  await db.query(
    'CREATE INDEX IF NOT EXISTS bookings_customer_idx ON barber.bookings (customer_id, starts_at DESC)',
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.receipts (
       id uuid PRIMARY KEY,
       shop_id uuid NOT NULL REFERENCES barber.shops(id),
       user_id uuid NOT NULL REFERENCES barber.users(id),
       mime text NOT NULL,
       bytes integer NOT NULL,
       storage text NOT NULL,
       url text,
       data bytea,
       created_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.payment_requests (
       id uuid PRIMARY KEY,
       shop_id uuid NOT NULL REFERENCES barber.shops(id),
       user_id uuid NOT NULL REFERENCES barber.users(id),
       plan text NOT NULL,
       method text NOT NULL,
       amount_millimes integer NOT NULL,
       note text,
       receipt_id uuid REFERENCES barber.receipts(id) ON DELETE SET NULL,
       status smallint NOT NULL DEFAULT 0,
       admin_note text,
       created_at timestamptz NOT NULL DEFAULT now(),
       decided_at timestamptz
     )`,
  );
  await db.query(
    'CREATE INDEX IF NOT EXISTS payment_requests_shop_idx ON barber.payment_requests (shop_id, created_at DESC)',
  );
  await db.query(
    'CREATE INDEX IF NOT EXISTS payment_requests_status_idx ON barber.payment_requests (status, created_at DESC)',
  );
  await db.query('CREATE INDEX IF NOT EXISTS receipts_created_idx ON barber.receipts (created_at)');
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.settings (
       key text PRIMARY KEY,
       value text NOT NULL,
       updated_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS barber.worlds (
       subject text PRIMARY KEY,
       data jsonb NOT NULL,
       updated_at timestamptz NOT NULL DEFAULT now()
     )`,
  );

  for (const shop of catalogShops) {
    await db.query(
      `INSERT INTO barber.shops (id, slug, name, address)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address`,
      [SHOP_IDS[shop.id], shop.slug, shop.name, shop.address],
    );
  }
  for (const shop of catalogShops) {
    for (const service of catalogServices) {
      await db.query(
        `INSERT INTO barber.services (shop_id, id, name, minutes, price_millimes)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (shop_id, id) DO UPDATE SET
           name = EXCLUDED.name, minutes = EXCLUDED.minutes, price_millimes = EXCLUDED.price_millimes`,
        [
          SHOP_IDS[shop.id],
          SERVICE_IDS[service.id],
          service.name,
          service.minutes,
          (shop.price + service.extra) * 1000,
        ],
      );
    }
  }
}

/** Insert-or-update the Google identity and return its uuid. */
export async function upsertUser(
  db: Db,
  id: string,
  subject: string,
  displayName: string,
  email?: string,
): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO barber.users (id, google_subject, display_name, email)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_subject) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       email = COALESCE(EXCLUDED.email, barber.users.email)
     RETURNING id`,
    [id, subject, displayName.slice(0, 100), email ? email.toLowerCase().slice(0, 200) : null],
  );
  return rows[0]?.id ?? null;
}

export async function findUser(db: Db, subject: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM barber.users WHERE google_subject = $1',
    [subject],
  );
  return rows[0]?.id ?? null;
}

export type ShopRow = {
  id: string;
  slug: string;
  name: string;
  address: string;
  area: string | null;
  member_role?: string;
  subscribed_until?: Date | string | null;
};

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Create a salon owned by `userId`, seed its price list, and return the row. */
export async function createShop(
  db: Db,
  userId: string,
  input: { name: string; address: string; area: string; id: string },
): Promise<ShopRow> {
  const base = slugify(input.name) || 'salon';
  let slug = base;
  for (let attempt = 1; attempt < 20; attempt++) {
    const { rows } = await db.query<{ slug: string }>(
      'SELECT slug FROM barber.shops WHERE slug = $1',
      [slug],
    );
    if (!rows.length) break;
    slug = `${base}-${attempt + 1}`;
  }
  const { rows } = await db.query<ShopRow>(
    `INSERT INTO barber.shops (id, slug, name, address, area, subscribed_until)
     VALUES ($1, $2, $3, $4, $5, now() + ($6::int * interval '1 day'))
     RETURNING id, slug, name, address, area, subscribed_until`,
    [
      input.id,
      slug,
      input.name.slice(0, 100),
      input.address.slice(0, 200),
      input.area.slice(0, 60),
      TRIAL_DAYS,
    ],
  );
  await db.query(
    'INSERT INTO barber.memberships (shop_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [input.id, userId],
  );
  for (const service of catalogServices) {
    await db.query(
      `INSERT INTO barber.services (shop_id, id, name, minutes, price_millimes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (shop_id, id) DO NOTHING`,
      [input.id, SERVICE_IDS[service.id], service.name, service.minutes, 0],
    );
  }
  return rows[0];
}

/** The salon this account works in: as its owner, or as a barber the owner added. */
export async function findShopByOwner(db: Db, userId: string): Promise<ShopRow | null> {
  const { rows } = await db.query<ShopRow>(
    `SELECT s.id, s.slug, s.name, s.address, s.area, m.role AS member_role
     FROM barber.shops s JOIN barber.memberships m ON m.shop_id = s.id
     WHERE m.user_id = $1 ORDER BY (m.role = 'owner') DESC, m.created_at LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

/** A salon this account owns, if any (staff cannot open a second salon). */
export async function findOwnedShop(db: Db, userId: string): Promise<ShopRow | null> {
  const { rows } = await db.query<ShopRow>(
    `SELECT s.id, s.slug, s.name, s.address, s.area
     FROM barber.shops s JOIN barber.memberships m ON m.shop_id = s.id
     WHERE m.user_id = $1 AND m.role = 'owner' ORDER BY m.created_at LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

export type TeamMember = { name: string; email: string | null; role: string };

/** Everyone who works in a salon, owner first. */
export async function listTeam(db: Db, shopId: string): Promise<TeamMember[]> {
  const { rows } = await db.query<TeamMember>(
    `SELECT u.display_name AS name, u.email, m.role
     FROM barber.memberships m JOIN barber.users u ON u.id = m.user_id
     WHERE m.shop_id = $1 ORDER BY (m.role = 'owner') DESC, m.created_at`,
    [shopId],
  );
  return rows;
}

/**
 * Add a colleague to the salon by Google address. They must have signed in once,
 * otherwise there is no account to attach the shift to.
 */
export async function addMemberByEmail(
  db: Db,
  shopId: string,
  email: string,
): Promise<'added' | 'already' | 'unknown'> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM barber.users WHERE lower(email) = lower($1) LIMIT 1',
    [email],
  );
  if (!rows.length) return 'unknown';
  const userId = rows[0].id;
  const existing = await db.query<{ role: string }>(
    'SELECT role FROM barber.memberships WHERE shop_id = $1 AND user_id = $2',
    [shopId, userId],
  );
  if (existing.rows.length) return 'already';
  await db.query(
    "INSERT INTO barber.memberships (shop_id, user_id, role) VALUES ($1, $2, 'staff') ON CONFLICT DO NOTHING",
    [shopId, userId],
  );
  return 'added';
}

export async function listShops(db: Db): Promise<ShopRow[]> {
  const { rows } = await db.query<ShopRow>(
    'SELECT id, slug, name, address, area FROM barber.shops ORDER BY name',
  );
  return rows;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Booking rows keep the uuid for salons created from the dashboard. */
function shopIdFor(value: string): string | null {
  if (SHOP_IDS[value]) return SHOP_IDS[value];
  return isUuid(value) ? value : null;
}

/** Upsert a single booking without touching the rest of the customer's agenda. */
export async function saveBooking(db: Db, customerId: string, booking: Booking): Promise<void> {
  const shopId = shopIdFor(booking.shopId);
  const serviceId = SERVICE_IDS[booking.service];
  if (!shopId || !serviceId) return;
  await db.query(
    `INSERT INTO barber.bookings
       (id, shop_id, customer_id, service_id, starts_at, minutes, price_millimes, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (shop_id, id) DO UPDATE SET
       starts_at = EXCLUDED.starts_at,
       minutes = EXCLUDED.minutes,
       status = EXCLUDED.status`,
    [
      booking.id,
      shopId,
      customerId,
      serviceId,
      startsAt(booking.date, booking.time),
      booking.minutes,
      Math.round(booking.price * 1000),
      STATUS_TO_CODE[booking.status] ?? 0,
    ],
  );
}

/** Write the agenda of one customer, replacing whatever was stored for them. */
export async function saveBookings(db: Db, customerId: string, bookings: Booking[]): Promise<void> {
  const shopUuids = Object.values(SHOP_IDS);
  const run = async (query: QueryFn) => {
    const kept = bookings
      .filter((b) => shopIdFor(b.shopId) && SERVICE_IDS[b.service])
      .map((b) => b.id);
    await query(
      'DELETE FROM barber.bookings WHERE customer_id = $1 AND shop_id = ANY($2::uuid[]) AND NOT (id = ANY($3::uuid[]))',
      [customerId, shopUuids, kept],
    );
    for (const booking of bookings) {
      const shopId = shopIdFor(booking.shopId);
      const serviceId = SERVICE_IDS[booking.service];
      if (!shopId || !serviceId) continue;
      await query(
        `INSERT INTO barber.bookings
           (id, shop_id, customer_id, service_id, starts_at, minutes, price_millimes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (shop_id, id) DO UPDATE SET
           starts_at = EXCLUDED.starts_at,
           minutes = EXCLUDED.minutes,
           price_millimes = EXCLUDED.price_millimes,
           status = EXCLUDED.status`,
        [
          booking.id,
          shopId,
          customerId,
          serviceId,
          startsAt(booking.date, booking.time),
          booking.minutes,
          Math.round(booking.price * 1000),
          STATUS_TO_CODE[booking.status] ?? 0,
        ],
      );
    }
  };
  if (db.transaction) await db.transaction(run);
  else await run(db.query);
}

type BookingRow = {
  id: string;
  shop_id: string;
  service_id: number;
  starts_at: Date | string;
  minutes: number;
  price_millimes: number;
  status: number;
  customer_id: string;
};

export async function loadBookings(db: Db, customerId: string): Promise<Booking[]> {
  const { rows } = await db.query<BookingRow>(
    `SELECT id, shop_id, service_id, starts_at, minutes, price_millimes, status, customer_id
     FROM barber.bookings WHERE customer_id = $1 ORDER BY starts_at DESC`,
    [customerId],
  );
  return rows.map((row) => {
    const at = row.starts_at instanceof Date ? row.starts_at : new Date(row.starts_at);
    const shopId = SHOP_IDS_BY_UUID[row.shop_id] ?? row.shop_id;
    const service = SERVICE_IDS_BY_NUMBER[row.service_id] ?? 'cut';
    return {
      id: row.id,
      shopId,
      customerId: row.customer_id,
      customer: '',
      service,
      date: dateFormat.format(at),
      time: timeFormat.format(at),
      minutes: row.minutes,
      price: Math.round(row.price_millimes / 1000),
      status: CODE_TO_STATUS[row.status] ?? 'pending',
      paid: (CODE_TO_STATUS[row.status] ?? 'pending') === 'completed',
      free: false,
    } satisfies Booking;
  });
}

/** Bookings written by other customers at our shops — used by the barber agenda. */
export async function loadShopBookings(db: Db, shopSlug: string): Promise<Booking[]> {
  const shopId = SHOP_IDS[shopSlug];
  if (!shopId) return [];
  return loadShopBookingsById(db, shopId);
}

export async function loadShopBookingsById(db: Db, shopId: string): Promise<Booking[]> {
  const { rows } = await db.query<BookingRow & { display_name: string }>(
    `SELECT b.id, b.shop_id, b.service_id, b.starts_at, b.minutes, b.price_millimes, b.status,
            b.customer_id, u.display_name
     FROM barber.bookings b JOIN barber.users u ON u.id = b.customer_id
     WHERE b.shop_id = $1 ORDER BY b.starts_at DESC`,
    [shopId],
  );
  return rows.map((row) => {
    const at = row.starts_at instanceof Date ? row.starts_at : new Date(row.starts_at);
    return {
      id: row.id,
      shopId: SHOP_IDS_BY_UUID[row.shop_id] ?? row.shop_id,
      customerId: row.customer_id,
      customer: row.display_name,
      service: SERVICE_IDS_BY_NUMBER[row.service_id] ?? 'cut',
      date: dateFormat.format(at),
      time: timeFormat.format(at),
      minutes: row.minutes,
      price: Math.round(row.price_millimes / 1000),
      status: CODE_TO_STATUS[row.status] ?? 'pending',
      paid: (CODE_TO_STATUS[row.status] ?? 'pending') === 'completed',
      free: false,
    } satisfies Booking;
  });
}

export async function saveWorldSnapshot(db: Db, subject: string, world: World): Promise<void> {
  await db.query(
    `INSERT INTO barber.worlds (subject, data, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (subject) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [subject, JSON.stringify({ ...world, bookings: [] })],
  );
}

export async function loadWorldSnapshot(db: Db, subject: string): Promise<World | null> {
  const { rows } = await db.query<{ data: World }>(
    'SELECT data FROM barber.worlds WHERE subject = $1',
    [subject],
  );
  return rows[0]?.data ?? null;
}

/** One payment proof image. Kept in Vercel Blob when configured, else in Postgres. */
export type ReceiptRow = {
  id: string;
  shop_id: string;
  user_id: string;
  mime: string;
  bytes: number;
  storage: 'blob' | 'db';
  url: string | null;
  data: Uint8Array | Buffer | null;
  created_at: Date | string;
};

export async function createReceipt(
  db: Db,
  input: {
    id: string;
    shopId: string;
    userId: string;
    mime: string;
    bytes: number;
    storage: 'blob' | 'db';
    url: string | null;
    data: Uint8Array | Buffer | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO barber.receipts (id, shop_id, user_id, mime, bytes, storage, url, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.id,
      input.shopId,
      input.userId,
      input.mime,
      input.bytes,
      input.storage,
      input.url,
      input.data,
    ],
  );
}

export async function getReceipt(db: Db, id: string): Promise<ReceiptRow | null> {
  const { rows } = await db.query<ReceiptRow>(
    'SELECT id, shop_id, user_id, mime, bytes, storage, url, data, created_at FROM barber.receipts WHERE id = $1',
    [id],
  );
  return rows[0] ?? null;
}

export type RequestRow = {
  id: string;
  shop_id: string;
  user_id: string;
  plan: PlanId;
  method: PaymentMethod;
  amount_millimes: number;
  note: string | null;
  receipt_id: string | null;
  status: number;
  admin_note: string | null;
  created_at: Date | string;
  decided_at: Date | string | null;
};

export type PaymentRequestView = {
  id: string;
  shopId: string;
  shopName: string;
  plan: PlanId;
  method: PaymentMethod;
  amount: number;
  note: string | null;
  receiptId: string | null;
  status: RequestStatus;
  adminNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  ownerName: string;
  ownerEmail: string | null;
};

const iso = (value: Date | string | null): string | null =>
  value ? new Date(value).toISOString() : null;

export async function hasPendingRequest(db: Db, shopId: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM barber.payment_requests WHERE shop_id = $1 AND status = 0 LIMIT 1',
    [shopId],
  );
  return rows.length > 0;
}

export async function createPaymentRequest(
  db: Db,
  input: {
    id: string;
    shopId: string;
    userId: string;
    plan: PlanId;
    method: PaymentMethod;
    amountMillimes: number;
    note: string | null;
    receiptId: string | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO barber.payment_requests
       (id, shop_id, user_id, plan, method, amount_millimes, note, receipt_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0)`,
    [
      input.id,
      input.shopId,
      input.userId,
      input.plan,
      input.method,
      input.amountMillimes,
      input.note,
      input.receiptId,
    ],
  );
}

/** Requests of one salon, newest first — what the owner sees in the payment panel. */
export async function listShopRequests(
  db: Db,
  shopId: string,
  limit = 10,
): Promise<PaymentRequestView[]> {
  const { rows } = await db.query<
    RequestRow & { shop_name: string; owner_name: string; owner_email: string | null }
  >(
    `SELECT r.*, s.name AS shop_name, u.display_name AS owner_name, u.email AS owner_email
     FROM barber.payment_requests r
       JOIN barber.shops s ON s.id = r.shop_id
       JOIN barber.users u ON u.id = r.user_id
     WHERE r.shop_id = $1 ORDER BY r.created_at DESC LIMIT $2`,
    [shopId, limit],
  );
  return rows.map(toRequestView);
}

/** Every request, for the admin dashboard. `status` filters the queue. */
export async function listAdminRequests(
  db: Db,
  status: RequestStatus | 'all' = 'pending',
  limit = 60,
): Promise<PaymentRequestView[]> {
  const params: unknown[] = [];
  let where = '';
  if (status !== 'all') {
    params.push(REQUEST_STATUS_TO_CODE[status]);
    where = 'WHERE r.status = $1';
  }
  params.push(limit);
  const { rows } = await db.query<
    RequestRow & { shop_name: string; owner_name: string; owner_email: string | null }
  >(
    `SELECT r.*, s.name AS shop_name, u.display_name AS owner_name, u.email AS owner_email
     FROM barber.payment_requests r
       JOIN barber.shops s ON s.id = r.shop_id
       JOIN barber.users u ON u.id = r.user_id
     ${where}
     ORDER BY r.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toRequestView);
}

function toRequestView(
  row: RequestRow & { shop_name: string; owner_name: string; owner_email: string | null },
): PaymentRequestView {
  return {
    id: row.id,
    shopId: row.shop_id,
    shopName: row.shop_name,
    plan: row.plan,
    method: row.method,
    amount: Math.round(row.amount_millimes / 1000),
    note: row.note,
    receiptId: row.receipt_id,
    status: CODE_TO_REQUEST_STATUS[row.status] ?? 'pending',
    adminNote: row.admin_note,
    createdAt: iso(row.created_at) ?? '',
    decidedAt: iso(row.decided_at),
    ownerName: row.owner_name,
    ownerEmail: row.owner_email,
  };
}

/**
 * Approve or reject once. The conditional update is the lock: a second click
 * returns null instead of extending the subscription twice.
 */
export async function decideRequest(
  db: Db,
  id: string,
  decision: 'approved' | 'rejected',
  adminNote: string | null,
): Promise<{ shopId: string; plan: PlanId } | null> {
  const { rows } = await db.query<{ shop_id: string; plan: PlanId }>(
    `UPDATE barber.payment_requests
     SET status = $2, admin_note = $3, decided_at = now()
     WHERE id = $1 AND status = 0
     RETURNING shop_id, plan`,
    [id, REQUEST_STATUS_TO_CODE[decision], adminNote],
  );
  const row = rows[0];
  if (!row) return null;
  const days = PLANS[row.plan]?.days ?? 0;
  if (decision === 'approved' && days > 0) {
    await db.query(
      `UPDATE barber.shops
       SET subscribed_until = GREATEST(COALESCE(subscribed_until, now()), now()) + ($2::int * interval '1 day')
       WHERE id = $1`,
      [row.shop_id, days],
    );
  }
  return { shopId: row.shop_id, plan: row.plan };
}

export async function shopSubscription(db: Db, shopId: string): Promise<Date | string | null> {
  const { rows } = await db.query<{ subscribed_until: Date | string | null }>(
    'SELECT subscribed_until FROM barber.shops WHERE id = $1',
    [shopId],
  );
  return rows[0]?.subscribed_until ?? null;
}

/** Receipts older than the retention window, so the caller can delete the blobs too. */
export async function expiredReceipts(
  db: Db,
  days: number,
): Promise<{ id: string; storage: string; url: string | null; shop_id: string }[]> {
  const { rows } = await db.query<{
    id: string;
    storage: string;
    url: string | null;
    shop_id: string;
  }>(
    `SELECT id, storage, url, shop_id FROM barber.receipts
     WHERE created_at < now() - ($1::int * interval '1 day')`,
    [days],
  );
  return rows;
}

export async function deleteReceipts(db: Db, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.query('DELETE FROM barber.receipts WHERE id = ANY($1::uuid[])', [ids]);
}

export async function getSettings(db: Db): Promise<Record<string, string>> {
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value FROM barber.settings',
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export async function setSettings(db: Db, values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await db.query(
      `INSERT INTO barber.settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, value],
    );
  }
}
