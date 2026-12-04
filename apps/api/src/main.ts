import 'reflect-metadata';
import { Module, Controller, All, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { json, urlencoded } from 'express';
import { del, put } from '@vercel/blob';
import { shops, services } from './catalog';
import {
  type Db,
  addMemberByEmail,
  createPaymentRequest,
  createReceipt,
  createShop,
  decideRequest,
  deleteReceipts,
  ensureSchema,
  expiredReceipts,
  getReceipt,
  getSettings,
  hasPendingRequest,
  listAdminRequests,
  listShopRequests,
  setSettings,
  shopSubscription,
  findOwnedShop,
  findShopByOwner,
  findUser,
  listTeam,
  isUuid,
  listShops,
  SHOP_IDS,
  loadBookings,
  loadShopBookings,
  loadShopBookingsById,
  loadWorldSnapshot,
  saveBookings,
  saveBooking,
  saveWorldSnapshot,
  upsertUser,
} from './store';
import {
  Booking,
  DomainError,
  World,
  Role,
  makeWorld,
  book,
  transition,
  rate,
  referral,
  issueReward,
  redeem,
  stampBalance,
} from './domain';
import {
  MAX_RECEIPT_BYTES,
  PLANS,
  PLAN_IDS,
  RECEIPT_MIME,
  RECEIPT_TTL_DAYS,
  isMethod,
  isPlan,
  subscriptionFrom,
  trialUntil,
  type PlanId,
  type Subscription,
} from './payments';
type Profile = {
  provider: 'google';
  subject: string;
  name: string;
  email: string;
  picture: string;
  userId: string | null;
};
type Session = { worldId: string; role: Role; expires: number; profile?: Profile };

/** Prices stay in the database for later; they never reach a screen or a payload. */
function withoutPrice<T extends object>(item: T): T {
  const copy = { ...item } as Record<string, unknown>;
  delete copy.price;
  delete copy.extra;
  delete copy.customerId;
  return copy as T;
}

const worlds = new Map<string, World>();
const sessions = new Map<string, Session>();
const attempts = new Map<string, { count: number; reset: number }>();
const accountUploads = new Map<
  string,
  { id: string; url: string; kind: 'logo' | 'work'; createdAt: string }[]
>();
const MAX_UPLOADS_PER_ACCOUNT = 10;
const WORLD_TTL = 7 * 86400000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const OAUTH_ENABLED = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);
const BARBER_EMAILS = new Set(
  (process.env.BARBER_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;
const isProd = process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO !== 'true';
const sessionSecret =
  process.env.SESSION_SECRET || process.env.GOOGLE_CLIENT_SECRET || randomBytes(32).toString('hex');

function signToken(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', sessionSecret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string): Record<string, unknown> | null {
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = createHmac('sha256', sessionSecret).update(data).digest('base64url');
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
function firstHeader(value: string | string[] | undefined, fallback = ''): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw || fallback).split(',')[0].trim();
}

/** Public URL of the site, as the browser sees it (the Next rewrite forwards the host). */
function publicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/+$/, '');
  const proto = firstHeader(req.headers['x-forwarded-proto']) || req.protocol || 'https';
  const host = firstHeader(req.headers['x-forwarded-host']) || firstHeader(req.headers.host);
  return `${proto}://${host}`;
}

function googleRedirectUri(req: Request): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  return `${publicBaseUrl(req)}/api/auth/google/callback`;
}

function secureCookies(req: Request): boolean {
  const configured = process.env.COOKIE_SECURE;
  if (configured === 'true') return true;
  if (configured === 'false') return false;
  return publicBaseUrl(req).startsWith('https://');
}

function userWorld(profile: Profile): World {
  const world = makeWorld();
  world.paid = true;
  world.stamps = 0;
  world.bookings = [];
  world.referrals = 0;
  world.referralAwarded = false;
  world.rewards = [];
  world.events = [];
  world.customer = profile.name;
  return world;
}

let schemaReady: Promise<boolean> | null = null;

const db: Db | null = pool
  ? {
      query: (sql, params) => pool.query(sql, params) as never,
      transaction: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn((sql, params) => client.query(sql, params) as never);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
    }
  : null;

/** Create the runtime schema on first use; the full draft lives in db/001_schema.sql. */
function ensureSchemaOnce(): Promise<boolean> {
  if (!db) return Promise.resolve(false);
  if (!schemaReady)
    schemaReady = ensureSchema(db)
      .then(() => true)
      .catch((error: unknown) => {
        console.error(
          'schema bootstrap failed',
          error instanceof Error ? error.message : 'unknown',
        );
        schemaReady = null;
        return false;
      });
  return schemaReady;
}

