import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const {
  prismaMock,
  readinessState,
  cacheMock,
  couponsMock,
  plansMock,
} = vi.hoisted(() => ({
  prismaMock: {
    user: { findMany: vi.fn(), findUnique: vi.fn() },
    vendor: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    place: { findMany: vi.fn() },
    redemption: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
    wallet: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    walletTransaction: { create: vi.fn() },
    userSubscription: { updateMany: vi.fn(), create: vi.fn() },
    paymentTransaction: { create: vi.fn() },
    couponRedemption: { create: vi.fn() },
    coupon: { findUnique: vi.fn(), updateMany: vi.fn() },
    creatorProfile: { updateMany: vi.fn() },
    invoice: { findUnique: vi.fn(), create: vi.fn() },
    auditLog: { findMany: vi.fn() },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  },
  readinessState: {
    shuttingDown: false,
    dbReady: true,
  },
  cacheMock: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  },
  couponsMock: {
    validate: vi.fn(),
  },
  plansMock: {
    getById: vi.fn(),
  },
}));

vi.mock('../config/database', () => ({
  prisma: prismaMock,
  isDatabaseShuttingDown: vi.fn(() => readinessState.shuttingDown),
  checkDatabaseReadiness: vi.fn(async () => ({ ready: readinessState.dbReady, latencyMs: 3 })),
}));
vi.mock('../config/redis', () => ({
  getRedisClient: vi.fn(() => null),
}));
vi.mock('../config/cache', () => ({
  cache: cacheMock,
  cacheKey: (...parts: string[]) => parts.join(':'),
}));
vi.mock('../modules/monetization/coupons.service', () => ({ couponsService: couponsMock }));
vi.mock('../modules/monetization/plans.service', () => ({ plansService: plansMock }));
vi.mock('../modules/monetization/subscription-audit.service', () => ({
  subscriptionAuditService: { log: vi.fn(async () => undefined) },
}));

import app from '../app';
import { databaseExplorerService } from '../modules/database-admin/database-explorer.service';
import { reportsService } from '../modules/reports/reports.service';
import { revenueAnalyticsService } from '../modules/revenue-analytics/revenueAnalytics.service';
import { redemptionsService } from '../modules/redemptions/redemptions.service';
import { paymentsService } from '../modules/monetization/payments.service';

