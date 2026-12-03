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
const worlds = new Map<string, World>();
const sessions = new Map<string, { worldId: string; role: Role; expires: number }>();
const attempts = new Map<string, { count: number; reset: number }>();
const accountUploads = new Map<string, { id: string; url: string; kind: 'logo' | 'work'; createdAt: string }[]>();
const MAX_UPLOADS_PER_ACCOUNT = 10;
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
      const session = token ? sessions.get(token) : undefined;
      const world =
        session && session.expires > Date.now() ? worlds.get(session.worldId) : undefined;
      if (path === '/health' && req.method === 'GET')
        return res.json({ ok: true, mode: 'isolated-demo', persistence: 'ephemeral' });
      if (path === '/catalog' && req.method === 'GET')
        return res.json({ shops, services, demo: true });
      if (path === '/auth/google')
        throw new DomainError(
          503,
          'La connexion Google sera disponible après configuration OAuth. Utilisez la démo sans compte.',
        );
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
            : w.bookings.filter((b) => b.customer === 'Yassine');
        return res.json({
          role,
          demo: true,
          name: role === 'barber' ? 'Karim' : 'Yassine',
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
        return res.status(201).json(book(w, req.body));
      }
      const match = path.match(/^\/bookings\/([a-z0-9-]+)\/(accept|complete|cancel|rate)$/);
      if (match && req.method === 'POST') {
        if (match[2] === 'rate') {
          if (role !== 'customer') throw new DomainError(403, 'Réservé au client de la séance.');
          return res.json(rate(w, match[1], req.body.rating));
        }
        return res.json(transition(w, role, match[1], match[2]));
      }
      if (path === '/demo/subscription' && req.method === 'POST') {
        if (role !== 'barber') throw new DomainError(403, 'Réservé à la démo barbier.');
        if (typeof req.body.paid !== 'boolean') throw new DomainError(400, 'État invalide.');
        w.paid = req.body.paid;
        return res.json({ paid: w.paid, demo: true });
      }
      if (path === '/demo/referral-completed' && req.method === 'POST')
        return res.json(referral(w, role));
      if (path === '/rewards/issue' && req.method === 'POST') {
        if (role !== 'customer') throw new DomainError(403, 'Réservé au client.');
        return res.json(issueReward(w));
      }
      if (path === '/rewards/redeem' && req.method === 'POST') {
        if (typeof req.body.token !== 'string' || req.body.token.length > 100)
          throw new DomainError(400, 'QR invalide.');
        return res.json(redeem(w, role, req.body.token));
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
