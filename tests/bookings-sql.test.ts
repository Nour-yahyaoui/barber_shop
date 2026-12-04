import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  type Db,
  createShop,
  ensureSchema,
  addMemberByEmail,
  findOwnedShop,
  findShopByOwner,
  listShops,
  listTeam,
  saveBooking,
  loadBookings,
  loadShopBookings,
  loadShopBookingsById,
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

test('an owner can create a salon and it is linked to them', async () => {
  const { db, customerId } = await seed();
  const shop = await createShop(db, customerId, {
    id: randomUUID(),
    name: 'Barbier de la Médina',
    address: '4 rue Sidi Boumendil, Tunis',
    area: 'Centre-ville',
  });

  assert.equal(shop.name, 'Barbier de la Médina');
  assert.equal(shop.slug, 'barbier-de-la-medina');
  assert.equal(shop.area, 'Centre-ville');

  const owned = await findShopByOwner(db, customerId);
  assert.equal(owned?.id, shop.id);

  const all = (await listShops(db)).map((row) => row.slug);
  assert.ok(all.includes('barbier-de-la-medina'));
});

test('a salon created from the dashboard can be booked', async () => {
  const { db, customerId } = await seed();
  const shop = await createShop(db, customerId, {
    id: randomUUID(),
    name: 'Le Barbier du Lac',
    address: '2 rue du Lac, Tunis',
    area: 'Les Berges du Lac',
  });

  const bookingId = randomUUID();
  await saveBookings(db, customerId, [
    booking({ id: bookingId, shopId: shop.id, date: '2026-12-07', time: '10:00' }),
  ]);

  const [stored] = await loadBookings(db, customerId);
  assert.equal(stored.id, bookingId);
  assert.equal(stored.shopId, shop.id, 'the salon uuid is kept as the booking shop');

  const agenda = await loadShopBookingsById(db, shop.id);
  assert.equal(agenda.length, 1);
  assert.equal(agenda[0].shopId, shop.id);
});

test('two owners cannot grab the same salon slug', async () => {
  const { db, customerId } = await seed();
  const other = await upsertUser(db, randomUUID(), 'google-second', 'Sami');
  assert.ok(other);
  const first = await createShop(db, customerId, {
    id: randomUUID(),
    name: 'Maison Chic',
    address: '1 avenue de Paris, Tunis',
    area: 'Tunis',
  });
  const second = await createShop(db, other, {
    id: randomUUID(),
    name: 'Maison Chic',
    address: '9 rue de Rome, Tunis',
    area: 'Tunis',
  });
  assert.equal(first.slug, 'maison-chic');
  assert.equal(second.slug, 'maison-chic-2');
});

test('a colleague added by email shares the agenda and keeps their own client space', async () => {
  const { db, customerId } = await seed();
  const shop = await createShop(db, customerId, {
    id: randomUUID(),
    name: 'Salon Deux Mains',
    address: '9 avenue de la Liberté, Tunis',
    area: 'Tunis',
  });
  const colleague = await upsertUser(
    db,
    randomUUID(),
    'google-colleague',
    'Sami Colleague',
    'Sami@Example.TN',
  );
  assert.ok(colleague);

  assert.equal(await addMemberByEmail(db, shop.id, 'sami@example.tn'), 'added');
  assert.equal(await addMemberByEmail(db, shop.id, 'sami@example.tn'), 'already');
  assert.equal(await addMemberByEmail(db, shop.id, 'nobody@example.tn'), 'unknown');

  // Both hats for the colleague: they work here, and they can book here.
  const theirShop = await findShopByOwner(db, colleague!);
  assert.equal(theirShop?.id, shop.id);
  assert.equal(theirShop?.member_role, 'staff');
  // Only the owner can open a second salon.
  assert.equal(await findOwnedShop(db, colleague!), null);
  assert.equal((await findOwnedShop(db, customerId))?.id, shop.id);

  const team = await listTeam(db, shop.id);
  assert.deepEqual(
    team.map((m) => `${m.name}:${m.role}`),
    ['Amine Test:owner', 'Sami Colleague:staff'],
  );

  // The colleague books a session at their own salon.
  const own = booking({ shopId: shop.id, customer: 'Sami Colleague', status: 'pending' });
  await saveBooking(db, colleague!, own);
  const agenda = await loadShopBookingsById(db, shop.id);
  assert.equal(agenda.length, 1);
  assert.equal(agenda[0].customerId, colleague);
  assert.equal(agenda[0].shopId, shop.id);
});

test('saving one booking leaves the rest of the agenda intact', async () => {
  const { db, customerId } = await seed();
  const first = booking({ id: randomUUID(), date: '2026-12-06' });
  const second = booking({ id: randomUUID(), date: '2026-12-08' });
  await saveBooking(db, customerId, first);
  await saveBooking(db, customerId, second);
  const stored = await loadBookings(db, customerId);
  assert.equal(stored.length, 2);
  assert.deepEqual(
    stored.map((b) => b.date).sort(),
    ['2026-12-06', '2026-12-08'],
  );
});
