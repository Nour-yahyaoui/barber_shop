import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { shops, services } from './catalog';
export class DomainError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export type Role = 'customer' | 'barber';
export type Booking = {
  id: string;
  shopId: string;
  /** Who booked it; stripped from responses, replaced by `mine`. */
  customerId?: string;
  /** True when the signed-in account is the customer of this row. */
  mine?: boolean;
  customer: string;
  service: string;
  date: string;
  time: string;
  minutes: number;
  price: number;
  status: 'pending' | 'accepted' | 'completed' | 'cancelled';
  rating?: number;
  paid: boolean;
  free: boolean;
};
export type Reward = { hash: string; expires: number; redeemed: boolean };
export type World = {
  id: string;
  expires: number;
  paid: boolean;
  /** Name shown for the signed-in customer (Google profile or demo identity). */
  customer: string;
  /** Name shown for the salon side. */
  barberName: string;
  stamps: number;
  bookings: Booking[];
  referrals: number;
  referralAwarded: boolean;
  rewards: Reward[];
  events: { id: string; label: string; at: string }[];
};
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export function makeWorld(): World {
  return {
    id: randomUUID(),
    expires: Date.now() + 86400000,
    paid: true,
    customer: 'Yassine',
    barberName: 'Karim',
    stamps: 4,
    referrals: 0,
    referralAwarded: false,
    rewards: [],
    events: [],
    bookings: [
      {
        id: randomUUID(),
        shopId: 'atelier',
        customer: 'Yassine',
        service: 'cut',
        date: today(),
        time: '11:00',
        minutes: 30,
        price: 25,
        status: 'completed',
        paid: true,
        free: false,
      },
      {
        id: randomUUID(),
        shopId: 'atelier',
        customer: 'Amine',
        service: 'combo',
        date: today(),
        time: '16:00',
        minutes: 50,
        price: 40,
        status: 'pending',
        paid: false,
        free: false,
      },
    ],
  };
}
function log(w: World, label: string) {
  w.events.unshift({ id: randomUUID(), label, at: new Date().toISOString() });
  w.events = w.events.slice(0, 50);
}
export function authorize(role: Role, wanted: Role, w: World, paid = false) {
  if (role !== wanted) throw new DomainError(403, 'Cette action est réservée à un autre rôle.');
  if (paid && !w.paid)
    throw new DomainError(402, 'Votre espace est verrouillé. Un abonnement actif est nécessaire.');
}
export function book(
  w: World,
  input: Record<string, unknown>,
  catalog: typeof shops = shops,
): Booking {
  const shop = catalog.find((s) => s.id === input.shopId),
    service = services.find((s) => s.id === input.service);
  if (
    !shop ||
    !service ||
    typeof input.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
    typeof input.time !== 'string' ||
    !/^\d{2}:\d{2}$/.test(input.time)
  )
    throw new DomainError(400, 'Choisissez un salon, un service et un créneau valide.');
  if (shop.id === 'atelier' && !w.paid)
    throw new DomainError(409, 'Ce salon ne prend pas de nouvelles réservations pour le moment.');
  const date = input.date,
    time = input.time;
  const dateValue = new Date(date + 'T12:00:00Z').getTime();
  if (
    !Number.isFinite(dateValue) ||
    new Date(dateValue).toISOString().slice(0, 10) !== date ||
    date < today() ||
    dateValue > Date.now() + 31 * 86400000
  )
    throw new DomainError(400, 'La réservation doit être dans les 30 prochains jours.');
  const [h, m] = time.split(':').map(Number),
    start = h * 60 + m;
  if (m % 30 !== 0 || m > 59 || start < 540 || start + service.minutes > 1200)
    throw new DomainError(400, 'Ce créneau est hors des horaires du salon.');
  const tunisTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Tunis',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  if (date === today() && time <= tunisTime)
    throw new DomainError(
      409,
      'Ce créneau est déjà passé. Choisissez demain ou un horaire plus tard.',
    );
  if (
    w.bookings.some(
      (b) =>
        b.shopId === shop.id &&
        b.date === date &&
        b.status !== 'cancelled' &&
        start < toMin(b.time) + b.minutes &&
        start + service.minutes > toMin(b.time),
    )
  )
    throw new DomainError(409, 'Ce créneau vient d’être réservé. Essayez un autre horaire.');
  if (
    w.bookings.filter(
      (b) => b.customer === w.customer && ['pending', 'accepted'].includes(b.status),
    ).length >= 3
  )
    throw new DomainError(409, 'Vous avez déjà trois rendez-vous en cours.');
  if (w.bookings.length >= 150)
    throw new DomainError(429, 'Limite de démonstration atteinte. Démarrez une nouvelle démo.');
  const b: Booking = {
    id: randomUUID(),
    shopId: shop.id,
    customer: w.customer,
    service: service.id,
    date,
    time,
    minutes: service.minutes,
    price: shop.price + service.extra,
    status: 'pending',
    paid: false,
    free: false,
  };
  w.bookings.unshift(b);
  log(w, 'Nouvelle réservation reçue');
  return b;
}
function toMin(t: string) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function transition(
  w: World,
  role: Role,
  id: string,
  action: string,
  options: { ownShopId?: string; mine?: (b: Booking) => boolean } = {},
) {
  const b = w.bookings.find((x) => x.id === id);
  if (!b) throw new DomainError(404, 'Rendez-vous introuvable.');
  if (action === 'cancel') {
    const ownsIt = role === 'customer' ? b.customer === w.customer : Boolean(options.mine?.(b));
    if (!ownsIt) throw new DomainError(403, 'Ce rendez-vous ne vous appartient pas.');
    if (!['pending', 'accepted'].includes(b.status))
      throw new DomainError(409, 'Ce rendez-vous ne peut plus être annulé.');
    b.status = 'cancelled';
  } else {
    authorize(role, 'barber', w, true);
    const ownShopId = options.ownShopId ?? 'atelier';
    if (b.shopId !== ownShopId)
      throw new DomainError(403, 'Ce rendez-vous appartient à un autre salon.');
    if (action === 'accept' && b.status === 'pending') b.status = 'accepted';
    else if (action === 'complete' && b.status === 'accepted') {
      b.status = 'completed';
      b.paid = true;
      if (b.customer === w.customer && !b.free) w.stamps++;
      log(w, 'Séance payée confirmée · tampon attribué une seule fois');
    } else
      throw new DomainError(
        409,
        'Cette action a déjà été effectuée ou la séance n’est pas acceptée.',
      );
  }
  return b;
}
export function rate(w: World, id: string, value: unknown) {
  const b = w.bookings.find((x) => x.id === id && x.customer === w.customer);
  if (!b) throw new DomainError(404, 'Séance introuvable.');
  if (b.status !== 'completed' || b.rating)
    throw new DomainError(409, 'Seule une séance terminée et non notée peut être évaluée.');
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 5)
    throw new DomainError(400, 'Choisissez une note entre 1 et 5.');
  b.rating = Number(value);
  return b;
}
export function referral(w: World, role: Role) {
  authorize(role, 'barber', w, true);
  if (w.referralAwarded) throw new DomainError(409, 'Ce premier parrainage a déjà été validé.');
  w.referralAwarded = true;
  w.referrals++;
  w.stamps++;
  log(w, 'Démo : première séance payée de Sami · +1 tampon pour Sami et Yassine');
  return { inviterStamps: w.stamps, friendStamps: 1 };
}
export function issueReward(w: World) {
  const used = w.rewards.filter((r) => r.redeemed).length;
  if (w.stamps - used * 9 < 9)
    throw new DomainError(409, 'Il vous faut encore des tampons pour débloquer votre coupe.');
  w.rewards = w.rewards.filter((r) => r.redeemed); // A new QR invalidates the previous unredeemed one.
  const token = randomBytes(32).toString('base64url');
  w.rewards.push({ hash: hash(token), expires: Date.now() + 120000, redeemed: false });
  return { token, expiresIn: 120 };
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export function redeem(w: World, role: Role, token: string) {
  authorize(role, 'barber', w, true);
  const reward = w.rewards.find((r) => r.hash === hash(token));
  if (!reward || reward.redeemed || reward.expires < Date.now())
    throw new DomainError(409, 'QR invalide, expiré ou déjà utilisé.');
  if (w.stamps - w.rewards.filter((r) => r.redeemed).length * 9 < 9)
    throw new DomainError(409, 'Solde insuffisant.');
  reward.redeemed = true;
  log(w, 'Coupe offerte utilisée · QR invalidé');
  return { redeemed: true };
}
export function stampBalance(w: World) {
  return w.stamps - w.rewards.filter((r) => r.redeemed).length * 9;
}
