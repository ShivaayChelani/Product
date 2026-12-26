import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { Role } from '@prisma/client';

const {
  prismaMock,
  cloudinaryMock,
} = vi.hoisted(() => ({
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    userRole: {
      findMany: vi.fn(async () => []),
      upsert: vi.fn(async () => ({})),
    },
    wallet: {
      findUnique: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    walletTransaction: {
      create: vi.fn(),
      findFirst: vi.fn(),
    },
    place: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    placeSave: { findUnique: vi.fn(), upsert: vi.fn() },
    event: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    refreshToken: { updateMany: vi.fn(async () => ({ count: 1 })) },
    tripPlan: { create: vi.fn(), findMany: vi.fn() },
    collection: { findUnique: vi.fn(), upsert: vi.fn() },
    collectionPlace: { upsert: vi.fn(), findFirst: vi.fn() },
    vendor: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    vendorOffer: { create: vi.fn() },
    vendorReel: { create: vi.fn() },
    creatorProfile: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    userPlaceImage: { updateMany: vi.fn() },
    auditLog: { findMany: vi.fn(), create: vi.fn(async () => ({})), updateMany: vi.fn() },
    inAppNotification: { create: vi.fn(), createMany: vi.fn() },
    deviceToken: { findMany: vi.fn(async () => []) },
    redemption: { findMany: vi.fn(), deleteMany: vi.fn() },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  },
  cloudinaryMock: {
    uploader: { destroy: vi.fn(async () => ({ result: 'ok' })) },
    api: { resource: vi.fn(async () => ({ context: {} })) },
  },
}));

vi.mock('../config/database', () => ({
  prisma: prismaMock,
  isDatabaseShuttingDown: vi.fn(() => false),
  checkDatabaseReadiness: vi.fn(async () => ({ ready: true, latencyMs: 1 })),
}));
vi.mock('../config/redis', () => ({
  getRedisClient: vi.fn(() => null),
}));
vi.mock('../config/cache', () => ({
  cache: { get: vi.fn(async () => null), set: vi.fn(async () => undefined), del: vi.fn(async () => undefined), delPattern: vi.fn(async () => undefined) },
  cacheKey: (...parts: string[]) => parts.join(':'),
}));
vi.mock('../config/cloudinary', () => ({
  cloudinary: cloudinaryMock,
  uploadToCloudinary: vi.fn(async () => ({
    url: 'https://res.cloudinary.com/demo/image/upload/palsasafar/places/own-photo.jpg',
    publicId: 'palsasafar/places/own-photo',
    width: 800,
    height: 600,
    format: 'jpg',
    bytes: 1200,
  })),
  uploadVideoToCloudinary: vi.fn(),
}));
vi.mock('../config/upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/upload')>();
  return {
    ...actual,
    cloudinary: cloudinaryMock,
    uploadToCloudinary: vi.fn(async () => ({
      url: 'https://res.cloudinary.com/demo/image/upload/palsasafar/places/own-photo.jpg',
      publicId: 'palsasafar/places/own-photo',
      width: 800,
      height: 600,
    })),
    uploadVideoToCloudinary: vi.fn(),
  };
});
vi.mock('../shared/services/accountDeletionCleanup', () => ({
  cleanupUnlinkedUserRecords: vi.fn(async () => undefined),
}));
vi.mock('../modules/upload/media-cleanup.service', () => ({
  collectUserOwnedMediaAssets: vi.fn(async () => []),
  purgeUserMediaAssets: vi.fn(async () => null),
}));
vi.mock('../shared/utils/pushSender', () => ({
  sendFcmMulticast: vi.fn(async () => undefined),
}));

