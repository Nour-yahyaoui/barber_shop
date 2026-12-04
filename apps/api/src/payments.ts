/**
 * Salon subscriptions: plans, status and receipt retention.
 * Pure functions only — the SQL lives in store.ts, the routes in main.ts.
 */

export type PlanId = 'month' | 'quarter' | 'year';
export type PaymentMethod = 'd17' | 'cash';
export type RequestStatus = 'pending' | 'approved' | 'rejected';

export type Plan = { id: PlanId; label: string; days: number; millimes: number };

/** Amounts are stored in millimes so no float ever touches money. */
export const PLANS: Record<PlanId, Plan> = {
  month: { id: 'month', label: '1 mois', days: 30, millimes: 29000 },
  quarter: { id: 'quarter', label: '3 mois', days: 90, millimes: 79000 },
  year: { id: 'year', label: '12 mois', days: 365, millimes: 249000 },
};

export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

export const isPlan = (value: unknown): value is PlanId =>
  typeof value === 'string' && PLAN_IDS.includes(value as PlanId);

export const isMethod = (value: unknown): value is PaymentMethod =>
  value === 'd17' || value === 'cash';

export const REQUEST_STATUS_TO_CODE: Record<RequestStatus, number> = {
  pending: 0,
  approved: 1,
  rejected: 2,
};
export const CODE_TO_REQUEST_STATUS: Record<number, RequestStatus> = {
  0: 'pending',
  1: 'approved',
  2: 'rejected',
};

/** A receipt image is kept for three months, then thrown away for good. */
export const RECEIPT_TTL_DAYS = 90;
export const TRIAL_DAYS = 14;
export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;
export const RECEIPT_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type SubscriptionStatus = 'trial' | 'active' | 'expired';

export type Subscription = {
  status: SubscriptionStatus;
  until: string | null;
  daysLeft: number;
  /** True while the salon may accept bookings and use its agenda. */
  active: boolean;
};

const DAY = 86_400_000;

/** Read a `subscribed_until` value into something the UI can trust. */
export function subscriptionFrom(until: Date | string | null, now = Date.now()): Subscription {
  if (!until) return { status: 'expired', until: null, daysLeft: 0, active: false };
  const at = (until instanceof Date ? until : new Date(until)).getTime();
  if (!Number.isFinite(at)) return { status: 'expired', until: null, daysLeft: 0, active: false };
  const daysLeft = Math.max(0, Math.ceil((at - now) / DAY));
  return {
    status: daysLeft > 0 ? 'active' : 'expired',
    until: new Date(at).toISOString(),
    daysLeft,
    active: daysLeft > 0,
  };
}

/**
 * Extend a running subscription instead of cutting it short: paying a week
 * before the end keeps the remaining days and adds the new ones.
 */
export function extendSubscription(
  until: Date | string | null,
  days: number,
  now = Date.now(),
): Date {
  const current = until ? new Date(until).getTime() : 0;
  const base = Number.isFinite(current) && current > now ? current : now;
  return new Date(base + days * DAY);
}

export function trialUntil(now = Date.now()): Date {
  return new Date(now + TRIAL_DAYS * DAY);
}

/** The date after which a receipt is deleted. */
export function receiptExpiry(createdAt: Date | string, days = RECEIPT_TTL_DAYS): Date {
  const at = createdAt instanceof Date ? createdAt : new Date(createdAt);
  return new Date(at.getTime() + days * DAY);
}

export const formatMillimes = (millimes: number): string => `${Math.round(millimes / 1000)} TND`;
