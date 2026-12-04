import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  PLANS,
  PLAN_IDS,
  RECEIPT_TTL_DAYS,
  TRIAL_DAYS,
  extendSubscription,
  formatMillimes,
  isMethod,
  isPlan,
  receiptExpiry,
  subscriptionFrom,
} from '../apps/api/src/payments';
import {
  type Db,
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
  upsertUser,
} from '../apps/api/src/store';

const DAY = 86_400_000;

function adapter(db: PGlite): Db {
  return {
    query: (sql, params) => db.query(sql, params as unknown[]) as never,
    transaction: (fn) =>
      db.transaction((tx) => fn((sql, params) => tx.query(sql, params as unknown[]) as never)),
  };
}

test('plans are ordered, priced in millimes and online-only', () => {
  assert.deepEqual(PLAN_IDS, ['month', 'quarter', 'year']);
  assert.ok(PLANS.month.millimes < PLANS.quarter.millimes);
  assert.ok(PLANS.quarter.millimes < PLANS.year.millimes);
  assert.equal(PLANS.month.days, 30);
  assert.equal(PLANS.year.days, 365);
  assert.equal(formatMillimes(PLANS.month.millimes), '29 TND');
  assert.equal(formatMillimes(249000), '249 TND');
});

test('plan and method validation rejects anything else', () => {
  assert.ok(isPlan('quarter'));
  assert.equal(isPlan('week'), false);
  assert.equal(isPlan(undefined), false);
  assert.ok(isMethod('d17'));
  assert.ok(isMethod('cash'));
  assert.equal(isMethod('cheque'), false);
});

test('a subscription reads as active, expiring or expired', () => {
  const now = Date.parse('2026-12-03T10:00:00.000Z');
  const active = subscriptionFrom(new Date(now + 10 * DAY).toISOString(), now);
  assert.equal(active.active, true);
  assert.equal(active.daysLeft, 10);

  const ended = subscriptionFrom(new Date(now - DAY).toISOString(), now);
  assert.equal(ended.active, false);
  assert.equal(ended.daysLeft, 0);
  assert.equal(ended.status, 'expired');

  assert.equal(subscriptionFrom(null, now).active, false);
  assert.equal(subscriptionFrom('nonsense', now).active, false);
});

test('paying early adds the days instead of restarting them', () => {
  const now = Date.parse('2026-12-03T10:00:00.000Z');
  const remaining = new Date(now + 5 * DAY).toISOString();
  const extended = extendSubscription(remaining, PLANS.month.days, now);
  assert.equal(extended.getTime(), now + 35 * DAY);

  const lapsed = extendSubscription(new Date(now - 30 * DAY), PLANS.month.days, now);
  assert.equal(lapsed.getTime(), now + 30 * DAY);
});

test('receipts live exactly three months', () => {
  const createdAt = new Date('2026-12-03T10:00:00.000Z');
  assert.equal(receiptExpiry(createdAt).getTime(), createdAt.getTime() + RECEIPT_TTL_DAYS * DAY);
  assert.equal(RECEIPT_TTL_DAYS, 90);
  assert.equal(TRIAL_DAYS, 14);
});

async function seedShop() {
  const pg = new PGlite();
  const db = adapter(pg);
  await ensureSchema(db);
  const userId = await upsertUser(db, randomUUID(), 'google-owner', 'Salon Owner');
  assert.ok(userId);
  const shop = await createShop(db, userId, {
    id: randomUUID(),
    name: 'Salon Test',
    area: 'Tunis',
    address: '12 rue de la Paix',
  });
  return { db, userId, shop };
}

test('a new salon starts with a trial subscription', async () => {
  const { db, shop } = await seedShop();
  const until = await shopSubscription(db, shop.id);
  const sub = subscriptionFrom(until ?? null);
  assert.equal(sub.active, true);
  assert.ok(sub.daysLeft >= TRIAL_DAYS - 1 && sub.daysLeft <= TRIAL_DAYS);
});

test('one pending request per salon, and a decision lands once', async () => {
  const { db, userId, shop } = await seedShop();
  const id = randomUUID();
  await createPaymentRequest(db, {
    id,
    shopId: shop.id,
    userId,
    plan: 'month',
    method: 'cash',
    amountMillimes: PLANS.month.millimes,
    note: 'espèces en main',
    receiptId: null,
  });
  assert.equal(await hasPendingRequest(db, shop.id), true);
  assert.equal((await listShopRequests(db, shop.id)).length, 1);
  assert.equal((await listAdminRequests(db, 'pending')).length, 1);

  const before = subscriptionFrom(await shopSubscription(db, shop.id)).until;
  const first = await decideRequest(db, id, 'approved', 'encaissé');
  assert.equal(first?.shopId, shop.id);
  const after = subscriptionFrom(await shopSubscription(db, shop.id));
  assert.ok(after.until && before && Date.parse(after.until) > Date.parse(before));
  assert.ok(after.daysLeft >= PLANS.month.days);

  // a second click cannot extend twice
  assert.equal(await decideRequest(db, id, 'approved', null), null);
  assert.equal(await hasPendingRequest(db, shop.id), false);
  const decided = await listShopRequests(db, shop.id);
  assert.equal(decided[0].status, 'approved');
  assert.equal(decided[0].adminNote, 'encaissé');
});

test('a rejected request never touches the subscription', async () => {
  const { db, userId, shop } = await seedShop();
  const before = subscriptionFrom(await shopSubscription(db, shop.id)).until;
  const id = randomUUID();
  await createPaymentRequest(db, {
    id,
    shopId: shop.id,
    userId,
    plan: 'year',
    method: 'd17',
    amountMillimes: PLANS.year.millimes,
    note: null,
    receiptId: null,
  });
  await decideRequest(db, id, 'rejected', 'capture illisible');
  const after = subscriptionFrom(await shopSubscription(db, shop.id));
  assert.equal(after.until, before);
  assert.equal((await listAdminRequests(db, 'rejected'))[0].status, 'rejected');
});

test('a receipt round-trips as bytes and can be purged', async () => {
  const { db, userId, shop } = await seedShop();
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const id = randomUUID();
  await createReceipt(db, {
    id,
    shopId: shop.id,
    userId,
    mime: 'image/jpeg',
    bytes: bytes.length,
    storage: 'db',
    url: null,
    data: bytes,
  });
  const stored = await getReceipt(db, id);
  assert.ok(stored);
  assert.equal(stored?.mime, 'image/jpeg');
  assert.equal(Buffer.from(stored!.data as Uint8Array).length, bytes.length);

  const expired = await expiredReceipts(db, 0);
  assert.ok(expired.some((row) => row.id === id));
  assert.equal((await expiredReceipts(db, RECEIPT_TTL_DAYS)).length, 0);
  await deleteReceipts(
    db,
    expired.map((row) => row.id),
  );
  assert.equal(await getReceipt(db, id), null);
});

test('payment coordinates are settings, not code', async () => {
  const { db } = await seedShop();
  assert.deepEqual(await getSettings(db), {});
  await setSettings(db, { d17_number: '12345678', rib: '12006000000000000001' });
  await setSettings(db, { d17_number: '87654321' });
  assert.deepEqual(await getSettings(db), {
    d17_number: '87654321',
    rib: '12006000000000000001',
  });
});