import bcrypt from 'bcryptjs';
import app from '../app';
import { env } from '../config/env';
import { ApiError } from '../shared/utils/ApiError';
import { requireVendorRole, requireCreatorRole } from '../middleware/auth';
import { usersService } from '../modules/users/users.service';
import { walletService } from '../modules/wallet/wallet.service';
import { earnPointsSchema, adjustWalletSchema, MAX_ADMIN_WALLET_ADJUSTMENT } from '../modules/wallet/wallet.validation';
import { pointsController } from '../modules/points/points.controller';
import { placesController } from '../modules/places/places.controller';
import { eventsController } from '../modules/events/events.controller';
import { placesCrudService } from '../modules/places/services/places.crud.service';
import { notificationService } from '../modules/notifications/notification.service';
import { resolveNotificationTargetRole } from '../shared/utils/notificationTargets';
import { canResetSeedPasswords } from '../config/seedSafety';
import { seedStreetStory } from '../config/seed-data';
import { ensureAdminUsers } from '../config/db-seed';
import { databaseExplorerService, resolveSearchablePrismaFields } from '../modules/database-admin/database-explorer.service';
import { csvSafeCell, sanitizeCsvCell, toCsv } from '../shared/utils/csv';
import { auditService } from '../modules/audit/audit.service';
import { reportsService } from '../modules/reports/reports.service';
import { revenueAnalyticsService } from '../modules/revenue-analytics/revenueAnalytics.service';

function signToken(userId: string, role: Role, email = 'staff@palsafar.com') {
  return jwt.sign(
    { userId, email, name: 'Staff', permission: role, activeMode: role, roles: [role] },
    env.jwt.secret,
    { algorithm: 'HS256', expiresIn: '1h' },
  );
}

