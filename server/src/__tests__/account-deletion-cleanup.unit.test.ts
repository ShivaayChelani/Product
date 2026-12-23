import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Role } from '@prisma/client';
import { cleanupUnlinkedUserRecords } from '../shared/services/accountDeletionCleanup';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  userFindUnique: vi.fn(),
  userRolesFindMany: vi.fn(),
  collectMedia: vi.fn(),
  purgeMedia: vi.fn(),
  eventEmit: vi.fn(),
  compare: vi.fn(),
  ensureBaseUserRole: vi.fn(),
  listApprovedRoles: vi.fn(),
}));

vi.mock('../config/database', () => ({
  prisma: {
    $transaction: mocks.transaction,
    user: {
      findUnique: mocks.userFindUnique,
    },
    userRole: {
      findMany: mocks.userRolesFindMany,
    },
  },
}));

vi.mock('../modules/upload/media-cleanup.service', () => ({
  collectUserOwnedMediaAssets: mocks.collectMedia,
  purgeUserMediaAssets: mocks.purgeMedia,
}));

vi.mock('../config/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/events')>();
  return {
    ...actual,
    eventBus: {
      ...actual.eventBus,
      emit: mocks.eventEmit,
    },
  };
});

vi.mock('bcryptjs', () => ({
  default: {
    compare: mocks.compare,
    hash: vi.fn(),
  },
}));

vi.mock('../shared/utils/specialtyRoles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared/utils/specialtyRoles')>();
  return {
    ...actual,
    ensureBaseUserRole: mocks.ensureBaseUserRole,
    listApprovedRoles: mocks.listApprovedRoles,
  };
});

import { authService } from '../modules/auth/auth.service';
import { usersService } from '../modules/users/users.service';

