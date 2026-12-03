import 'reflect-metadata';
import { Module, Controller, All, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { put } from '@vercel/blob';
import { shops, services } from './catalog';
import {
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
type Profile = {
  provider: 'google';
  subject: string;
  name: string;
  email: string;
  picture: string;
  userId: string | null;
};
type Session = { worldId: string; role: Role; expires: number; profile?: Profile };

const worlds = new Map<string, World>();
const sessions = new Map<string, Session>();
const attempts = new Map<string, { count: number; reset: number }>();
const accountUploads = new Map<string, { id: string; url: string; kind: 'logo' | 'work'; createdAt: string }[]>();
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

/** Create the identity table on first use; the full schema lives in db/001_schema.sql. */
function ensureIdentityTable(): Promise<boolean> {
  if (!pool) return Promise.resolve(false);
  if (!schemaReady)
    schemaReady = (async () => {
      try {
        await pool.query('CREATE SCHEMA IF NOT EXISTS barber');
        await pool.query(
          `CREATE TABLE IF NOT EXISTS barber.users (
             id uuid PRIMARY KEY,
             google_subject text NOT NULL UNIQUE,
             display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100)
           )`,
        );
        await pool.query(
          `CREATE TABLE IF NOT EXISTS barber.worlds (
             subject text PRIMARY KEY,
             data jsonb NOT NULL,
             updated_at timestamptz NOT NULL DEFAULT now()
           )`,
        );
        return true;
      } catch (error) {
        console.error('schema bootstrap failed', error instanceof Error ? error.message : 'unknown');
        schemaReady = null;
        return false;
      }
    })();
  return schemaReady;
}

async function loadWorld(subject: string): Promise<World | null> {
  if (!pool || !(await ensureIdentityTable())) return null;
  try {
    const { rows } = await pool.query<{ data: World }>(
      'SELECT data FROM barber.worlds WHERE subject = $1',
      [subject],
    );
    const stored = rows[0]?.data;
    if (!stored) return null;
    return { ...stored, expires: Date.now() + WORLD_TTL };
  } catch (error) {
    console.error('world load failed', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

async function saveWorld(subject: string, world: World): Promise<void> {
  if (!pool || !(await ensureIdentityTable())) return;
  try {
    await pool.query(
      `INSERT INTO barber.worlds (subject, data, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (subject) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [subject, JSON.stringify(world)],
    );
  } catch (error) {
    console.error('world save failed', error instanceof Error ? error.message : 'unknown');
  }
}

/** Persist the Google identity in Neon when the database is reachable. */
async function persistProfile(profile: Profile): Promise<string | null> {
  if (!pool) return null;
  if (!(await ensureIdentityTable())) return null;
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO barber.users (id, google_subject, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (google_subject) DO UPDATE SET display_name = EXCLUDED.display_name
       RETURNING id`,
      [randomUUID(), profile.subject, profile.name.slice(0, 100)],
    );
    return rows[0]?.id ?? null;
  } catch (error) {
    console.error('profile upsert failed', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

function startGoogleAuth(req: Request, res: Response) {
  if (!OAUTH_ENABLED)
    throw new DomainError(503, 'Connexion Google indisponible : identifiants OAuth manquants.');
  const issued = Date.now().toString(36);
  const nonce = randomBytes(16).toString('base64url');
  const signature = createHmac('sha256', sessionSecret).update(`${issued}.${nonce}`).digest('base64url');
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

async function finishGoogleAuth(req: Request, res: Response) {
  const fail = (reason: string) => res.redirect(302, `/?auth=error&reason=${reason}`);
  if (!OAUTH_ENABLED) return fail('disabled');
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const [issued, nonce, signature] = state.split('.');
  const expected = issued && nonce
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
  profile.userId = await persistProfile(profile);

  const role: Role = BARBER_EMAILS.has(email) ? 'barber' : 'customer';
  const worldKey = `google:${subject}`;
  let world = worlds.get(worldKey);
  if (!world || world.expires < Date.now()) {
    world = userWorld(profile);
    worlds.set(worldKey, world);
  }
  world.customer = profile.name;

  if (worlds.size < 5000) worlds.set(worldKey, world);
  world.expires = Date.now() + WORLD_TTL;
  await saveWorld(subject, world);

  // Signed, self-contained session: survives deploys and cold starts.
  const sessionToken = signToken({
    sub: subject,
    role,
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
                userId: null,
              },
            } as Session)
          : undefined;
      const session = signedSession || (token ? sessions.get(token) : undefined);
      let world =
        session && session.expires > Date.now() ? worlds.get(session.worldId) : undefined;
      if (session?.profile && (!world || world.expires < Date.now())) {
        world = (await loadWorld(session.profile.subject)) || userWorld(session.profile);
        world.customer = session.profile.name;
        world.expires = Date.now() + WORLD_TTL;
        if (worlds.size < 5000) worlds.set(session.worldId, world);
      }
      const persist = async () => {
        if (!session?.profile || !world) return;
        world.expires = Date.now() + WORLD_TTL;
        await saveWorld(session.profile.subject, world);
      };
      if (path === '/health' && req.method === 'GET') {
        let database = pool ? 'unreachable' : 'memory';
        let identityTable = false;
        let worldTable = false;
        if (pool) {
          try {
            await pool.query('SELECT 1');
            database = 'postgres';
            identityTable = await ensureIdentityTable();
            const { rows } = await pool.query<{ users: string | null; worlds: string | null }>(
              "SELECT to_regclass('barber.users')::text AS users, to_regclass('barber.worlds')::text AS worlds",
            );
            identityTable = identityTable && Boolean(rows[0]?.users);
            worldTable = Boolean(rows[0]?.worlds);
          } catch (error) {
            console.error('database ping failed', error instanceof Error ? error.message : 'unknown');
          }
        }
        return res.json({
          ok: true,
          oauth: OAUTH_ENABLED ? 'google' : 'disabled',
          persistence: database,
          identityTable,
          worldTable,
        });
      }
      if (path === '/catalog' && req.method === 'GET')
        return res.json({ shops, services, demo: true });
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
      if (!session || !world) throw new DomainError(401, 'Connectez-vous ou continuez en démo.');
      const w = world,
        role = session.role;
      if (path === '/state' && req.method === 'GET') {
        const page = Math.max(1, Number(req.query.page) || 1),
          limit = 20;
        const visible =
          role === 'barber'
            ? w.paid
              ? w.bookings.filter((b) => b.shopId === 'atelier')
              : []
            : w.bookings.filter((b) => b.customer === w.customer);
        return res.json({
          role,
          demo: !session.profile,
          provider: session.profile?.provider ?? null,
          profile: session.profile
            ? { name: session.profile.name, email: session.profile.email, picture: session.profile.picture }
            : null,
          name: role === 'barber' ? world.barberName : world.customer,
          paid: w.paid,
          stamps: stampBalance(w),
          referrals: w.referrals,
          referralAwarded: w.referralAwarded,
          inviteCode: `B-${w.id.slice(0, 8)}`,
          bookings: visible.slice((page - 1) * limit, page * limit),
          pagination: { page, limit, total: visible.length },
          events: role === 'barber' && w.paid ? w.events.slice(0, 10) : [],
        });
      }
      if (path === '/bookings' && req.method === 'POST') {
        if (role !== 'customer') throw new DomainError(403, 'Réservé aux clients.');
        const created = book(w, req.body);
        await persist();
        return res.status(201).json(created);
      }
      const match = path.match(/^\/bookings\/([a-z0-9-]+)\/(accept|complete|cancel|rate)$/);
      if (match && req.method === 'POST') {
        if (match[2] === 'rate') {
          if (role !== 'customer') throw new DomainError(403, 'Réservé au client de la séance.');
          const rated = rate(w, match[1], req.body.rating);
          await persist();
          return res.json(rated);
        }
        const changed = transition(w, role, match[1], match[2]);
        await persist();
        return res.json(changed);
      }
      if (path === '/demo/subscription' && req.method === 'POST') {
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
          throw new DomainError(501, 'Stockage Vercel Blob non configuré (BLOB_READ_WRITE_TOKEN manquant).');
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
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.API_PORT || 4000), '0.0.0.0');
}
if (!process.env.VERCEL) {
  bootstrap();
}
