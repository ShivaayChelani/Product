import { VendorSubscriptionStatus, PlanAudience, SubscriptionStatus, type VendorOffer, type Vendor } from '@prisma/client';

export interface VendorSubscriptionSnapshot {
  audience?: PlanAudience | null;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
}

export type VendorEligibilitySubject = Pick<
  Vendor,
  'status' | 'suspendedAt' | 'subscriptionStatus'
> & {
  hasLiveSubscription?: boolean;
  user?: {
    subscriptions?: VendorSubscriptionSnapshot[] | null;
  } | null;
};

export type OfferWithVendor = VendorOffer & {
  vendor?: Pick<Vendor, 'id' | 'businessName' | 'city' | 'state' | 'status' | 'suspendedAt' | 'latitude' | 'longitude' | 'subscriptionStatus'> & {
    hasLiveSubscription?: boolean;
    user?: {
      subscriptions?: VendorSubscriptionSnapshot[] | null;
    } | null;
  };
};

const LIVE_VENDOR_STATUS = 'APPROVED' as const;

export function vendorUserLiveSubscriptionsSelect(now = new Date()) {
  return {
    select: {
      subscriptions: {
        where: {
          audience: PlanAudience.VENDOR,
          status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING] },
          currentPeriodEnd: { gte: now },
        },
        select: {
          audience: true,
          status: true,
          currentPeriodEnd: true,
        },
        take: 1,
      },
    },
  };
}

export function hasVendorLiveSubscription(
  vendor: VendorEligibilitySubject | null | undefined,
  now = new Date(),
): boolean | undefined {
  if (!vendor) return undefined;
  if (typeof vendor.hasLiveSubscription === 'boolean') {
    return vendor.hasLiveSubscription;
  }
  const subscriptions = vendor.user?.subscriptions;
  if (!Array.isArray(subscriptions)) return undefined;
  return subscriptions.some(
    (sub) =>
      (sub.audience == null || sub.audience === PlanAudience.VENDOR) &&
      (sub.status === SubscriptionStatus.ACTIVE || sub.status === SubscriptionStatus.TRIALING) &&
      (sub.currentPeriodEnd == null || sub.currentPeriodEnd >= now),
  );
}

export function parseValidTillEnd(validTill: string | null | undefined): Date | null {
  if (!validTill?.trim()) return null;
  const end = new Date(validTill);
  if (Number.isNaN(end.getTime())) return null;
  end.setHours(23, 59, 59, 999);
  return end;
}

export function isVendorEligibleForPublicOffers(
  vendor: VendorEligibilitySubject | null | undefined,
  now = new Date(),
): boolean {
  if (!vendor) return false;
  if (vendor.status !== LIVE_VENDOR_STATUS) return false;
  if (vendor.suspendedAt != null) return false;
  const liveSubscription = hasVendorLiveSubscription(vendor, now);
  if (liveSubscription !== undefined) return liveSubscription;
  if (vendor.subscriptionStatus !== VendorSubscriptionStatus.ACTIVE) return false;
  return true;
}

export function isOfferWithinActiveWindow(
  offer: Pick<VendorOffer, 'startDate' | 'validTill'>,
  now = new Date(),
): boolean {
  if (offer.startDate && offer.startDate > now) return false;
  const end = parseValidTillEnd(offer.validTill);
  if (end && end < now) return false;
  return true;
}

export function hasOfferRedemptionsRemaining(
  offer: Pick<VendorOffer, 'maxRedemptions' | 'currentRedemptions'>,
): boolean {
  if (offer.maxRedemptions == null || offer.maxRedemptions <= 0) return true;
  return offer.currentRedemptions < offer.maxRedemptions;
}

export function isPublicVendorOfferEligible(
  offer: Pick<
    VendorOffer,
    | 'isActive'
    | 'isApproved'
    | 'startDate'
    | 'validTill'
    | 'maxRedemptions'
    | 'currentRedemptions'
  >,
  vendor: VendorEligibilitySubject | null | undefined,
  now = new Date(),
): boolean {
  if (!offer.isActive) return false;
  if (!offer.isApproved) return false;
  if (!isVendorEligibleForPublicOffers(vendor, now)) return false;
  if (!isOfferWithinActiveWindow(offer, now)) return false;
  if (!hasOfferRedemptionsRemaining(offer)) return false;
  return true;
}

export function remainingRedemptionCount(
  offer: Pick<VendorOffer, 'maxRedemptions' | 'currentRedemptions'>,
): number | null {
  if (offer.maxRedemptions == null || offer.maxRedemptions <= 0) return null;
  return Math.max(0, offer.maxRedemptions - offer.currentRedemptions);
}

export function publicVendorOffersWhere(now = new Date()) {
  return {
    isActive: true,
    isApproved: true,
    OR: [{ startDate: null }, { startDate: { lte: now } }],
    vendor: {
      status: LIVE_VENDOR_STATUS,
      suspendedAt: null,
      user: {
        subscriptions: {
          some: {
            audience: PlanAudience.VENDOR,
            status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING] },
            currentPeriodEnd: { gte: now },
          },
        },
      },
    },
  };
}

export function filterEligiblePublicOffers<T extends OfferWithVendor>(
  rows: T[],
  now = new Date(),
): T[] {
  return rows.filter(o => isPublicVendorOfferEligible(o, o.vendor, now));
}
