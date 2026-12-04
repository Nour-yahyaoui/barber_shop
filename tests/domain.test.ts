import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWorld,
  authorize,
  book,
  transition,
  rate,
  referral,
  issueReward,
  redeem,
  stampBalance,
  DomainError,
  today,
} from '../apps/api/src/domain';
const future = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const input = () => ({ shopId: 'atelier', service: 'cut', date: future(), time: '14:30' });
const rejects = (fn: () => unknown, status: number) =>
  assert.throws(fn, (e: unknown) => e instanceof DomainError && e.status === status);
test('server computes price and identity, ignores browser-supplied privileges', () => {
  const w = makeWorld();
  const b = book(w, {
    ...input(),
    price: 0,
    paid: true,
    customer: 'Attacker',
    free: true,
    status: 'completed',
  });
  assert.equal(b.price, 25);
  assert.equal(b.paid, false);
  assert.equal(b.customer, 'Yassine');
  assert.equal(b.free, false);
  assert.equal(b.status, 'pending');
  assert.equal(w.stamps, 4);
});
test('booking overlaps are rejected', () => {
  const w = makeWorld();
  book(w, input());
  rejects(() => book(w, input()), 409);
  rejects(() => book(w, { ...input(), service: 'combo', time: '14:00' }), 409);
});
test('unknown service or shop and invalid dates/times are rejected', () => {
  const w = makeWorld();
  for (const value of [
    { shopId: 'unknown' },
    { service: 'unknown' },
    { time: '28:00' },
    { time: '14:99' },
    { time: '14:01' },
    { date: '2026-02-30' },
    { date: '2020-01-01' },
  ])
    rejects(() => book(w, { ...input(), ...value }), 400);
});
test('stamp only follows accepted then paid completion, never a booking', () => {
  const w = makeWorld(),
    b = book(w, input());
  assert.equal(w.stamps, 4);
  rejects(() => transition(w, 'barber', b.id, 'complete'), 409);
  transition(w, 'barber', b.id, 'accept');
  assert.equal(w.stamps, 4);
  transition(w, 'barber', b.id, 'complete');
  assert.equal(w.stamps, 5);
  rejects(() => transition(w, 'barber', b.id, 'complete'), 409);
  assert.equal(w.stamps, 5);
});
test('customer cannot confirm payment or accept a booking', () => {
  const w = makeWorld(),
    b = book(w, input());
  rejects(() => transition(w, 'customer', b.id, 'accept'), 403);
  rejects(() => transition(w, 'customer', b.id, 'complete'), 403);
  assert.equal(w.stamps, 4);
});
test('barber cannot modify another tenant booking', () => {
  const w = makeWorld(),
    b = book(w, { ...input(), shopId: 'maison' });
  rejects(() => transition(w, 'barber', b.id, 'accept'), 403);
});
test('unpaid barber cannot confirm booking, award referral, or redeem reward', () => {
  const w = makeWorld(),
    b = book(w, input());
  w.paid = false;
  rejects(() => transition(w, 'barber', b.id, 'accept'), 402);
  rejects(() => referral(w, 'barber'), 402);
  rejects(() => redeem(w, 'barber', 'fake'), 402);
  rejects(() => authorize('barber', 'barber', w, true), 402);
});
test('cancel cannot award stamps, cannot cancel someone else booking', () => {
  const w = makeWorld(),
    b = book(w, input());
  transition(w, 'customer', b.id, 'cancel');
  rejects(() => transition(w, 'barber', b.id, 'complete'), 409);
  const others = w.bookings.find((x) => x.customer === 'Amine')!;
  rejects(() => transition(w, 'customer', others.id, 'cancel'), 403);
  assert.equal(w.stamps, 4);
});
test('review is limited to one completed owned session and score 1–5', () => {
  const w = makeWorld(),
    completed = w.bookings.find((b) => b.status === 'completed')!;
  rejects(() => rate(w, completed.id, 0), 400);
  rejects(() => rate(w, completed.id, 5.5), 400);
  rejects(() => rate(w, completed.id, '5'), 400);
  rate(w, completed.id, 4);
  rejects(() => rate(w, completed.id, 5), 409);
  const b = book(w, input());
  rejects(() => rate(w, b.id, 5), 409);
});
test('first referral gives one stamp to inviter and friend, repeat is rejected', () => {
  const w = makeWorld();
  rejects(() => referral(w, 'customer'), 403);
  const r = referral(w, 'barber');
  assert.equal(r.friendStamps, 1);
  assert.equal(r.inviterStamps, 5);
  rejects(() => referral(w, 'barber'), 409);
  assert.equal(w.stamps, 5);
});
test('under nine stamps cannot issue a reward', () => {
  rejects(() => issueReward(makeWorld()), 409);
});
test('reward token is hashed, expires, and can only be redeemed by the barber once', () => {
  const w = makeWorld();
  w.stamps = 9;
  const { token } = issueReward(w);
  assert.notEqual(w.rewards[0].hash, token);
  rejects(() => redeem(w, 'customer', token), 403);
  rejects(() => redeem(w, 'barber', 'modified'), 409);
  redeem(w, 'barber', token);
  assert.equal(stampBalance(w), 0);
  rejects(() => redeem(w, 'barber', token), 409);
  assert.equal(stampBalance(w), 0);
});
test('expired and replaced tokens cannot be redeemed', () => {
  const w = makeWorld();
  w.stamps = 9;
  const first = issueReward(w);
  w.rewards[0].expires = Date.now() - 1;
  rejects(() => redeem(w, 'barber', first.token), 409);
  const second = issueReward(w);
  rejects(() => redeem(w, 'barber', first.token), 409);
  redeem(w, 'barber', second.token);
});
test('reward belongs to a single isolated demo world', () => {
  const a = makeWorld(),
    b = makeWorld();
  a.stamps = b.stamps = 9;
  const r = issueReward(a);
  rejects(() => redeem(b, 'barber', r.token), 409);
  assert.equal(stampBalance(b), 9);
});
test('loyalty repeats after every nine qualifying stamps; free reward adds none', () => {
  const w = makeWorld();
  w.stamps = 18;
  redeem(w, 'barber', issueReward(w).token);
  assert.equal(stampBalance(w), 9);
  redeem(w, 'barber', issueReward(w).token);
  assert.equal(stampBalance(w), 0);
  rejects(() => issueReward(w), 409);
  assert.equal(w.stamps, 18);
});
test('Tunis date uses ISO calendar representation', () =>
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/));

