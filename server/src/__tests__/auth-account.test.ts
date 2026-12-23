import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app';
import { prisma } from '../config/database';
import { getPublishedLegalVersions, legalAcceptancePayload } from './helpers/legal';

describe('Auth account security — change password & delete account', () => {
  const password = 'AccountTest@123';
  const newPassword = 'AccountTest@456';
  let email = '';
  let userId = '';
  let accessToken = '';

  beforeAll(async () => {
    const versions = await getPublishedLegalVersions();
    email = `acct-security-${Date.now()}@example.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        name: 'Account Security',
        password,
        ...legalAcceptancePayload(versions),
      });
    expect(reg.status).toBe(201);
    userId = reg.body.data.user.id;
    accessToken = reg.body.data.accessToken;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.searchQueryLog.deleteMany({ where: { userId } }).catch(() => undefined);
      await prisma.syncQueue.deleteMany({ where: { userId } }).catch(() => undefined);
      await prisma.dailyOpenReward.deleteMany({ where: { userId } }).catch(() => undefined);
      await prisma.adMobSsvEvent.deleteMany({ where: { userId } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
    }
    await prisma.moderationCase.deleteMany({ where: { caseIdentifier: { startsWith: 'acct-del-test-' } } }).catch(() => undefined);
    await prisma.subscriptionAuditLog.deleteMany({ where: { entityId: { startsWith: 'acct-del-test-' } } }).catch(() => undefined);
  });

  it('changes password, revokes refresh sessions, and requires the new password to login', async () => {
    const change = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: password, newPassword });
    expect(change.status).toBe(200);

    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password });
    expect(oldLogin.status).toBe(401);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword });
    expect(login.status).toBe(200);
    accessToken = login.body.data.accessToken;
  });

  it('returns deletion warnings and permanently deletes the account after password confirmation', async () => {
    const suffix = `acct-del-test-${Date.now()}`;
    await prisma.searchQueryLog.create({
      data: { query: suffix, userId, resultCount: 0 },
    });
    await prisma.syncQueue.create({
      data: { userId, action: 'CHECK_IN', entityType: 'Place', payload: {} },
    });
    await prisma.dailyOpenReward.create({
      data: { userId, rewardDate: '2026-12-23', rewardType: 'DAILY_OPEN', points: 5 },
    });
    await prisma.adMobSsvEvent.create({
      data: { transactionId: suffix, userId, adUnit: 'test-unit' },
    });
    await prisma.moderationCase.create({
      data: {
        caseIdentifier: `${suffix}-reporter`,
        caseType: 'REVIEW',
        entityId: 'entity-1',
        reporterId: userId,
        reporterName: 'Account Security',
        assignedModeratorId: 'other-mod',
        assignedModeratorName: 'Other Mod',
      },
    });
    await prisma.moderationCase.create({
      data: {
        caseIdentifier: `${suffix}-mod`,
        caseType: 'REVIEW',
        entityId: 'entity-2',
        reporterId: 'other-user',
        reporterName: 'Other User',
        assignedModeratorId: userId,
        assignedModeratorName: 'Account Security',
      },
    });
    const actorLog = await prisma.subscriptionAuditLog.create({
      data: {
        actorId: userId,
        ipAddress: '127.0.0.1',
        action: 'SUBSCRIPTION_ACTIVATED',
        entityType: 'UserSubscription',
        entityId: `${suffix}-actor`,
      },
    });
    const grantedLog = await prisma.subscriptionAuditLog.create({
      data: {
        actorId: 'admin-keep',
        ipAddress: '127.0.0.2',
        action: 'SUBSCRIPTION_GRANTED',
        entityType: 'UserSubscription',
        entityId: `${suffix}-granted`,
        after: { adminId: 'admin-keep', vendorUserId: userId, planId: 'plan-x' },
      },
    });

    const info = await request(app)
      .get('/api/v1/auth/account/deletion-info')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(info.status).toBe(200);
    expect(info.body.data.canSelfDelete).toBe(true);
    expect(typeof info.body.data.palPoints).toBe('number');

    const deleted = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: newPassword, confirmDeletion: true });
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.deleted).toBe(true);

    const gone = await prisma.user.findUnique({ where: { id: userId } });
    expect(gone).toBeNull();

    expect(await prisma.searchQueryLog.count({ where: { userId } })).toBe(0);
    expect(await prisma.syncQueue.count({ where: { userId } })).toBe(0);
    expect(await prisma.dailyOpenReward.count({ where: { userId } })).toBe(0);
    expect(await prisma.adMobSsvEvent.count({ where: { userId } })).toBe(0);

    const mcReporter = await prisma.moderationCase.findUnique({
      where: { caseIdentifier: `${suffix}-reporter` },
    });
    expect(mcReporter?.reporterId).toBeNull();
    expect(mcReporter?.reporterName).toBeNull();
    expect(mcReporter?.assignedModeratorId).toBe('other-mod');
    expect(mcReporter?.assignedModeratorName).toBe('Other Mod');

    const mcMod = await prisma.moderationCase.findUnique({
      where: { caseIdentifier: `${suffix}-mod` },
    });
    expect(mcMod?.assignedModeratorId).toBeNull();
    expect(mcMod?.assignedModeratorName).toBeNull();
    expect(mcMod?.reporterId).toBe('other-user');
    expect(mcMod?.reporterName).toBe('Other User');

    const saActor = await prisma.subscriptionAuditLog.findUnique({ where: { id: actorLog.id } });
    expect(saActor?.actorId).toBeNull();
    expect(saActor?.ipAddress).toBeNull();

    const saGranted = await prisma.subscriptionAuditLog.findUnique({ where: { id: grantedLog.id } });
    expect(saGranted?.actorId).toBe('admin-keep');
    expect((saGranted?.after as Record<string, unknown>)?.vendorUserId).toBeNull();

    userId = '';

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword });
    expect(login.status).toBe(401);
  });
});
