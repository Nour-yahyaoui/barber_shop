export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers:
        body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Barber-Client': 'web' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok)
      throw new ApiError(data.message || 'Le service est momentanément indisponible.', res.status);
    return data as T;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError')
      throw new Error('Le salon se réveille… Réessayez dans un instant.');
    throw e;
  } finally {
    clearTimeout(timeout);
  }
}
export type Shop = {
  id: string;
  slug: string;
  name: string;
  area: string;
  address: string;
  rating: number;
  reviews: number;
  price?: number; // kept in the database, never sent to the browser
  minutes: number;
  category: string;
  image: string;
  tagline: string;
  next: string;
};
export type Booking = {
  id: string;
  shopId: string;
  customer: string;
  /** True when the signed-in account booked this session itself. */
  mine?: boolean;
  service: string;
  date: string;
  time: string;
  minutes: number;
  price?: number; // kept in the database, never sent to the browser
  status: string;
  rating?: number;
  paid: boolean;
  free: boolean;
};
export type Plan = {
  id: 'month' | 'quarter' | 'year';
  label: string;
  days: number;
  millimes: number;
};
export type Subscription = {
  status: 'trial' | 'active' | 'expired';
  until: string | null;
  daysLeft: number;
  active: boolean;
};
export type PaymentDetails = {
  d17Number: string;
  rib: string;
  accountName: string;
  note: string;
};
export type PaymentRequest = {
  id: string;
  shopId: string;
  shopName: string;
  plan: Plan['id'];
  method: 'd17' | 'cash';
  amount: number;
  note: string | null;
  receiptId: string | null;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  ownerName: string;
  ownerEmail: string | null;
};
export type PaymentsPanel = {
  subscription: Subscription;
  plans: Plan[];
  details: PaymentDetails;
  requests: PaymentRequest[];
  pending: boolean;
};
export type AdminOverview = {
  admin: { email: string; name: string };
  status: string;
  requests: PaymentRequest[];
  stats: { pending: number; approved: number; collected: number };
  details: PaymentDetails;
  receiptStorage: 'blob' | 'postgres';
};
export type State = {
  role: 'customer' | 'barber';
  demo: boolean;
  provider?: string | null;
  profile?: { name: string; email: string; picture: string } | null;
  shop?: {
    id: string;
    slug: string;
    name: string;
    address: string;
    area: string;
    role?: 'owner' | 'staff';
    team?: { name: string; email: string | null; role: string }[];
  } | null;
  name: string;
  paid: boolean;
  admin?: boolean;
  subscription?: Subscription | null;
  pendingPayment?: boolean;
  paymentDetails?: PaymentDetails | null;
  stamps: number;
  referrals: number;
  referralAwarded: boolean;
  inviteCode: string;
  bookings: Booking[];
  pagination: { page: number; limit: number; total: number };
  events: { id: string; label: string; at: string }[];
};
