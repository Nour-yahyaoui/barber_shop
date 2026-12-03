import assert from 'node:assert/strict';
const base = process.env.TEST_ORIGIN || 'http://127.0.0.1:3000';
let cookie = '';
async function request(path, body, options = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'X-Barber-Client': 'web' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...options,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: response.status, data: await response.json(), headers: response.headers };
}
const ensure = async (path, body, status = 200) => {
  const result = await request(path, body);
  assert.equal(result.status, status, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
};
await ensure('/state', undefined, 401);
const crossSite = await request(
  '/auth/demo',
  { role: 'customer' },
  { 'Sec-Fetch-Site': 'cross-site' },
);
assert.equal(crossSite.status, 403);
await ensure('/auth/google', undefined, 503);
await ensure('/auth/demo', { role: 'superadmin' }, 400);
await ensure('/auth/demo', { role: 'customer' });
const mine = cookie;
const initial = await ensure('/state');
assert.equal(initial.stamps, 4);
await ensure('/rewards/issue', {}, 409);
const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const booking = await ensure(
  '/bookings',
  { shopId: 'atelier', service: 'cut', date, time: '09:00', price: 0, status: 'completed' },
  201,
);
assert.equal(booking.price, 25);
assert.equal(booking.status, 'pending');
await ensure(`/bookings/${booking.id}/complete`, {}, 403);
await ensure('/auth/demo', { role: 'barber' });
await ensure('/demo/subscription', { paid: false });
const locked = await ensure('/state');
assert.equal(locked.bookings.length, 0);
assert.equal(locked.events.length, 0);
await ensure(`/bookings/${booking.id}/accept`, {}, 402);
await ensure('/demo/referral-completed', {}, 402);
await ensure('/demo/subscription', { paid: true });
await ensure(`/bookings/${booking.id}/accept`, {});
await ensure(`/bookings/${booking.id}/complete`, {});
await ensure(`/bookings/${booking.id}/complete`, {}, 409);
await ensure('/demo/referral-completed', {});
await ensure('/demo/referral-completed', {}, 409);
assert.equal((await ensure('/state')).stamps, 6);
for (const time of ['10:00', '11:00', '12:00']) {
  await ensure('/auth/demo', { role: 'customer' });
  const b = await ensure('/bookings', { shopId: 'atelier', service: 'cut', date, time }, 201);
  await ensure('/auth/demo', { role: 'barber' });
  await ensure(`/bookings/${b.id}/accept`, {});
  await ensure(`/bookings/${b.id}/complete`, {});
}
await ensure('/auth/demo', { role: 'customer' });
assert.equal((await ensure('/state')).stamps, 9);
const reward = await ensure('/rewards/issue', {});
assert.match(reward.token, /^[A-Za-z0-9_-]{43}$/);
await ensure('/rewards/redeem', { token: reward.token }, 403);
const mainCookie = cookie;
cookie = '';
await ensure('/auth/demo', { role: 'barber' });
await ensure('/rewards/redeem', { token: reward.token }, 409);
assert.equal((await ensure('/state')).stamps, 4);
cookie = mainCookie;
await ensure('/auth/demo', { role: 'barber' });
await ensure('/rewards/redeem', { token: reward.token });
await ensure('/rewards/redeem', { token: reward.token }, 409);
assert.equal((await ensure('/state')).stamps, 0);
const legacyCookie = mine;
cookie = legacyCookie;
await ensure('/state', undefined, 401);
console.log(
  'PASS: HTTP auth, CSRF, isolated worlds, role/subscription checks, price tampering, booking completion, duplicate protection, referral credit, reward issuance, cross-world rejection, one-time redemption, session rotation',
);
