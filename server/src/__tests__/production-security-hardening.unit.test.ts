import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  prismaMock,
  emailServiceMock,
  eventBusMock,
  roleTransitionMock,
  mediaCleanupMock,
  planEnforcementMock,
} = vi.hoisted(() => ({
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    passwordResetToken: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
      delete: vi.fn(),
    },
    userRole: {
      findMany: vi.fn(async () => []),
      upsert: vi.fn(async () => ({})),
    },
    refreshToken: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      create: vi.fn(),
    },
    vendor: {
      findUnique: vi.fn(),
    },
    palPointsPartnerConfig: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    vendorPalPointsPartner: {
      findUnique: vi.fn(),
    },
    vendorPalPointsPartnerOffer: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    userBlock: {
      findMany: vi.fn(),
    },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  },
  emailServiceMock: {
    isBrevoApiConfigured: vi.fn(() => false),
    isSmtpConfigured: vi.fn(() => true),
    sendTransactionalEmail: vi.fn(async () => undefined),
  },
  eventBusMock: {
    emit: vi.fn(),
  },
  roleTransitionMock: {
    applyVerificationOutcome: vi.fn(async () => undefined),
  },
  mediaCleanupMock: {
    collectUserOwnedMediaAssets: vi.fn(async () => []),
    purgeUserMediaAssets: vi.fn(async () => undefined),
  },
  planEnforcementMock: {
    getPlanCapabilities: vi.fn(async () => ({})),
  },
}));

vi.mock('../config/database', () => ({
  prisma: prismaMock,
  isDatabaseShuttingDown: vi.fn(() => false),
  checkDatabaseReadiness: vi.fn(async () => ({ ready: true, latencyMs: 5 })),
}));

vi.mock('../shared/email/email.service', () => emailServiceMock);

vi.mock('../config/events', () => ({
  eventBus: eventBusMock,
  AppEvents: {
    USER_REGISTERED: 'user.registered',
    USER_LOGGED_IN: 'user.logged_in',
    PASSWORD_RESET: 'user.password_reset',
  },
}));

vi.mock('../shared/services/roleTransition.service', () => ({
  roleTransitionService: roleTransitionMock,
}));

vi.mock('../modules/upload/media-cleanup.service', () => mediaCleanupMock);

vi.mock('../modules/monetization/plan-enforcement.service', () => ({
  planEnforcementService: planEnforcementMock,
}));

import { authService } from '../modules/auth/auth.service';
import { deleteAccountSchema } from '../modules/auth/auth.validation';
import { updateVendorSchema } from '../modules/vendors/vendors.validation';
import { palPointsPartnerService } from '../modules/monetization/pal-points-partner.service';
import { userAppService } from '../modules/user-app/user-app.service';
import { assertSafeExternalUrl, isPrivateOrLocalIp } from '../shared/utils/safeFetchUrl';