describe('Task 9 independent security & hardening regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readinessState.shuttingDown = false;
    readinessState.dbReady = true;
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  });

  it('returns 503 on GET /health/ready when database readiness fails or shutting down', async () => {
    readinessState.dbReady = false;
    const dbDown = await request(app).get('/health/ready');
    expect(dbDown.status).toBe(503);
    expect(dbDown.body.ready).toBe(false);

    readinessState.dbReady = true;
    readinessState.shuttingDown = true;
    const shuttingDown = await request(app).get('/health/ready');
    expect(shuttingDown.status).toBe(503);
    expect(shuttingDown.body.code).toBe('SERVER_SHUTTING_DOWN');

    readinessState.shuttingDown = false;
    const ok = await request(app).get('/health/ready');
    expect(ok.status).toBe(200);
    expect(ok.body.ready).toBe(true);
  });

  it('masks sensitive vendorCode, email, rawPayload, password and providerSignature in database-explorer', async () => {
    prismaMock.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-1',
        businessName: 'Tea Corner',
        vendorCode: 'VND-SECRET1',
        email: 'owner@vendor.example',
        password: '$2b$12$hashedvalue',
        rawPayload: { card: 'secret' },
        providerSignature: 'hmac-sig-123',
        city: 'Jabalpur',
      },
    ]);
    prismaMock.vendor.count.mockResolvedValueOnce(1);

    const out = await databaseExplorerService.getTableRecords('vendors', 1, 20);
    const row = out.records[0];
    expect(row.vendorCode).toBe('********');
    expect(row.email).toBe('********');
    expect(row.password).toBe('********');
    expect(row.rawPayload).toBe('********');
    expect(row.providerSignature).toBe('********');
    expect(row.businessName).toBe('Tea Corner');
  });

  it('neutralizes CSV formula injection in reportsService and redemptionsService exports', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([
      {
        id: 'u-1',
        name: '=cmd|"/C calc"!A0',
        email: '+malicious@example.com',
        permission: 'USER',
        activeMode: 'USER',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        _count: { checkIns: 0, reviews: 0, reelComments: 0 },
      },
    ]);

    const reportCsv = await reportsService.generateReport({ type: 'users', format: 'csv' });
    expect(typeof reportCsv).toBe('string');
    expect(reportCsv as string).toContain("'=cmd");
    expect(reportCsv as string).toContain("'+malicious@example.com");

    prismaMock.redemption.findMany.mockResolvedValueOnce([
      {
        id: 'red-1',
        receiptNumber: '@RCPT-1',
        status: 'VERIFIED',
        pointsSpent: 100,
        discountValue: 50,
        user: { id: 'u1', name: '-HYPERLINK("bad")', email: '=1+1' },
        vendor: { id: 'v1', businessName: 'Cafe', vendorCode: '=VND' },
        offer: { title: 'Chai Deal' },
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        refundedAt: null,
      },
    ]);
    prismaMock.redemption.count.mockResolvedValueOnce(1);

    const redCsv = await redemptionsService.adminExportCsv({});
    expect(redCsv).toContain('"\'@RCPT-1"');
    expect(redCsv).toContain('"\'-HYPERLINK');
    expect(redCsv).toContain('"\'=VND"');
  });

  it('parameterizes revenueAnalytics city filters cleanly without SQL injection', async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ total: BigInt(0), value: 0, monthly_growth: 0 }]);

    await revenueAnalyticsService.getDashboard({ city: "Jabalpur' OR '1'='1", category: 'food' });

    expect(prismaMock.$queryRaw).toHaveBeenCalled();
    const firstCallArgs = prismaMock.$queryRaw.mock.calls[0];
    expect(Array.isArray(firstCallArgs[0])).toBe(true);
    expect(firstCallArgs[0].join(' ')).not.toContain("OR '1'='1'");
  });

  it('aborts coupon 100%-discount checkout inside transaction when usageLimit updateMany hits 0', async () => {
    plansMock.getById.mockResolvedValue({
      id: 'plan-1',
      name: 'Starter',
      audience: 'USER_PREMIUM',
      status: 'ACTIVE',
      gracePeriodDays: 3,
      prices: [{ period: 'MONTHLY', amountPaise: 9900, currency: 'INR', isActive: true }],
    });
    couponsMock.validate.mockResolvedValueOnce({
      coupon: { id: 'cpn-1', usageLimit: 1 },
      discount: 9900,
    });
    prismaMock.userSubscription.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.userSubscription.create.mockResolvedValueOnce({ id: 'sub-free-1', plan: {} });
    prismaMock.paymentTransaction.create.mockResolvedValueOnce({ id: 'tx-free-1' });
    prismaMock.coupon.findUnique.mockResolvedValueOnce({ usageLimit: 1 });
    prismaMock.coupon.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      paymentsService.createRazorpayOrder('u-1', 'plan-1', 'MONTHLY', 'FREE100'),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Coupon usage limit reached' });
    expect(prismaMock.invoice.create).not.toHaveBeenCalled();
  });

  it('aborts redemption refund with FOR UPDATE lock when vendor lacks points for clawback', async () => {
    prismaMock.redemption.findUnique.mockResolvedValueOnce({
      id: 'red-claw-1',
      userId: 'u-1',
      vendorId: 'v-1',
      offerId: 'off-1',
      pointsSpent: 500,
      status: 'VERIFIED',
      refundedAt: null,
      notes: null,
    });
    prismaMock.redemption.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.vendor.findUnique.mockResolvedValueOnce({ userId: 'u-vendor-1' });
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: 'wal-v-1' }]);
    prismaMock.wallet.findUnique.mockResolvedValueOnce({ id: 'wal-v-1', palPoints: 100 });

    await expect(redemptionsService.refund('red-claw-1', 'admin-1', 'dispute')).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(prismaMock.wallet.update).not.toHaveBeenCalled();
  });
});