function createMemoryTx() {
  const searchQueryLogs = [
    { id: 'sq-1', userId: 'u-del', query: 'bhedaghat' },
    { id: 'sq-2', userId: 'u-keep', query: 'khajuraho' },
    { id: 'sq-3', userId: null, query: 'kanha' },
  ];
  const syncQueues = [
    { id: 'sy-1', userId: 'u-del', action: 'CHECK_IN' },
    { id: 'sy-2', userId: 'u-keep', action: 'REVIEW' },
  ];
  const dailyOpenRewards = [
    { id: 'do-1', userId: 'u-del', rewardDate: '2026-12-23' },
    { id: 'do-2', userId: 'u-keep', rewardDate: '2026-12-23' },
  ];
  const admobSsvEvents = [
    { id: 'ad-1', userId: 'u-del', transactionId: 'tx-1' },
    { id: 'ad-2', userId: 'u-keep', transactionId: 'tx-2' },
  ];
  const moderationCases: Array<{
    id: string;
    reporterId: string | null;
    reporterName: string | null;
    assignedModeratorId: string | null;
    assignedModeratorName: string | null;
  }> = [
    {
      id: 'mc-reporter',
      reporterId: 'u-del',
      reporterName: 'Delete Me',
      assignedModeratorId: 'u-mod',
      assignedModeratorName: 'Mod Keep',
    },
    {
      id: 'mc-mod',
      reporterId: 'u-keep',
      reporterName: 'Reporter Keep',
      assignedModeratorId: 'u-del',
      assignedModeratorName: 'Delete Me',
    },
    {
      id: 'mc-both',
      reporterId: 'u-del',
      reporterName: 'Delete Me',
      assignedModeratorId: 'u-del',
      assignedModeratorName: 'Delete Me',
    },
    {
      id: 'mc-other',
      reporterId: 'u-keep',
      reporterName: 'Reporter Keep',
      assignedModeratorId: 'u-mod',
      assignedModeratorName: 'Mod Keep',
    },
  ];
  const subscriptionAuditLogs: Array<{
    id: string;
    actorId: string | null;
    ipAddress: string | null;
    action: string;
    after: Record<string, unknown> | null;
  }> = [
    {
      id: 'sa-actor',
      actorId: 'u-del',
      ipAddress: '10.0.0.1',
      action: 'SUBSCRIPTION_ACTIVATED',
      after: { planId: 'plan-1' },
    },
    {
      id: 'sa-granted',
      actorId: 'u-admin',
      ipAddress: '10.0.0.99',
      action: 'SUBSCRIPTION_GRANTED',
      after: { adminId: 'u-admin', vendorUserId: 'u-del', planId: 'plan-vendor' },
    },
    {
      id: 'sa-other',
      actorId: 'u-keep',
      ipAddress: '10.0.0.2',
      action: 'SUBSCRIPTION_GRANTED',
      after: { adminId: 'u-keep', vendorUserId: 'u-other', planId: 'plan-other' },
    },
  ];

  const tx = {
    searchQueryLog: {
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = searchQueryLogs.length;
        for (let i = searchQueryLogs.length - 1; i >= 0; i--) {
          if (searchQueryLogs[i]!.userId === where.userId) searchQueryLogs.splice(i, 1);
        }
        return { count: before - searchQueryLogs.length };
      }),
    },
    syncQueue: {
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = syncQueues.length;
        for (let i = syncQueues.length - 1; i >= 0; i--) {
          if (syncQueues[i]!.userId === where.userId) syncQueues.splice(i, 1);
        }
        return { count: before - syncQueues.length };
      }),
    },
    dailyOpenReward: {
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = dailyOpenRewards.length;
        for (let i = dailyOpenRewards.length - 1; i >= 0; i--) {
          if (dailyOpenRewards[i]!.userId === where.userId) dailyOpenRewards.splice(i, 1);
        }
        return { count: before - dailyOpenRewards.length };
      }),
    },
    adMobSsvEvent: {
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = admobSsvEvents.length;
        for (let i = admobSsvEvents.length - 1; i >= 0; i--) {
          if (admobSsvEvents[i]!.userId === where.userId) admobSsvEvents.splice(i, 1);
        }
        return { count: before - admobSsvEvents.length };
      }),
    },
    moderationCase: {
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const row of moderationCases) {
          if (
            (where.reporterId !== undefined && row.reporterId === where.reporterId) ||
            (where.assignedModeratorId !== undefined &&
              row.assignedModeratorId === where.assignedModeratorId)
          ) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    subscriptionAuditLog: {
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const row of subscriptionAuditLogs) {
          if (row.actorId === where.actorId) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
      findMany: vi.fn(async ({ where }: any) => {
        const target = where?.after?.equals;
        const field = where?.after?.path?.[0];
        return subscriptionAuditLogs
          .filter((row) => row.after && row.after[field] === target)
          .map((row) => ({ id: row.id, after: row.after }));
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = subscriptionAuditLogs.find((r) => r.id === where.id);
        if (row) row.after = data.after;
        return row;
      }),
    },
    redemption: { updateMany: vi.fn(async () => ({ count: 0 })) },
    refreshToken: { updateMany: vi.fn(async () => ({ count: 0 })) },
    userPlaceImage: { updateMany: vi.fn(async () => ({ count: 0 })) },
    user: { delete: vi.fn(async () => ({ id: 'u-del' })) },
  };

  return {
    tx,
    state: {
      searchQueryLogs,
      syncQueues,
      dailyOpenRewards,
      admobSsvEvents,
      moderationCases,
      subscriptionAuditLogs,
    },
  };
}