describe('Wave 1 production security hardening regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) =>
      cb(prismaMock),
    );
  });

  describe('verifyRegisterEmail bypass prevention', () => {
    it('rejects verification for an already-verified account without issuing tokens', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'user-1',
        email: 'verified@example.com',
        name: 'Verified User',
        permission: 'USER',
        activeMode: 'USER',
        emailVerified: true,
        isDeleted: false,
      });

      await expect(authService.verifyRegisterEmail('verified@example.com', '000000')).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects replay if emailOtp.deleteMany atomically matches zero rows inside transaction', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'user-2',
        email: 'pending@example.com',
        name: 'Pending User',
        permission: 'USER',
        activeMode: 'USER',
        emailVerified: false,
        isDeleted: false,
      });
      prismaMock.passwordResetToken.deleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(authService.verifyRegisterEmail('pending@example.com', '123456')).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });
  });

  describe('account deletion auth & OTP namespace isolation', () => {
    it('accepts OTP-only deletion validation when password is omitted for social accounts', () => {
      expect(
        deleteAccountSchema.safeParse({ confirmDeletion: true, otp: '123456' }).success,
      ).toBe(true);
      expect(
        deleteAccountSchema.safeParse({ confirmDeletion: true }).success,
      ).toBe(false);
    });

    it('isolates deletion OTPs under delete-acct:<email> and rejects verification against password_reset OTPs', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'social-1',
        email: 'SocialUser@Example.com',
        password: null,
        isDeleted: false,
        vendor: null,
        creatorProfile: null,
      });
      prismaMock.passwordResetToken.deleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        authService.deleteAccount('social-1', undefined, true, '123456'),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(prismaMock.passwordResetToken.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            email: 'delete-acct:socialuser@example.com',
          }),
        }),
      );
      expect(prismaMock.user.delete).not.toHaveBeenCalled();
    });
  });

  describe('vendor mass-assignment & cross-place IDOR prevention', () => {
    it('drops or rejects linkedSpotIds on updateVendorSchema', () => {
      const parsed = updateVendorSchema.safeParse({
        businessName: 'Heritage Chai',
        linkedSpotIds: ['spot-foreign-1'],
      });
      if (parsed.success) {
        expect(parsed.data).not.toHaveProperty('linkedSpotIds');
      } else {
        expect(parsed.error.issues.length).toBeGreaterThan(0);
      }
    });
  });

  describe('palPointsPartnerService secrecy & self-redemption guards', () => {
    it('omits vendorCode from listPublicOffers Prisma select', async () => {
      prismaMock.palPointsPartnerConfig.findUnique.mockResolvedValueOnce({
        id: 'default',
        enabled: true,
      });
      prismaMock.vendorPalPointsPartnerOffer.findMany.mockResolvedValueOnce([]);
      await palPointsPartnerService.listPublicOffers();

      const callArg = prismaMock.vendorPalPointsPartnerOffer.findMany.mock.calls[0]?.[0];
      expect(callArg?.include?.partner?.include?.vendor?.select).not.toHaveProperty('vendorCode');
    });

    it('blocks vendor self-redemption on redeemPartnerOffer', async () => {
      prismaMock.palPointsPartnerConfig.findUnique.mockResolvedValueOnce({
        id: 'default',
        enabled: true,
      });
      prismaMock.vendorPalPointsPartnerOffer.findUnique.mockResolvedValueOnce({
        id: 'offer-1',
        isActive: true,
        validFrom: new Date(Date.now() - 60_000),
        validUntil: new Date(Date.now() + 60_000),
        pointsRequired: 50,
        discountPct: 10,
        minSpend: null,
        maxRedemption: null,
        dailyLimit: null,
        monthlyLimit: null,
        partner: {
          id: 'partner-1',
          adminEnabled: true,
          vendorEnabled: true,
          vendor: {
            id: 'vendor-1',
            userId: 'user-owner-1',
            status: 'APPROVED',
            suspendedAt: null,
            vendorCode: 'SECRET99',
          },
        },
      });

      await expect(
        palPointsPartnerService.redeemPartnerOffer('user-owner-1', 'offer-1', 'SECRET99'),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  describe('userApp privacy & session hashing', () => {
    it('omits blocked user email in listBlocks', async () => {
      prismaMock.userBlock.findMany.mockResolvedValueOnce([
        {
          id: 'blk-1',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          blocked: { id: 'u-2', name: 'Blocked User', avatar: null, verificationStatus: 'UNVERIFIED' },
        },
      ]);

      const rows = await userAppService.listBlocks('u-1');
      expect(rows).toHaveLength(1);
      expect(rows[0].blockedUser).not.toHaveProperty('email');
      const selectArg = prismaMock.userBlock.findMany.mock.calls[0]?.[0]?.include?.blocked?.select;
      expect(selectArg).not.toHaveProperty('email');
    });

    it('hashes currentRefreshToken with SHA-256 before querying refreshToken table in revokeOtherSessions', async () => {
      const rawToken = 'raw-refresh-token-value';
      const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      prismaMock.refreshToken.findUnique.mockResolvedValueOnce({
        id: 'rt-keep-1',
        userId: 'u-1',
        revokedAt: null,
      });
      prismaMock.refreshToken.updateMany.mockResolvedValueOnce({ count: 2 });

      const result = await userAppService.revokeOtherSessions('u-1', rawToken);
      expect(prismaMock.refreshToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { token: expectedHash },
        }),
      );
      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: 'u-1', id: { not: 'rt-keep-1' } }),
        }),
      );
      expect(result).toEqual({ revokedOthers: true });
    });
  });

  describe('SSRF IPv6-mapped address protection', () => {
    it('blocks IPv4-mapped and NAT64 loopback/private IPv6 addresses without breaking public IPs', async () => {
      expect(isPrivateOrLocalIp('8.8.8.8')).toBe(false);
      expect(isPrivateOrLocalIp('::ffff:8.8.8.8')).toBe(false);
      expect(isPrivateOrLocalIp('::ffff:127.0.0.1')).toBe(true);
      expect(isPrivateOrLocalIp('::ffff:7f00:1')).toBe(true);

      await expect(assertSafeExternalUrl('http://[::ffff:127.0.0.1]/admin')).rejects.toMatchObject({
        statusCode: 400,
      });
      await expect(assertSafeExternalUrl('http://[::ffff:10.0.0.5]/internal')).rejects.toMatchObject({
        statusCode: 400,
      });
      await expect(assertSafeExternalUrl('http://[64:ff9b::127.0.0.1]/')).rejects.toMatchObject({
        statusCode: 400,
      });
      await expect(assertSafeExternalUrl('http://[2002:7f00:1::1]/')).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });
});