test('an unpaid shop cannot receive new customer bookings', () => {
  const w = makeWorld();
  w.paid = false;
  rejects(() => book(w, input()), 409);
});

test('a barber books a session like any client, in their own salon too', () => {
  const w = makeWorld();
  const created = book(w, input());
  assert.equal(created.customer, w.customer);
  assert.equal(created.status, 'pending');
  // Same account, salon hat on: it appears in the agenda it manages.
  const seen = transition(w, 'barber', created.id, 'accept', { ownShopId: 'atelier' });
  assert.equal(seen.status, 'accepted');
  const cancelled = transition(w, 'barber', created.id, 'cancel', {
    mine: (b) => b.id === created.id,
  });
  assert.equal(cancelled.status, 'cancelled');
});

test('a salon accepting another salon booking is still refused', () => {
  const w = makeWorld();
  const created = book(w, input());
  rejects(
    () => transition(w, 'barber', created.id, 'accept', { ownShopId: 'some-other-shop' }),
    403,
  );
});

test('a barber cannot cancel a session that is not theirs', () => {
  const w = makeWorld();
  const other = w.bookings.find((b) => b.customer === 'Amine');
  assert.ok(other);
  rejects(() => transition(w, 'barber', other!.id, 'cancel', { mine: () => false }), 403);
});