describe('cleanupUnlinkedUserRecords', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureBaseUserRole.mockResolvedValue(undefined);
    mocks.listApprovedRoles.mockResolvedValue([Role.USER]);
    mocks.collectMedia.mockResolvedValue([]);
    mocks.purgeMedia.mockResolvedValue({
      found: 0,
      deleted: 0,
      notFound: 0,
      skippedOwnership: 0,
      failed: 0,
      queuedForRetry: 0,
    });
    mocks.compare.mockResolvedValue(true);
  });

  it('deletes user rows from unlinked log/reward tables and leaves other users untouched', async () => {
    const { tx, state } = createMemoryTx();
    await cleanupUnlinkedUserRecords(tx as any, 'u-del');

    expect(state.searchQueryLogs.map((r) => r.id)).toEqual(['sq-2', 'sq-3']);
    expect(state.syncQueues.map((r) => r.id)).toEqual(['sy-2']);
    expect(state.dailyOpenRewards.map((r) => r.id)).toEqual(['do-2']);
    expect(state.admobSsvEvents.map((r) => r.id)).toEqual(['ad-2']);
  });

  it('anonymizes reporter and assigned moderator fields in moderation_cases without affecting others', async () => {
    const { tx, state } = createMemoryTx();
    await cleanupUnlinkedUserRecords(tx as any, 'u-del');

    expect(state.moderationCases).toEqual([
      {
        id: 'mc-reporter',
        reporterId: null,
        reporterName: null,
        assignedModeratorId: 'u-mod',
        assignedModeratorName: 'Mod Keep',
      },
      {
        id: 'mc-mod',
        reporterId: 'u-keep',
        reporterName: 'Reporter Keep',
        assignedModeratorId: null,
        assignedModeratorName: null,
      },
      {
        id: 'mc-both',
        reporterId: null,
        reporterName: null,
        assignedModeratorId: null,
        assignedModeratorName: null,
      },
      {
        id: 'mc-other',
        reporterId: 'u-keep',
        reporterName: 'Reporter Keep',
        assignedModeratorId: 'u-mod',
        assignedModeratorName: 'Mod Keep',
      },
    ]);
  });

  it('anonymizes actorId, ipAddress, and after.vendorUserId in subscription_audit_logs', async () => {
    const { tx, state } = createMemoryTx();
    await cleanupUnlinkedUserRecords(tx as any, 'u-del');

    expect(state.subscriptionAuditLogs).toEqual([
      {
        id: 'sa-actor',
        actorId: null,
        ipAddress: null,
        action: 'SUBSCRIPTION_ACTIVATED',
        after: { planId: 'plan-1' },
      },
      {
        id: 'sa-granted',
        actorId: 'u-admin',
        ipAddress: '10.0.0.99',
        action: 'SUBSCRIPTION_GRANTED',
        after: { adminId: 'u-admin', vendorUserId: null, planId: 'plan-vendor' },
      },
      {
        id: 'sa-other',
        actorId: 'u-keep',
        ipAddress: '10.0.0.2',
        action: 'SUBSCRIPTION_GRANTED',
        after: { adminId: 'u-keep', vendorUserId: 'u-other', planId: 'plan-other' },
      },
    ]);
  });

  it('runs inside the same transaction before user.delete and keeps media cleanup working on self-delete', async () => {
    const { tx } = createMemoryTx();
    const callOrder: string[] = [];
    tx.searchQueryLog.deleteMany.mockImplementationOnce(async () => {
      callOrder.push('cleanup');
      return { count: 1 };
    });
    tx.user.delete.mockImplementationOnce(async () => {
      callOrder.push('user.delete');
      return { id: 'u-del' };
    });

    mocks.userFindUnique.mockResolvedValue({
      id: 'u-del',
      email: 'del@palsafar.test',
      password: 'hashed-password',
      permission: Role.USER,
      wallet: { palPoints: 10 },
      vendor: null,
      creatorProfile: null,
      _count: { redemptions: 0 },
    });
    mocks.collectMedia.mockResolvedValue([{ publicId: 'palsasafar/a', resourceType: 'image' }]);
    mocks.transaction.mockImplementationOnce(async (fn: any) => fn(tx));

    const result = await authService.deleteAccount('u-del', 'Secret@123', true);

    expect(callOrder).toEqual(['cleanup', 'user.delete']);
    expect(mocks.collectMedia).toHaveBeenCalledWith('u-del');
    expect(mocks.purgeMedia).toHaveBeenCalledWith(
      [{ publicId: 'palsasafar/a', resourceType: 'image' }],
      'u-del',
    );
    expect(result.deleted).toBe(true);
  });

  it('runs inside the same transaction before user.delete and keeps media cleanup working on admin delete', async () => {
    const { tx } = createMemoryTx();
    const callOrder: string[] = [];
    tx.userPlaceImage.updateMany.mockImplementationOnce(async () => {
      callOrder.push('clearReviewer');
      return { count: 0 };
    });
    tx.searchQueryLog.deleteMany.mockImplementationOnce(async () => {
      callOrder.push('cleanup');
      return { count: 1 };
    });
    tx.user.delete.mockImplementationOnce(async () => {
      callOrder.push('user.delete');
      return { id: 'u-del' };
    });

    mocks.userFindUnique.mockResolvedValue({
      id: 'u-del',
      name: 'Delete Me',
      email: 'del@palsafar.test',
      permission: Role.USER,
      activeMode: Role.USER,
    });
    mocks.collectMedia.mockResolvedValue([{ publicId: 'palsasafar/b', resourceType: 'video' }]);
    mocks.transaction.mockImplementationOnce(async (fn: any) => fn(tx));

    const result = await usersService.delete('u-del', 'u-admin');

    expect(callOrder).toEqual(['clearReviewer', 'cleanup', 'user.delete']);
    expect(mocks.collectMedia).toHaveBeenCalledWith('u-del');
    expect(mocks.purgeMedia).toHaveBeenCalledWith(
      [{ publicId: 'palsasafar/b', resourceType: 'video' }],
      'u-del',
    );
    expect(result.message).toBe('User deleted successfully');
  });
});