async function resolveUserId(profile: Profile): Promise<string | null> {
  if (!db || !(await ensureSchemaOnce())) return null;
  try {
    return (
      (await findUser(db, profile.subject)) ||
      (await upsertUser(db, randomUUID(), profile.subject, profile.name, profile.email))
    );
  } catch (error) {
    console.error('user upsert failed', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

/** Static catalog + salons opened from the dashboard. */
async function fullCatalog() {
  if (!db || !(await ensureSchemaOnce())) return shops;
  try {
    const rows = await listShops(db);
    const known = new Set(shops.map((shop) => shop.slug));
    const dynamic = rows
      .filter((row) => !known.has(row.slug))
      .map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        area: row.area || 'Tunis',
        address: row.address,
        rating: 5,
        reviews: 0,
        price: 0,
        minutes: 30,
        category: 'signature',
        image: '/images/barber-studio.webp',
        tagline: 'Nouveau salon',
        color: '#d6a67f',
        next: '14:00',
      }));
    return [...shops, ...dynamic];
  } catch (error) {
    console.error('catalog merge failed', error instanceof Error ? error.message : 'unknown');
    return shops;
  }
}

async function loadWorld(
  subject: string,
  userId: string | null,
  customerName: string,
  shopIdOrSlug?: string,
): Promise<World | null> {
  if (!db || !(await ensureSchemaOnce())) return null;
  try {
    const snapshot = await loadWorldSnapshot(db, subject);
    const world = snapshot ? { ...snapshot } : userWorld({ name: customerName } as Profile);
    world.customer = customerName;
    world.expires = Date.now() + WORLD_TTL;
    if (userId) {
      const stored = await loadBookings(db, userId);
      world.bookings = stored.map((booking) => ({ ...booking, customer: customerName }));
    }
    if (shopIdOrSlug) {
      const shopId = SHOP_IDS[shopIdOrSlug] || (isUuid(shopIdOrSlug) ? shopIdOrSlug : '');
      const agenda = shopId ? await loadShopBookingsById(db, shopId) : [];
      const mine = new Set(world.bookings.map((booking) => booking.id));
      world.bookings = [...world.bookings, ...agenda.filter((booking) => !mine.has(booking.id))];
    }
    return world;
  } catch (error) {
    console.error('world load failed', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

async function saveWorld(
  subject: string,
  world: World,
  userId: string | null,
  persistBookings: boolean,
): Promise<void> {
  if (!db || !(await ensureSchemaOnce())) return;
  try {
    await saveWorldSnapshot(db, subject, world);
    if (persistBookings && userId) await saveBookings(db, userId, world.bookings);
  } catch (error) {
    console.error('world save failed', error instanceof Error ? error.message : 'unknown');
  }
}

/** Barber actions touch bookings that belong to other users, so they are updated by id. */
async function setBookingStatus(bookingId: string, status: Booking['status']): Promise<void> {
  if (!db || !(await ensureSchemaOnce())) return;
  const code = { pending: 0, accepted: 1, completed: 2, cancelled: 3 }[status];
  try {
    await db.query('UPDATE barber.bookings SET status = $2 WHERE id = $1 AND status <> $2', [
      bookingId,
      code,
    ]);
  } catch (error) {
    console.error(
      'booking status update failed',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

function startGoogleAuth(req: Request, res: Response) {
  if (!OAUTH_ENABLED)
    throw new DomainError(503, 'Connexion Google indisponible : identifiants OAuth manquants.');
  const issued = Date.now().toString(36);
  const nonce = randomBytes(16).toString('base64url');
  const signature = createHmac('sha256', sessionSecret)
    .update(`${issued}.${nonce}`)
    .digest('base64url');
  const state = `${issued}.${nonce}.${signature}`;
  res.cookie('barber_oauth', nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(req),
    maxAge: 600000,
    path: '/',
  });
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

type SessionLike = { worldId: string; role: Role; expires: number; profile?: Profile };

/** Who may open the admin dashboard. Server-side only: the UI never decides this. */
const ADMIN_EMAILS = new Set(
  [
    // The shop's own address stays admin even if the env var is missing.
    'iyedomri922@gmail.com',
    ...(process.env.ADMIN_EMAILS ?? process.env.BARBER_EMAILS ?? '').split(','),
  ]
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

const isAdmin = (email: string | null | undefined): boolean =>
  Boolean(email) && ADMIN_EMAILS.has(String(email).toLowerCase());

const RECEIPT_KEYS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

type ReceiptInput = { contentType: string; dataBase64: string };

/** Store one receipt image: Vercel Blob when configured, Postgres otherwise. */
async function storeReceipt(shopId: string, userId: string, input: ReceiptInput) {
  if (!(RECEIPT_MIME as readonly string[]).includes(input.contentType))
    throw new DomainError(400, 'Joignez une image JPEG, PNG ou WebP.');
  const data = Buffer.from(input.dataBase64, 'base64');
  if (!data.length) throw new DomainError(400, 'Le fichier est vide.');
  if (data.length > MAX_RECEIPT_BYTES)
    throw new DomainError(413, 'Le reçu doit faire moins de 3 Mo.');
  const id = randomUUID();
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(
      `receipts/${shopId}/${id}.${RECEIPT_KEYS[input.contentType as keyof typeof RECEIPT_KEYS]}`,
      data,
      { access: 'public', contentType: input.contentType },
    );
    return {
      id,
      mime: input.contentType,
      bytes: data.length,
      storage: 'blob' as const,
      url: blob.url as string | null,
      data: null,
    };
  }
  return {
    id,
    mime: input.contentType,
    bytes: data.length,
    storage: 'db' as const,
    url: null,
    data,
  };
}

/** Receipts are kept three months, then deleted (blob and row together). */
async function purgeOldReceipts(): Promise<number> {
  if (!db || !(await ensureSchemaOnce())) return 0;
  try {
    const expired = await expiredReceipts(db, RECEIPT_TTL_DAYS);
    if (!expired.length) return 0;
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      for (const row of expired) {
        if (row.storage !== 'blob' || !row.url) continue;
        try {
          await del(row.url);
        } catch (error) {
          console.error('blob delete failed', error instanceof Error ? error.message : 'unknown');
        }
      }
    }
    await deleteReceipts(
      db,
      expired.map((row) => row.id),
    );
    return expired.length;
  } catch (error) {
    console.error('receipt purge failed', error instanceof Error ? error.message : 'unknown');
    return 0;
  }
}

/** Where a salon owner sends the money. Set once, from the admin dashboard. */
async function paymentDetails() {
  const empty = { d17Number: '', rib: '', accountName: '', note: '' };
  if (!db || !(await ensureSchemaOnce())) return empty;
  try {
    const settings = await getSettings(db);
    return {
      d17Number: settings.d17_number ?? '',
      rib: settings.rib ?? '',
      accountName: settings.account_name ?? '',
      note: settings.payment_note ?? '',
    };
  } catch {
    return empty;
  }
}

async function subscriptionOf(shopId: string): Promise<Subscription> {
  if (!db || !(await ensureSchemaOnce())) return subscriptionFrom(null);
  try {
    return subscriptionFrom(await shopSubscription(db, shopId));
  } catch {
    return subscriptionFrom(null);
  }
}

function requireAdmin(session?: SessionLike): Profile {
  if (!session?.profile) throw new DomainError(401, 'Connectez-vous avec Google.');
  if (!isAdmin(session.profile.email))
    throw new DomainError(403, 'Cette page est réservée à l’administration.');
  return session.profile;
}

/** The people who work in a salon, owner first. Empty when the database is away. */
async function teamOf(shopId: string) {
  if (!db || !(await ensureSchemaOnce())) return [];
  try {
    const team = await listTeam(db, shopId);
    return team.map((member) => ({
      name: member.name,
      email: member.email,
      role: member.role === 'owner' ? 'owner' : 'staff',
    }));
  } catch {
    return [];
  }
}

/** Owner adds a colleague: both then see the same agenda, each with their own hat. */
async function addStaff(req: Request, session: SessionLike | undefined) {
  const userId = session?.profile?.userId;
  if (!session?.profile || !userId || !db)
    throw new DomainError(403, 'Connectez-vous avec Google pour gérer votre équipe.');
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new DomainError(400, 'Indiquez l’adresse Google de votre collègue.');
  const shop = await findOwnedShop(db, userId);
  if (!shop) throw new DomainError(403, 'Seul le propriétaire ajoute des barbiers.');
  const result = await addMemberByEmail(db, shop.id, email);
  if (result === 'unknown')
    throw new DomainError(
      404,
      'Cette personne doit d’abord se connecter une fois avec Google, puis vous pourrez l’ajouter.',
    );
  if (result === 'already')
    throw new DomainError(409, 'Cette personne fait déjà partie de votre salon.');
  return { added: email, team: await teamOf(shop.id) };
}

async function finishGoogleAuth(req: Request, res: Response) {
  const fail = (reason: string) => res.redirect(302, `/?auth=error&reason=${reason}`);
  if (!OAUTH_ENABLED) return fail('disabled');
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const [issued, nonce, signature] = state.split('.');
  const expected =
    issued && nonce
      ? createHmac('sha256', sessionSecret).update(`${issued}.${nonce}`).digest('base64url')
      : '';
  const age = issued ? Date.now() - parseInt(issued, 36) : Number.POSITIVE_INFINITY;
  if (!signature || signature !== expected || !(age >= 0 && age < 600000)) return fail('state');
  res.clearCookie('barber_oauth', { path: '/' });
  if (typeof req.query.error === 'string') return fail('cancelled');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) return fail('cancelled');

  let idToken = '';
  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) return fail('exchange');
    const tokens = (await tokenResponse.json()) as { id_token?: unknown };
    if (typeof tokens.id_token !== 'string') return fail('exchange');
    idToken = tokens.id_token;
  } catch {
    return fail('exchange');
  }

  let claims: Record<string, unknown>;
  try {
    const infoResponse = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!infoResponse.ok) return fail('verify');
    claims = (await infoResponse.json()) as Record<string, unknown>;
  } catch {
    return fail('verify');
  }

  const audience = String(claims.aud ?? '');
  const subject = String(claims.sub ?? '');
  const expiresAt = Number(claims.exp ?? 0) * 1000;
  const email = String(claims.email ?? '').toLowerCase();
  const emailVerified = String(claims.email_verified ?? '') === 'true';
  if (audience !== GOOGLE_CLIENT_ID || !subject || !(expiresAt > Date.now()) || !email)
    return fail('verify');
  if (!emailVerified) return fail('unverified');

  const profile: Profile = {
    provider: 'google',
    subject,
    email,
    name: String(claims.name ?? email.split('@')[0] ?? 'Client').slice(0, 100),
    picture: String(claims.picture ?? ''),
    userId: null,
  };
  profile.userId = await resolveUserId(profile);

  // Nobody picks a "type" of account: the salon space opens when you work in one.
  const memberShop = profile.userId ? await findShopByOwner(db!, profile.userId) : null;
  const role: Role = memberShop || BARBER_EMAILS.has(email) ? 'barber' : 'customer';
  const worldKey = `google:${subject}`;
  const world =
    (await loadWorld(
      subject,
      profile.userId,
      profile.name,
      role === 'barber' ? 'atelier' : undefined,
    )) || userWorld(profile);
  world.customer = profile.name;
  world.expires = Date.now() + WORLD_TTL;
  if (worlds.size < 5000) worlds.set(worldKey, world);
  await saveWorld(subject, world, profile.userId, role === 'customer');

  // Signed, self-contained session: survives deploys and cold starts.
  const sessionToken = signToken({
    sub: subject,
    role,
    uid: profile.userId ?? '',
    name: profile.name,
    email: profile.email,
    picture: profile.picture,
    exp: Math.floor(Date.now() / 1000) + 7 * 86400,
  });
  res.cookie('barber_session', sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(req),
    maxAge: WORLD_TTL,
    path: '/',
  });
  res.clearCookie('barber_demo', { path: '/' });
  return res.redirect(302, '/?auth=ok');
}

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) if (s.expires < now) sessions.delete(id);
  for (const [id, w] of worlds) if (w.expires < now) worlds.delete(id);
  for (const [id, a] of attempts) if (a.reset < now) attempts.delete(id);
}, 60000).unref();
@Controller('api')
class ApiController {
  @All('*path')
  async handle(@Req() req: Request, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const path = req.path.replace(/^\/api/, '');
      const mutating = req.method !== 'GET';
      if (
        mutating &&
        (req.headers['x-barber-client'] !== 'web' ||
          req.headers['sec-fetch-site'] === 'cross-site' ||
          !req.is('application/json'))
      )
        throw new DomainError(403, 'Requête non autorisée.');
      if (mutating && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)))
        throw new DomainError(400, 'Un objet JSON est requis.');
      const key = req.socket.remoteAddress || 'unknown';
      const attempt = attempts.get(key);
      if (!attempt || attempt.reset < Date.now())
        attempts.set(key, { count: 1, reset: Date.now() + 60000 });
      else if (++attempt.count > 240)
        throw new DomainError(429, 'Une petite pause ? Réessayez dans une minute.');
      const token = req.headers.cookie?.match(/(?:^|;\s*)barber_demo=([A-Za-z0-9_-]+)/)?.[1];
      const signedToken = req.headers.cookie?.match(
        /(?:^|;\s*)barber_session=([A-Za-z0-9_.-]+)/,
      )?.[1];
      const claims = signedToken ? verifyToken(signedToken) : null;
      const signedSession =
        claims &&
        typeof claims.sub === 'string' &&
        typeof claims.role === 'string' &&
        Number(claims.exp ?? 0) * 1000 > Date.now()
          ? ({
              worldId: `google:${claims.sub}`,
              role: claims.role === 'barber' ? 'barber' : 'customer',
              expires: Number(claims.exp) * 1000,
              profile: {
                provider: 'google',
                subject: String(claims.sub),
                name: String(claims.name ?? 'Client'),
                email: String(claims.email ?? ''),
                picture: String(claims.picture ?? ''),
                userId: typeof claims.uid === 'string' && claims.uid ? claims.uid : null,
              },
            } as Session)
          : undefined;
      const session = signedSession || (token ? sessions.get(token) : undefined);
      let world = session && session.expires > Date.now() ? worlds.get(session.worldId) : undefined;
      if (session?.profile && !session.profile.userId && pool)
        session.profile.userId = await resolveUserId(session.profile);
      if (session?.profile && (!world || world.expires < Date.now())) {
        world =
          (await loadWorld(
            session.profile.subject,
            session.profile.userId,
            session.profile.name,
            session.role === 'barber'
              ? ((await findShopByOwner(db!, session.profile!.userId!))?.id ?? 'atelier')
              : undefined,
          )) || userWorld(session.profile);
        world.customer = session.profile.name;
        world.expires = Date.now() + WORLD_TTL;
        if (worlds.size < 5000) worlds.set(session.worldId, world);
      }
      const persist = async () => {
        if (!session?.profile || !world) return;
        world.expires = Date.now() + WORLD_TTL;
        await saveWorld(
          session.profile.subject,
          world,
          session.profile.userId,
          session.role === 'customer',
        );
      };
      if (path === '/health' && req.method === 'GET') {
        let database = pool ? 'unreachable' : 'memory';
        let identityTable = false;
        let worldTable = false;
        let bookingTable = false;
        if (pool) {
          try {
            await pool.query('SELECT 1');
            database = 'postgres';
            const ready = await ensureSchemaOnce();
            const { rows } = await pool.query<{
              users: string | null;
              worlds: string | null;
              bookings: string | null;
            }>(
              "SELECT to_regclass('barber.users')::text AS users, to_regclass('barber.worlds')::text AS worlds, to_regclass('barber.bookings')::text AS bookings",
            );
            identityTable = ready && Boolean(rows[0]?.users);
            worldTable = Boolean(rows[0]?.worlds);
            bookingTable = Boolean(rows[0]?.bookings);
          } catch (error) {
            console.error(
              'database ping failed',
              error instanceof Error ? error.message : 'unknown',
            );
          }
        }
        return res.json({
          ok: true,
          oauth: OAUTH_ENABLED ? 'google' : 'disabled',
          persistence: database,
          identityTable,
          worldTable,
          bookingTable,
          admins: ADMIN_EMAILS.size,
          receiptStorage: process.env.BLOB_READ_WRITE_TOKEN ? 'blob' : 'postgres',
        });
      }
      if (path === '/catalog' && req.method === 'GET')
        return res.json({
          shops: (await fullCatalog()).map(withoutPrice),
          services: services.map(withoutPrice),
        });
      if ((path === '/auth/google' || path === '/auth/google/start') && req.method === 'GET')
        return startGoogleAuth(req, res);
      if (path === '/auth/google/callback' && req.method === 'GET')
        return finishGoogleAuth(req, res);
      if (path === '/auth/demo' && req.method === 'POST') {
        if (process.env.DEMO_ENABLED === 'false')
          throw new DomainError(403, 'Les accès de démonstration sont désactivés.');
        const role = req.body.role;
        if (role !== 'barber' && role !== 'customer')
          throw new DomainError(400, 'Choisissez un rôle de démonstration.');
        if (worlds.size > 1000 || sessions.size > 3000)
          throw new DomainError(503, 'La démo est très demandée. Réessayez plus tard.');
        const w = world || makeWorld();
        worlds.set(w.id, w);
        if (token) sessions.delete(token);
        const fresh = randomBytes(32).toString('base64url');
        sessions.set(fresh, { worldId: w.id, role, expires: w.expires });
        res.cookie('barber_demo', fresh, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.COOKIE_SECURE === 'true',
          maxAge: 86400000,
          path: '/',
        });
        return res.json({ role, demo: true });
      }
      if (path === '/auth/logout' && req.method === 'POST') {
        if (token) sessions.delete(token);
        res.clearCookie('barber_demo', { path: '/' });
        res.clearCookie('barber_session', { path: '/' });
        return res.json({ ok: true });
      }
      if (path === '/shops' && req.method === 'POST') {
        if (!session?.profile)
          throw new DomainError(403, 'Connectez-vous avec Google pour ouvrir votre salon.');
        const userId = session.profile.userId;
        if (!userId || !db)
          throw new DomainError(503, 'La base de données est indisponible. Réessayez.');
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        const address = typeof req.body.address === 'string' ? req.body.address.trim() : '';
        const area = typeof req.body.area === 'string' ? req.body.area.trim() : '';
        if (name.length < 2 || name.length > 100)
          throw new DomainError(400, 'Indiquez le nom de votre salon (2 à 100 caractères).');
        if (address.length < 5 || address.length > 200)
          throw new DomainError(400, 'Indiquez une adresse complète.');
        if (area.length < 2 || area.length > 60)
          throw new DomainError(400, 'Indiquez votre quartier.');
        const existing = await findOwnedShop(db, userId);
        if (existing) throw new DomainError(409, 'Vous avez déjà un salon.');
        const shop = await createShop(db, userId, { id: randomUUID(), name, address, area });
        // Opening a salon makes this account a barber for the rest of the session.
        const upgraded = signToken({
          sub: session.profile.subject,
          role: 'barber',
          uid: userId,
          name: session.profile.name,
          email: session.profile.email,
          picture: session.profile.picture,
          exp: Math.floor(Date.now() / 1000) + 7 * 86400,
        });
        res.cookie('barber_session', upgraded, {
          httpOnly: true,
          sameSite: 'lax',
          secure: secureCookies(req),
          maxAge: WORLD_TTL,
          path: '/',
        });
        return res.status(201).json({ shop });
      }
      if (path === '/shops/staff' && req.method === 'POST') return await addStaff(req, session);

      // ---------- receipts: owner or admin, never the open web ----------
      const receiptMatch = path.match(/^\/receipts\/([a-z0-9-]+)$/);
      if (receiptMatch && req.method === 'GET') {
        if (!session?.profile) throw new DomainError(401, 'Connectez-vous pour voir ce reçu.');
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const receipt = await getReceipt(db, receiptMatch[1]);
        if (!receipt) throw new DomainError(404, 'Reçu introuvable ou supprimé.');
        const allowed =
          isAdmin(session.profile.email) || receipt.user_id === session.profile.userId;
        if (!allowed) throw new DomainError(403, 'Ce reçu ne vous appartient pas.');
        res.setHeader('Content-Type', receipt.mime);
        res.setHeader('Cache-Control', 'private, no-store');
        if (receipt.storage === 'blob' && receipt.url) {
          const upstream = await fetch(receipt.url);
          if (!upstream.ok) throw new DomainError(502, 'Le reçu est momentanément indisponible.');
          return res.send(Buffer.from(await upstream.arrayBuffer()));
        }
        if (!receipt.data) throw new DomainError(410, 'Ce reçu a été supprimé.');
        return res.send(Buffer.from(receipt.data as Uint8Array));
      }

      // ---------- the payment panel of a salon ----------
      if (path === '/payments' && req.method === 'GET') {
        if (!session?.profile?.userId)
          throw new DomainError(403, 'Connectez-vous avec Google pour gérer votre abonnement.');
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const shop = await findShopByOwner(db, session.profile.userId);
        if (!shop) throw new DomainError(404, 'Ouvrez d’abord votre salon.');
        return res.json({
          subscription: subscriptionFrom(shop.subscribed_until ?? null),
          plans: PLAN_IDS.map((id) => PLANS[id]),
          details: await paymentDetails(),
          requests: await listShopRequests(db, shop.id),
          pending: await hasPendingRequest(db, shop.id),
        });
      }
      if (path === '/payments' && req.method === 'POST') {
        if (!session?.profile?.userId)
          throw new DomainError(403, 'Connectez-vous avec Google pour payer votre abonnement.');
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const shop = await findShopByOwner(db, session.profile.userId);
        if (!shop) throw new DomainError(404, 'Ouvrez d’abord votre salon.');
        const { plan, method } = req.body;
        if (!isPlan(plan)) throw new DomainError(400, 'Choisissez une formule.');
        if (!isMethod(method)) throw new DomainError(400, 'Choisissez D17 ou espèces.');
        const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 280) : '';
        if (await hasPendingRequest(db, shop.id))
          throw new DomainError(409, 'Une demande est déjà en attente chez l’administrateur.');
        const receipt = req.body.receipt as ReceiptInput | undefined;
        if (method === 'd17' && !receipt?.dataBase64)
          throw new DomainError(400, 'Joignez la capture du paiement D17.');
        let receiptId: string | null = null;
        if (receipt?.dataBase64) {
          const stored = await storeReceipt(shop.id, session.profile.userId, receipt);
          await createReceipt(db, { ...stored, shopId: shop.id, userId: session.profile.userId });
          receiptId = stored.id;
        }
        const id = randomUUID();
        await createPaymentRequest(db, {
          id,
          shopId: shop.id,
          userId: session.profile.userId,
          plan,
          method,
          amountMillimes: PLANS[plan].millimes,
          note: note || null,
          receiptId,
        });
        void purgeOldReceipts();
        const [request] = await listShopRequests(db, shop.id, 1);
        return res
          .status(201)
          .json({ request, subscription: await subscriptionOf(shop.id), pending: true });
      }

      // ---------- admin dashboard ----------
      if (path === '/admin/overview' && req.method === 'GET') {
        const admin = requireAdmin(session);
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const status =
          req.query.status === 'all' ||
          req.query.status === 'approved' ||
          req.query.status === 'rejected'
            ? (req.query.status as 'all' | 'approved' | 'rejected')
            : 'pending';
        const requests = await listAdminRequests(db, status);
        const pending = await listAdminRequests(db, 'pending', 200);
        const approved = await listAdminRequests(db, 'approved', 200);
        await purgeOldReceipts();
        return res.json({
          admin: { email: admin.email, name: admin.name },
          status,
          requests,
          stats: {
            pending: pending.length,
            approved: approved.length,
            collected: approved.reduce((sum, item) => sum + item.amount, 0),
          },
          details: await paymentDetails(),
          receiptStorage: process.env.BLOB_READ_WRITE_TOKEN ? 'blob' : 'postgres',
        });
      }
      const decisionMatch = path.match(/^\/admin\/requests\/([a-z0-9-]+)\/(approve|reject)$/);
      if (decisionMatch && req.method === 'POST') {
        requireAdmin(session);
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 280) : null;
        const decision = decisionMatch[2] === 'approve' ? 'approved' : 'rejected';
        const changed = await decideRequest(db, decisionMatch[1], decision, note);
        if (!changed) throw new DomainError(409, 'Cette demande a déjà été traitée.');
        return res.json({
          decision,
          subscription: await subscriptionOf(changed.shopId),
        });
      }
      if (path === '/admin/settings' && req.method === 'POST') {
        requireAdmin(session);
        if (!db || !(await ensureSchemaOnce()))
          throw new DomainError(503, 'La base de données est indisponible.');
        const clean = (value: unknown, max: number) =>
          typeof value === 'string' ? value.trim().slice(0, max) : '';
        const d17Number = clean(req.body.d17Number, 20);
        const rib = clean(req.body.rib, 34);
        const accountName = clean(req.body.accountName, 80);
        const note = clean(req.body.note, 280);
        if (d17Number && !/^[0-9 +().-]{6,20}$/.test(d17Number))
          throw new DomainError(400, 'Numéro D17 invalide.');
        if (rib && !/^[0-9A-Za-z ]{10,34}$/.test(rib))
          throw new DomainError(400, 'RIB invalide (10 à 34 caractères).');
        if (!d17Number && !rib)
          throw new DomainError(400, 'Renseignez au moins un numéro D17 ou un RIB.');
        await setSettings(db, {
          d17_number: d17Number,
          rib,
          account_name: accountName,
          payment_note: note,
        });
        return res.json({ details: await paymentDetails() });
      }
      if (!session || !world) throw new DomainError(401, 'Connectez-vous ou continuez en démo.');
      const w = world,
        role = session.role;
      /** Swapping spaces never changes the account, only where it looks. */
      if (path === '/mode' && req.method === 'POST') {
        const mode = req.body.mode;
        if (mode !== 'customer' && mode !== 'barber')
          throw new DomainError(400, 'Choisissez l’espace client ou l’espace salon.');
        if (session.profile) {
          res.cookie(
            'barber_session',
            signToken({
              sub: session.profile.subject,
              role: mode,
              uid: session.profile.userId ?? '',
              name: session.profile.name,
              email: session.profile.email,
              picture: session.profile.picture,
              exp: Math.floor(Date.now() / 1000) + 7 * 86400,
            }),
            {
              httpOnly: true,
              sameSite: 'lax',
              secure: secureCookies(req),
              maxAge: WORLD_TTL,
              path: '/',
            },
          );
        } else {
          session.role = mode;
        }
        session.role = mode;
        // Signed-in worlds reload with the new agenda; demo worlds are built once.
        if (session.profile) worlds.delete(session.worldId);
        return res.json({ mode });
      }
      let ownerShop = null;
      if (session.profile?.userId && db && (await ensureSchemaOnce())) {
        try {
          ownerShop = await findShopByOwner(db, session.profile.userId);
        } catch (error) {
          console.error('shop lookup failed', error instanceof Error ? error.message : 'unknown');
        }
      }
      const userId = session.profile?.userId ?? null;
      let subscription: Subscription | null = null;
      if (ownerShop && session.profile) {
        subscription = await subscriptionOf(ownerShop.id);
        // A real salon trades while its subscription runs; the demo keeps its own switch.
        if (role === 'barber') w.paid = subscription.active;
      }
      if (path === '/state' && req.method === 'GET') {
        const page = Math.max(1, Number(req.query.page) || 1),
          limit = 20;
        let rows = w.bookings;
        if (db && (await ensureSchemaOnce())) {
          if (userId) rows = await loadBookings(db, userId);
          if (role === 'barber' && ownerShop) {
            const agenda = await loadShopBookingsById(db, ownerShop.id);
            const seen = new Set<string>();
            rows = [...agenda, ...rows].filter((b) =>
              seen.has(b.id) ? false : (seen.add(b.id), true),
            );
          }
        }
        const marked = rows.map((b) => ({
          ...b,
          mine: userId ? b.customerId === userId : b.customer === w.customer,
        }));
        // The client space is your own sessions; the salon space is the whole agenda.
        const visible = role === 'barber' ? (w.paid ? marked : []) : marked.filter((b) => b.mine);
        return res.json({
          role,
          demo: !session.profile,
          provider: session.profile?.provider ?? null,
          profile: session.profile
            ? {
                name: session.profile.name,
                email: session.profile.email,
                picture: session.profile.picture,
              }
            : null,
          name:
            role === 'barber'
              ? (ownerShop?.name ?? session.profile?.name ?? world.barberName)
              : world.customer,
          shop: ownerShop
            ? {
                id: ownerShop.id,
                slug: ownerShop.slug,
                name: ownerShop.name,
                address: ownerShop.address,
                area: ownerShop.area || 'Tunis',
                role: ownerShop.member_role ?? 'owner',
                team: await teamOf(ownerShop.id),
              }
            : null,
          paid: w.paid,
          admin: isAdmin(session.profile?.email),
          subscription,
          pendingPayment: ownerShop && db ? await hasPendingRequest(db, ownerShop.id) : false,
          paymentDetails: role === 'barber' ? await paymentDetails() : null,
          stamps: stampBalance(w),
          referrals: w.referrals,
          referralAwarded: w.referralAwarded,
          inviteCode: `B-${w.id.slice(0, 8)}`,
          bookings: visible.slice((page - 1) * limit, page * limit).map(withoutPrice),
          pagination: { page, limit, total: visible.length },
          events: role === 'barber' && w.paid ? w.events.slice(0, 10) : [],
        });
      }
      if (path === '/bookings' && req.method === 'POST') {
        // A barber books like anyone else, including in their own salon.
        const catalog = await fullCatalog();
        const targetUuid = SHOP_IDS[String(req.body.shopId)] ?? String(req.body.shopId);
        const others =
          db && (await ensureSchemaOnce()) && isUuid(targetUuid)
            ? await loadShopBookingsById(db, targetUuid)
            : [];
        const seen = new Set(w.bookings.map((b) => b.id));
        const probe: World = {
          ...w,
          bookings: [...w.bookings, ...others.filter((b) => !seen.has(b.id))],
        };
        const created = book(probe, req.body, catalog);
        created.mine = true;
        w.bookings.unshift(created);
        if (userId && db) await saveBooking(db, userId, created);
        await persist();
        return res.status(201).json(withoutPrice(created));
      }
      const match = path.match(/^\/bookings\/([a-z0-9-]+)\/(accept|complete|cancel|rate)$/);
      if (match && req.method === 'POST') {
        if (match[2] === 'rate') {
          if (role !== 'customer') throw new DomainError(403, 'Réservé au client de la séance.');
          const rated = rate(w, match[1], req.body.rating);
          await persist();
          return res.json(withoutPrice(rated));
        }
        const changed = transition(w, role, match[1], match[2], {
          ownShopId: ownerShop?.id ?? 'atelier',
          mine: (b) => Boolean(userId && b.customerId === userId),
        });
        if (role === 'barber') await setBookingStatus(changed.id, changed.status);
        await persist();
        return res.json(withoutPrice(changed));
      }
      if (path === '/demo/subscription' && req.method === 'POST') {
        if (session.profile)
          throw new DomainError(403, 'Votre abonnement réel se règle dans l’onglet Paiement.');
        if (role !== 'barber') throw new DomainError(403, 'Réservé à la démo barbier.');
        if (typeof req.body.paid !== 'boolean') throw new DomainError(400, 'État invalide.');
        w.paid = req.body.paid;
        await persist();
        return res.json({ paid: w.paid, demo: !session.profile });
      }
      if (path === '/demo/referral-completed' && req.method === 'POST') {
        const result = referral(w, role);
        await persist();
        return res.json(result);
      }
      if (path === '/rewards/issue' && req.method === 'POST') {
        if (role !== 'customer') throw new DomainError(403, 'Réservé au client.');
        const reward = issueReward(w);
        await persist();
        return res.json(reward);
      }
      if (path === '/rewards/redeem' && req.method === 'POST') {
        if (typeof req.body.token !== 'string' || req.body.token.length > 100)
          throw new DomainError(400, 'QR invalide.');
        const redeemed = redeem(w, role, req.body.token);
        await persist();
        return res.json(redeemed);
      }
      if (path === '/uploads' && req.method === 'GET') {
        const items = accountUploads.get(w.id) || [];
        return res.json({
          uploads: items,
          count: items.length,
          remaining: Math.max(0, MAX_UPLOADS_PER_ACCOUNT - items.length),
          max: MAX_UPLOADS_PER_ACCOUNT,
        });
      }
      if (path === '/uploads' && req.method === 'POST') {
        const items = accountUploads.get(w.id) || [];
        if (items.length >= MAX_UPLOADS_PER_ACCOUNT) {
          throw new DomainError(429, 'Limite atteinte : 10 fichiers maximum par compte.');
        }
        const { filename, contentType, dataBase64, kind } = req.body as {
          filename?: unknown;
          contentType?: unknown;
          dataBase64?: unknown;
          kind?: unknown;
        };
        if (
          typeof filename !== 'string' ||
          typeof contentType !== 'string' ||
          typeof dataBase64 !== 'string' ||
          !['image/jpeg', 'image/png', 'image/webp'].includes(contentType)
        ) {
          throw new DomainError(400, 'Image JPEG, PNG ou WebP requise.');
        }
        const buffer = Buffer.from(dataBase64, 'base64');
        if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
          throw new DomainError(400, 'La taille du fichier doit être inférieure à 5 Mo.');
        }
        const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'upload.webp';
        const uploadKind: 'logo' | 'work' = kind === 'logo' ? 'logo' : 'work';
        if (!process.env.BLOB_READ_WRITE_TOKEN) {
          throw new DomainError(
            501,
            'Stockage Vercel Blob non configuré (BLOB_READ_WRITE_TOKEN manquant).',
          );
        }
        const blob = await put(`barber/${w.id}/${uploadKind}-${Date.now()}-${safeName}`, buffer, {
          access: 'public',
          contentType,
        });
        const entry = {
          id: randomUUID(),
          url: blob.url,
          kind: uploadKind,
          createdAt: new Date().toISOString(),
        };
        items.push(entry);
        accountUploads.set(w.id, items);
        return res.json({
          upload: entry,
          count: items.length,
          remaining: MAX_UPLOADS_PER_ACCOUNT - items.length,
        });
      }
      throw new DomainError(404, 'Route introuvable.');
    } catch (e) {
      if (e instanceof DomainError) return res.status(e.status).json({ message: e.message });
      console.error('API unexpected failure', e instanceof Error ? e.message : 'unknown');
      return res.status(500).json({ message: 'Un problème est survenu. Réessayez.' });
    }
  }
}
@Module({ controllers: [ApiController] })
export class AppModule {}
async function bootstrap() {
  // Receipts travel as base64 inside JSON: the default 100 kb parser would reject them.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(json({ limit: '6mb' }));
  app.use(urlencoded({ extended: true, limit: '6mb' }));
  app.enableShutdownHooks();
  await app.listen(Number(process.env.API_PORT || 4000), '0.0.0.0');
}
if (!process.env.VERCEL) {
  bootstrap();
}
