import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  type Db,
  ensureSchema,
  loadBookings,
  loadShopBookings,
  saveBookings,
  upsertUser,
} from '../apps/api/src/store';
import type { Booking } from '../apps/api/src/domain';

function adapter(db: PGlite): Db {
  return {
    query: (sql, params) => db.query(sql, params as unknown[]) as never,
    transaction: (fn) =>
      db.transaction((tx) => fn((sql, params) => tx.query(sql, params as unknown[]) as never)),
  };
}

async function seed() {
  const pg = new PGlite();
  const db = adapter(pg);
  await ensureSchema(db);
  const customerId = await upsertUser(db, randomUUID(), 'google-abc', 'Amine Test');
  assert.ok(customerId, 'user id returned');
  return { db, customerId };
}

function booking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: randomUUID(),
    shopId: 'atelier',
    customer: 'Amine Test',
    service: 'combo',
    date: '2026-12-05',
    time: '11:00',
    minutes: 50,
    price: 40,
    status: 'pending',
    paid: false,
    free: false,
    ...overrides,
  };
}

test('the runtime schema is idempotent', async () => {
  const { db } = await seed();
  await ensureSchema(db);
  const rows = await loadBookings(db, await upsertUser(db, randomUUID(), 'google-abc', 'Amine Test'));
  assert.deepEqual(rows, []);
});

test('a booking round-trips through barber.bookings', async () => {
  const { db, customerId } = await seed();
  const created = booking();
  await saveBookings(db, customerId, [created]);

  const [stored] = await loadBookings(db, customerId);
  assert.equal(stored.id, created.id);
  assert.equal(stored.shopId, 'atelier');
  assert.equal(stored.service, 'combo');
  assert.equal(stored.date, '2026-12-05');
  assert.equal(stored.time, '11:00');
  assert.equal(stored.minutes, 50);
  assert.equal(stored.price, 40);
  assert.equal(stored.status, 'pending');
});

test('a status change is persisted, not duplicated', async () => {
  const { db, customerId } = await seed();
  const created = booking();
  await saveBookings(db, customerId, [created]);
  await saveBookings(db, customerId, [{ ...created, status: 'completed', paid: true }]);

  const rows = await loadBookings(db, customerId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'completed');
  assert.equal(rows[0].paid, true);
});

test('a dropped booking leaves the table', async () => {
  const { db, customerId } = await seed();
  const kept = booking();
  const dropped = booking({ time: '16:00' });
  await saveBookings(db, customerId, [kept, dropped]);
  await saveBookings(db, customerId, [kept]);

  const rows = await loadBookings(db, customerId);
  assert.deepEqual(
    rows.map((row) => row.id),
    [kept.id],
  );
});

test('the barber agenda sees every customer of the shop', async () => {
  const { db, customerId } = await seed();
  const otherId = await upsertUser(db, randomUUID(), 'google-xyz', 'Sami');
  assert.ok(otherId);
  await saveBookings(db, customerId, [booking({ shopId: 'atelier' })]);
  await saveBookings(db, otherId, [
    booking({ shopId: 'atelier', time: '15:00' }),
    booking({ shopId: 'maison', time: '17:00' }),
  ]);

  const agenda = await loadShopBookings(db, 'atelier');
  assert.equal(agenda.length, 2);
  assert.deepEqual(agenda.map((row) => row.customer).sort(), ['Amine Test', 'Sami']);
});