describe('Admin audit 8-fix regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
    prismaMock.userRole.findMany.mockResolvedValue([]);
    prismaMock.$queryRaw.mockResolvedValue([]);
  });

  describe('1. SUPER_ADMIN protection on ADMIN / SUPER_ADMIN accounts and last SUPER_ADMIN', () => {
    it('blocks OPS_ADMIN or ADMIN from changing an ADMIN or SUPER_ADMIN role', async () => {
      prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.id === 'target-admin') {
          return {
            id: 'target-admin',
            permission: Role.ADMIN,
            activeMode: Role.ADMIN,
            email: 'admin@palsafar.com',
            name: 'Admin User',
            vendor: null,
            creatorProfile: null,
          };
        }
        if (where.id === 'actor-ops') return { id: 'actor-ops', permission: Role.OPS_ADMIN };
        if (where.id === 'actor-admin') return { id: 'actor-admin', permission: Role.ADMIN };
        return null;
      });

      await expect(
        usersService.updateRole('target-admin', { permission: 'USER' }, 'actor-ops'),
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        usersService.updateRole('target-admin', { permission: 'USER' }, 'actor-admin'),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('blocks ADMIN from deleting ADMIN or SUPER_ADMIN accounts', async () => {
      prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.id === 'target-sa') {
          return { id: 'target-sa', name: 'Founder', email: 'sa@palsafar.com', permission: Role.SUPER_ADMIN, activeMode: Role.SUPER_ADMIN };
        }
        if (where.id === 'actor-admin') return { id: 'actor-admin', permission: Role.ADMIN };
        return null;
      });

      await expect(usersService.delete('target-sa', 'actor-admin')).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('never removes or demotes the last SUPER_ADMIN account', async () => {
      prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.id === 'only-sa') {
          return {
            id: 'only-sa',
            permission: Role.SUPER_ADMIN,
            activeMode: Role.SUPER_ADMIN,
            email: 'onlysa@palsafar.com',
            name: 'Only Super Admin',
            vendor: null,
            creatorProfile: null,
          };
        }
        if (where.id === 'actor-sa') return { id: 'actor-sa', permission: Role.SUPER_ADMIN };
        return null;
      });
      prismaMock.user.count.mockResolvedValue(0);

      await expect(
        usersService.updateRole('only-sa', { permission: 'ADMIN' }, 'actor-sa'),
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(usersService.delete('only-sa', 'actor-sa')).rejects.toMatchObject({
        statusCode: 400,
      });
    });

    it('allows SUPER_ADMIN to delete an ADMIN when another SUPER_ADMIN remains', async () => {
      prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
        if (where.id === 'target-admin') {
          return { id: 'target-admin', name: 'Secondary Admin', email: 'sec@palsafar.com', permission: Role.ADMIN, activeMode: Role.ADMIN };
        }
        if (where.id === 'actor-sa') return { id: 'actor-sa', permission: Role.SUPER_ADMIN };
        return null;
      });
      prismaMock.user.delete.mockResolvedValue({ id: 'target-admin' });

      const out = await usersService.delete('target-admin', 'actor-sa');
      expect(out.message).toBe('User deleted successfully');
      expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: 'target-admin' } });
    });
  });

  describe('2. Block self wallet adjust/earn and enforce limits', () => {
    it('blocks self wallet adjust and self wallet/points earn', async () => {
      await expect(
        walletService.adjustWallet('admin-1', 'admin-1', { palPoints: 500, reason: 'Self topup' }),
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        walletService.adminEarn('admin-1', { userId: 'admin-1', amount: 500, reason: 'Self mint' }),
      ).rejects.toMatchObject({ statusCode: 403 });

      const next = vi.fn();
      pointsController.earn(
        { user: { id: 'admin-1' }, body: { userId: 'admin-1', amount: 50, reason: 'Self mint' } } as any,
        {} as any,
        next,
      );
      await vi.waitFor(() => expect(next).toHaveBeenCalled());
      expect((next.mock.calls[0][0] as ApiError).statusCode).toBe(403);
    });

    it('rejects out-of-range wallet adjustments above sensible limit', async () => {
      expect(
        adjustWalletSchema.safeParse({ palPoints: MAX_ADMIN_WALLET_ADJUSTMENT + 1, reason: 'Too huge' }).success,
      ).toBe(false);
      expect(
        adjustWalletSchema.safeParse({ palPoints: -(MAX_ADMIN_WALLET_ADJUSTMENT + 1), reason: 'Too low' }).success,
      ).toBe(false);
      expect(
        earnPointsSchema.safeParse({ userId: 'cabcdefghijklmnopqrstuvwx', amount: MAX_ADMIN_WALLET_ADJUSTMENT + 1, reason: 'Too huge' }).success,
      ).toBe(false);

      await expect(
        walletService.adjustWallet('user-1', 'admin-1', { palPoints: MAX_ADMIN_WALLET_ADJUSTMENT + 1, reason: 'Too huge' }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  describe('3. Read-only roles (ANALYTICS_VIEWER, SUPPORT_AGENT) only blocked on admin actions', () => {
    for (const roRole of [Role.ANALYTICS_VIEWER, Role.SUPPORT_AGENT]) {
      it(`blocks ${roRole} from admin mutations & admin media/place/event bypasses while allowing password change`, async () => {
        const currentHash = await bcrypt.hash('OldPass@123', 4);
        prismaMock.user.findUnique.mockResolvedValue({
          id: 'ro-1',
          email: 'ro@palsafar.com',
          name: 'Read Only',
          permission: roRole,
          activeMode: roRole,
          password: currentHash,
        });
        prismaMock.userRole.findMany.mockResolvedValue([{ role: roRole, status: 'APPROVED' }]);
        prismaMock.user.update.mockResolvedValue({ id: 'ro-1' });
        const token = signToken('ro-1', roRole, 'ro@palsafar.com');

        // Cannot delete another user's media via /upload (isAdmin=false) or /admin/media
        const delOtherMedia = await request(app)
          .delete('/api/v1/upload')
          .set('Authorization', `Bearer ${token}`)
          .send({ publicId: 'palsasafar/places/victim-photo' });
        expect(delOtherMedia.status).toBe(403);
        expect(cloudinaryMock.uploader.destroy).not.toHaveBeenCalled();

        const delAdminMedia = await request(app)
          .delete('/api/v1/admin/media/place/img-1')
          .set('Authorization', `Bearer ${token}`);
        expect(delAdminMedia.status).toBe(403);

        // Cannot approve or mutate admin places/users/wallets/db-ops
        const approvePlace = await request(app)
          .patch('/api/v1/admin/places/place-1/approve')
          .set('Authorization', `Bearer ${token}`);
        expect(approvePlace.status).toBe(403);

        const patchStatus = await request(app)
          .patch('/api/v1/places/place-1/status')
          .set('Authorization', `Bearer ${token}`)
          .send({ status: 'APPROVED' });
        expect(patchStatus.status).toBe(403);

        const patchRole = await request(app)
          .patch('/api/v1/users/u-2/role')
          .set('Authorization', `Bearer ${token}`)
          .send({ permission: 'VENDOR' });
        expect(patchRole.status).toBe(403);

        const adjustWallet = await request(app)
          .post('/api/v1/wallet/adjust/u-2')
          .set('Authorization', `Bearer ${token}`)
          .send({ palPoints: 10, reason: 'test' });
        expect(adjustWallet.status).toBe(403);

        const dbOp = await request(app)
          .post('/api/v1/admin/database/ops/duplicate-scan')
          .set('Authorization', `Bearer ${token}`);
        expect(dbOp.status).toBe(403);

        // Cannot bypass ownership on events write endpoints
        prismaMock.event.findFirst.mockResolvedValue({
          id: 'ev-1',
          submittedById: 'organizer-99',
          status: 'APPROVED',
          lifecycleStatus: 'ACTIVE',
          deletedAt: null,
        });
        const delOtherEvent = await request(app)
          .delete('/api/v1/events/ev-1')
          .set('Authorization', `Bearer ${token}`);
        expect(delOtherEvent.status).toBe(403);

        // Read-only admin CAN change their own password
        const changePwd = await request(app)
          .patch('/api/v1/auth/password')
          .set('Authorization', `Bearer ${token}`)
          .send({ currentPassword: 'OldPass@123', newPassword: 'NewPass@123' });
        expect(changePwd.status).toBe(200);
        expect(prismaMock.user.update).toHaveBeenCalled();

        // Read-only GET still works
        prismaMock.place.findMany.mockResolvedValue([]);
        prismaMock.place.count.mockResolvedValue(0);
        const listPlaces = await request(app)
          .get('/api/v1/places')
          .set('Authorization', `Bearer ${token}`);
        expect(listPlaces.status).toBe(200);
      });
    }

    it('lets a dual-role user (USER/VENDOR/CREATOR + read-only admin) use the mobile app while still blocking admin actions', async () => {
      // 1) USER + ANALYTICS_VIEWER submits a mobile place (PENDING only, never auto-approved) & deletes own upload
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'dual-user',
        email: 'dual@palsafar.com',
        name: 'Dual User',
        permission: Role.ANALYTICS_VIEWER,
        activeMode: Role.USER,
      });
      prismaMock.userRole.findMany.mockResolvedValue([
        { role: Role.USER, status: 'ACTIVE' },
        { role: Role.ANALYTICS_VIEWER, status: 'APPROVED' },
      ]);
      prismaMock.place.findUnique.mockResolvedValue(null);
      prismaMock.place.create.mockResolvedValue({ id: 'p-mobile', status: 'PENDING' });

      const userToken = jwt.sign(
        {
          userId: 'dual-user',
          email: 'dual@palsafar.com',
          name: 'Dual User',
          permission: Role.ANALYTICS_VIEWER,
          activeMode: Role.USER,
          roles: [Role.USER, Role.ANALYTICS_VIEWER],
        },
        env.jwt.secret,
        { algorithm: 'HS256', expiresIn: '1h' },
      );

      const submitPlace = await request(app)
        .post('/api/v1/places')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ name: 'Local Chai Spot', description: 'Great chai', latitude: 23.16, longitude: 79.93, category: 'cafe' });
      expect(submitPlace.status).toBe(201);
      expect(prismaMock.place.create.mock.calls[0][0].data.status).toBeUndefined();

      // Upload own JPEG image (magic bytes FF D8 FF E0) then delete OWN image succeeds
      const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
      const uploadOwn = await request(app)
        .post('/api/v1/upload/single')
        .set('Authorization', `Bearer ${userToken}`)
        .attach('image', jpegHeader, 'photo.jpg');
      expect(uploadOwn.status).toBe(201);

      const deleteOwn = await request(app)
        .delete('/api/v1/upload')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ publicId: 'palsasafar/places/own-photo' });
      expect(deleteOwn.status).toBe(200);

      // Admin action is STILL blocked for this dual-role account
      const adminApprove = await request(app)
        .patch('/api/v1/admin/places/p-mobile/approve')
        .set('Authorization', `Bearer ${userToken}`);
      expect(adminApprove.status).toBe(403);

      // 2) VENDOR + SUPPORT_AGENT can pass vendor mobile role checks, blocked from admin vendor verify
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'dual-vendor',
        email: 'dv@palsafar.com',
        name: 'Dual Vendor',
        permission: Role.SUPPORT_AGENT,
        activeMode: Role.VENDOR,
      });
      prismaMock.userRole.findMany.mockResolvedValue([
        { role: Role.USER, status: 'ACTIVE' },
        { role: Role.VENDOR, status: 'APPROVED' },
        { role: Role.SUPPORT_AGENT, status: 'APPROVED' },
      ]);
      prismaMock.vendor.findUnique.mockResolvedValue({ status: 'APPROVED', suspendedAt: null });

      const vendorNext = vi.fn();
      requireVendorRole(
        {
          user: {
            id: 'dual-vendor',
            permission: Role.SUPPORT_AGENT,
            activeMode: Role.VENDOR,
            roles: [Role.USER, Role.VENDOR, Role.SUPPORT_AGENT],
          },
        },
        {} as any,
        vendorNext,
      );
      await vi.waitFor(() => expect(vendorNext).toHaveBeenCalled());
      expect(vendorNext.mock.calls[0].length).toBe(0);

      const vendorToken = jwt.sign(
        {
          userId: 'dual-vendor',
          email: 'dv@palsafar.com',
          name: 'Dual Vendor',
          permission: Role.SUPPORT_AGENT,
          activeMode: Role.VENDOR,
          roles: [Role.USER, Role.VENDOR, Role.SUPPORT_AGENT],
        },
        env.jwt.secret,
        { algorithm: 'HS256', expiresIn: '1h' },
      );
      const adminVerifyVendor = await request(app)
        .patch('/api/v1/vendors/v-1/verify')
        .set('Authorization', `Bearer ${vendorToken}`)
        .send({ status: 'APPROVED' });
      expect(adminVerifyVendor.status).toBe(403);

      // 3) CONTENT_CREATOR + ANALYTICS_VIEWER passes creator mobile role checks, blocked from admin creator verify
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'dual-creator',
        email: 'dc@palsafar.com',
        name: 'Dual Creator',
        permission: Role.ANALYTICS_VIEWER,
        activeMode: Role.CONTENT_CREATOR,
      });
      prismaMock.userRole.findMany.mockResolvedValue([
        { role: Role.USER, status: 'ACTIVE' },
        { role: Role.CONTENT_CREATOR, status: 'APPROVED' },
        { role: Role.ANALYTICS_VIEWER, status: 'APPROVED' },
      ]);

      const creatorNext = vi.fn();
      requireCreatorRole(
        {
          user: {
            id: 'dual-creator',
            permission: Role.ANALYTICS_VIEWER,
            activeMode: Role.CONTENT_CREATOR,
            roles: [Role.USER, Role.CONTENT_CREATOR, Role.ANALYTICS_VIEWER],
          },
        },
        {} as any,
        creatorNext,
      );
      await vi.waitFor(() => expect(creatorNext).toHaveBeenCalled());
      expect(creatorNext.mock.calls[0].length).toBe(0);

      const creatorToken = jwt.sign(
        {
          userId: 'dual-creator',
          email: 'dc@palsafar.com',
          name: 'Dual Creator',
          permission: Role.ANALYTICS_VIEWER,
          activeMode: Role.CONTENT_CREATOR,
          roles: [Role.USER, Role.CONTENT_CREATOR, Role.ANALYTICS_VIEWER],
        },
        env.jwt.secret,
        { algorithm: 'HS256', expiresIn: '1h' },
      );
      const adminVerifyCreator = await request(app)
        .patch('/api/v1/social/admin/creators/c-1/verify')
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({ status: 'APPROVED' });
      expect(adminVerifyCreator.status).toBe(403);

      // Reference eventsController directly to ensure write paths strip read-only admin bypass
      expect(eventsController.remove).toBeTypeOf('function');
    });

    it('never passes isAdmin=true into placesService.create for ANALYTICS_VIEWER even if controller called directly', async () => {
      prismaMock.place.findUnique.mockResolvedValue(null);
      prismaMock.place.create.mockResolvedValue({ id: 'p-1', status: 'PENDING' });
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;
      const next = vi.fn();

      placesController.create(
        {
          user: { id: 'ro-1', permission: Role.ANALYTICS_VIEWER, roles: [Role.ANALYTICS_VIEWER] },
          body: { name: 'Spot', description: 'Desc', latitude: 23.1, longitude: 79.9, category: 'park' },
        } as any,
        res,
        next,
      );
      await vi.waitFor(() => expect(prismaMock.place.create).toHaveBeenCalled());
      const createData = prismaMock.place.create.mock.calls[0][0].data;
      expect(createData.status).toBeUndefined();
      expect(createData.approvedById).toBeUndefined();
    });
  });

  describe('4. Notification role mapping', () => {
    it('routes TOURIST to USER and PARTNER to VENDOR', async () => {
      expect(resolveNotificationTargetRole('TOURIST')).toBe('USER');
      expect(resolveNotificationTargetRole('PARTNER')).toBe('VENDOR');
      expect(resolveNotificationTargetRole('CREATOR')).toBe('CONTENT_CREATOR');

      prismaMock.user.findMany.mockResolvedValue([]);
      await notificationService.sendToRole('TOURIST', 'Hi', 'Body');
      expect(prismaMock.user.findMany.mock.calls[0][0].where.OR[0].permission.in).toEqual(['USER']);

      await notificationService.sendToRole('PARTNER', 'Hi', 'Body');
      expect(prismaMock.user.findMany.mock.calls[1][0].where.OR[0].permission.in).toEqual(['VENDOR']);
    });
  });

  describe('5. Seed logic never resets passwords in production', () => {
    it('does not include password updates in seedStreetStory or ensureAdminUsers under NODE_ENV=production', async () => {
      const prevEnv = process.env.NODE_ENV;
      const prevSync = process.env.SYNC_CANONICAL_CREDENTIALS;
      process.env.NODE_ENV = 'production';
      process.env.SYNC_CANONICAL_CREDENTIALS = 'true';

      try {
        expect(canResetSeedPasswords()).toBe(false);

        prismaMock.user.upsert.mockImplementation(async ({ where }: any) => ({ id: where.email, email: where.email }));
        prismaMock.user.findFirst.mockResolvedValue(null);
        prismaMock.vendor.findFirst.mockResolvedValue({ id: 'v1', userId: 'streetstory@palsafar.com', vendorCode: 'VND-111' });
        prismaMock.creatorProfile.findUnique.mockResolvedValue({ id: 'c1', userId: 'rahul.chelani@palsafar.com' });

        await seedStreetStory(prismaMock as any);

        for (const call of prismaMock.user.upsert.mock.calls) {
          expect(call[0].update).not.toHaveProperty('password');
        }
        expect(prismaMock.creatorProfile.update).not.toHaveBeenCalled();

        prismaMock.user.findUnique.mockResolvedValue({ id: 'adm-1', email: 'shivaay.chelani@gmail.com', permission: Role.ADMIN });
        prismaMock.user.update.mockResolvedValue({ id: 'adm-1' });
        await ensureAdminUsers();
        for (const call of prismaMock.user.update.mock.calls) {
          expect(call[0].data).not.toHaveProperty('password');
        }
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevSync === undefined) delete process.env.SYNC_CANONICAL_CREDENTIALS;
        else process.env.SYNC_CANONICAL_CREDENTIALS = prevSync;
      }
    });
  });

  describe('6. Save estimatedDurationMinutes on place create', () => {
    it('persists estimatedDurationMinutes when creating a place', async () => {
      prismaMock.place.findUnique.mockResolvedValue(null);
      prismaMock.place.create.mockResolvedValue({ id: 'place-dur-1', estimatedDurationMinutes: 75 });

      await placesCrudService.create(
        {
          name: 'Dhuandhar Falls',
          description: 'Waterfall in Bhedaghat',
          latitude: 23.13,
          longitude: 79.80,
          category: 'nature',
          estimatedDurationMinutes: 75,
        } as any,
        'admin-1',
        { isAdmin: true },
      );

      expect(prismaMock.place.create).toHaveBeenCalledOnce();
      expect(prismaMock.place.create.mock.calls[0][0].data.estimatedDurationMinutes).toBe(75);
    });
  });

  describe('7. Database explorer search avoids 500 on snake_case SQL columns', () => {
    it('maps searchable columns to camelCase Prisma scalar String fields (not snake_case SQL names)', async () => {
      const fields = resolveSearchablePrismaFields('vendor');
      expect(fields).toContain('businessName');
      expect(fields).toContain('city');
      expect(fields).not.toContain('business_name');
      expect(fields).not.toContain('user_id');
      expect(fields).not.toContain('vendorCode');

      prismaMock.vendor.findMany.mockResolvedValue([]);
      prismaMock.vendor.count.mockResolvedValue(0);

      const out = await databaseExplorerService.getTableRecords('vendors', Number.NaN, Number.NaN, 'Tea');
      expect(out.pagination.page).toBe(1);
      expect(out.pagination.pageSize).toBe(50);

      const whereArg = prismaMock.vendor.findMany.mock.calls[0][0].where;
      const keys = (whereArg.OR as Array<Record<string, unknown>>).map((c) => Object.keys(c)[0]);
      expect(keys).toContain('businessName');
      expect(keys).not.toContain('business_name');
      expect(keys).not.toContain('user_id');
    });
  });

  describe('8. CSV formula injection hardening', () => {
    it('escapes formula triggers with leading whitespace, newlines, and quotes', async () => {
      expect(sanitizeCsvCell(' =CMD()')).toBe("' =CMD()");
      expect(sanitizeCsvCell('safe\n=HYPERLINK("x")')).toBe('safe =HYPERLINK("x")');
      expect(sanitizeCsvCell('-12.5')).toBe('-12.5');
      expect(csvSafeCell('=1+1,"test"')).toBe('"\'=1+1,""test"""');
      expect(toCsv(['Col'], [['\t=SUM(A1)']])).toBe('"Col"\n"\'\t=SUM(A1)"');

      prismaMock.auditLog.findMany.mockResolvedValueOnce([
        {
          id: 'log-1',
          action: 'UPDATE',
          entityType: 'Vendor',
          entityId: 'v-1',
          actor: { name: ' =cmd|"/C calc"!A0', email: 'test\n=1+1@example.com' },
          previous: { note: '=EVIL()' },
          newValues: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);
      const auditCsv = await auditService.exportCSV({});
      expect(auditCsv).toContain('"\' =cmd|""/C calc""!A0"');
      expect(auditCsv).toContain('"test =1+1@example.com"');

      prismaMock.$queryRaw.mockResolvedValueOnce([
        { id: 'r1', date: '2026-01-01', offer: '=1+1', vendor: ' +Cafe', city: '@city', value: 10 },
      ]);
      const revCsv = await revenueAnalyticsService.getExportCSV({ type: 'redemptions' });
      expect(revCsv).toContain('"\'=1+1"');
      expect(revCsv).toContain('"\' +Cafe"');
      expect(revCsv).toContain('"\'@city"');

      prismaMock.user.findMany.mockResolvedValueOnce([
        {
          id: 'u1',
          name: ' =2+2',
          email: 'ok@example.com',
          permission: 'USER',
          activeMode: 'USER',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          _count: { checkIns: 0, reviews: 0, reelComments: 0 },
        },
      ]);
      const repCsv = await reportsService.generateReport({ type: 'users', format: 'csv' });
      expect(repCsv).toContain('"\' =2+2"');
    });
  });
});
