import { describe, expect, it } from 'vitest';
import { PlanAudience, SubscriptionStatus, VendorSubscriptionStatus } from '@prisma/client';
import {
  filterEligiblePublicOffers,
  isPublicVendorOfferEligible,
  isVendorEligibleForPublicOffers,
} from '../modules/rewards/offer-eligibility';

const makeOffer = (overrides: Partial<Parameters<typeof isPublicVendorOfferEligible>[0]> = {}) => ({
  isActive: true,
  isApproved: true,
  startDate: new Date('2026-12-01T00:00:00.000Z'),
  validTill: '2026-12-25',
  maxRedemptions: null,
  currentRedemptions: 0,
  ...overrides,
});

describe('vendor offer public eligibility', () => {
  it('allows trialing or synced UserSubscription vendors even when denormalized subscriptionStatus is NONE', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    expect(
      isVendorEligibleForPublicOffers(
        {
          status: 'APPROVED',
          suspendedAt: null,
          subscriptionStatus: VendorSubscriptionStatus.NONE,
          user: {
            subscriptions: [
              {
                audience: PlanAudience.VENDOR,
                status: SubscriptionStatus.TRIALING,
                currentPeriodEnd: new Date('2026-12-30T00:00:00.000Z'),
              },
            ],
          },
        },
        now,
      ),
    ).toBe(true);
  });

  it('rejects denormalized ACTIVE vendors when live UserSubscription rows are missing or expired', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    expect(
      isVendorEligibleForPublicOffers(
        {
          status: 'APPROVED',
          suspendedAt: null,
          subscriptionStatus: VendorSubscriptionStatus.ACTIVE,
          user: { subscriptions: [] },
        },
        now,
      ),
    ).toBe(false);

    expect(
      isVendorEligibleForPublicOffers(
        {
          status: 'APPROVED',
          suspendedAt: null,
          subscriptionStatus: VendorSubscriptionStatus.ACTIVE,
          user: {
            subscriptions: [
              {
                audience: PlanAudience.VENDOR,
                status: SubscriptionStatus.ACTIVE,
                currentPeriodEnd: new Date('2026-12-19T00:00:00.000Z'),
              },
            ],
          },
        },
        now,
      ),
    ).toBe(false);
  });

  it('preserves fallback eligibility when only vendor summary fields are selected', () => {
    expect(
      isPublicVendorOfferEligible(
        makeOffer(),
        {
          status: 'APPROVED',
          suspendedAt: null,
          subscriptionStatus: VendorSubscriptionStatus.ACTIVE,
        },
        new Date('2026-12-20T12:00:00.000Z'),
      ),
    ).toBe(true);

    expect(
      isPublicVendorOfferEligible(
        makeOffer(),
        {
          status: 'APPROVED',
          suspendedAt: null,
          subscriptionStatus: VendorSubscriptionStatus.NONE,
        },
        new Date('2026-12-20T12:00:00.000Z'),
      ),
    ).toBe(false);
  });

  it('keeps offers valid through the end of their validTill day and filters out exhausted/suspended offers', () => {
    const now = new Date(2026, 11, 20, 18, 30, 0);
    const liveRow: any = {
      ...makeOffer({ validTill: '2026-12-20' }),
      id: 'offer-live',
      vendor: {
        id: 'v-1',
        businessName: 'Cafe Panagar',
        city: 'Jabalpur',
        state: 'Madhya Pradesh',
        status: 'APPROVED',
        suspendedAt: null,
        latitude: 23.29,
        longitude: 80.0,
        subscriptionStatus: VendorSubscriptionStatus.NONE,
        user: {
          subscriptions: [
            {
              audience: PlanAudience.VENDOR,
              status: SubscriptionStatus.ACTIVE,
              currentPeriodEnd: new Date(2026, 11, 31, 23, 59, 59),
            },
          ],
        },
      },
    };
    const suspendedRow: any = {
      ...liveRow,
      id: 'offer-suspended',
      vendor: { ...liveRow.vendor, suspendedAt: new Date(2026, 11, 19) },
    };
    const expiredRow: any = {
      ...liveRow,
      id: 'offer-expired',
      validTill: '2026-12-19',
    };

    const result = filterEligiblePublicOffers([liveRow, suspendedRow, expiredRow], now);
    expect(result.map((r) => r.id)).toEqual(['offer-live']);
  });
});
