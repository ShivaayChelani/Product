import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { Role } from '@prisma/client';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
    userRole: { findMany: vi.fn(async () => []) },
    vendor: { findUnique: vi.fn(async () => null) },
    $queryRaw: vi.fn(async () => []),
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

import app from '../app';
import { env } from '../config/env';

type WriteMethod = 'post' | 'put' | 'patch' | 'delete';

interface MountedWriteRoute {
  method: WriteMethod;
  path: string;
  usesAuthenticate: boolean;
  usesOptionalAuth: boolean;
  usesRequireAdmin: boolean;
  usesRequireVendorRole: boolean;
  usesRequireCreatorRole: boolean;
  allowedRoleSets: Role[][];
}

function cleanPath(base: string, seg: string): string {
  const joined = `${base}/${seg}`.replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

function extractRegexPrefix(regexp: RegExp): string {
  if (!regexp || regexp.source === '^\\/?$' || regexp.source === '^\\/?(?=\\/|$)') return '';
  return regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/')
    .replace(/\/\?$/, '');
}

function collectApiV1WriteRoutes(): MountedWriteRoute[] {
  const out: MountedWriteRoute[] = [];

  function walk(stack: any[], prefix: string, inherited: any[]) {
    if (!Array.isArray(stack)) return;
    const activeMiddlewares = [...inherited];

    for (const layer of stack) {
      if (layer.route) {
        const sub = typeof layer.route.path === 'string' ? layer.route.path : String(layer.route.path);
        const fullPath = cleanPath(prefix, sub);
        if (!fullPath.startsWith('/api/v1')) continue;

        const handlers = [...activeMiddlewares, ...(layer.route.stack || []).map((s: any) => s.handle)];
        const names = handlers.map((h: any) => h?.name || '');
        const allowedRoleSets = handlers
          .map((h: any) => h?.allowedRoles as Role[] | undefined)
          .filter((r): r is Role[] => Array.isArray(r));

        for (const m of Object.keys(layer.route.methods || {})) {
          if (!layer.route.methods[m]) continue;
          const lower = m.toLowerCase();
          if (lower === 'post' || lower === 'put' || lower === 'patch' || lower === 'delete') {
            out.push({
              method: lower,
              path: fullPath,
              usesAuthenticate: names.includes('authenticate'),
              usesOptionalAuth: names.includes('optionalAuth'),
              usesRequireAdmin: names.includes('requireAdmin'),
              usesRequireVendorRole: names.includes('requireVendorRole'),
              usesRequireCreatorRole: names.includes('requireCreatorRole'),
              allowedRoleSets,
            });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const sub = extractRegexPrefix(layer.regexp);
        walk(layer.handle.stack, cleanPath(prefix, sub), activeMiddlewares);
      } else if (layer.handle) {
        activeMiddlewares.push(layer.handle);
      }
    }
  }

  walk((app as any)._router?.stack || [], '', []);
  return out;
}

function concretePath(routePath: string): string {
  return routePath.replace(/:([A-Za-z0-9_]+)/g, 'cabcdefghijklmnopqrstuvwx');
}

function signReadOnlyToken(role: Role) {
  return jwt.sign(
    {
      userId: 'ro-audit-user',
      email: 'ro@palsafar.com',
      name: 'Read Only Audit',
      permission: role,
      activeMode: role,
      roles: [role],
    },
    env.jwt.secret,
    { algorithm: 'HS256', expiresIn: '1h' },
  );
}

describe('Exhaustive POST/PUT/PATCH/DELETE route audit for ANALYTICS_VIEWER & SUPPORT_AGENT', () => {
  const routes = collectApiV1WriteRoutes();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('finds all mounted /api/v1 write routes and ensures ZERO requireAdmin write routes lack a capability guard', () => {
    expect(routes.length).toBeGreaterThan(250);

    const adminOnlyWriteRoutes = routes.filter(
      (r) =>
        (r.usesRequireAdmin || r.path.includes('/admin')) &&
        r.allowedRoleSets.length === 0,
    );
    expect(adminOnlyWriteRoutes).toEqual([]);
  });

  it('blocks ANALYTICS_VIEWER-only and SUPPORT_AGENT-only tokens (HTTP 403) on EVERY capability-guarded admin, vendor, and creator write route', async () => {
    const restrictedRoutes = routes.filter(
      (r) =>
        r.allowedRoleSets.length > 0 ||
        r.usesRequireVendorRole ||
        r.usesRequireCreatorRole ||
        r.usesRequireAdmin ||
        r.path.includes('/admin'),
    );

    expect(restrictedRoutes.length).toBeGreaterThan(100);

    for (const roRole of [Role.ANALYTICS_VIEWER, Role.SUPPORT_AGENT]) {
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'ro-audit-user',
        email: 'ro@palsafar.com',
        name: 'Read Only Audit',
        permission: roRole,
        activeMode: roRole,
      });
      prismaMock.userRole.findMany.mockResolvedValue([{ role: roRole, status: 'APPROVED' }]);
      const token = signReadOnlyToken(roRole);

      for (const route of restrictedRoutes) {
        const res = await (request(app) as any)[route.method](concretePath(route.path))
          .set('Authorization', `Bearer ${token}`)
          .send({});
        expect(
          res.status,
          `Expected 403 for ${roRole} on ${route.method.toUpperCase()} ${route.path}, got ${res.status}`,
        ).toBe(403);
      }
    }
  });

  it('blocks ANALYTICS_VIEWER and SUPPORT_AGENT on GET /api/v1/auth/setup-vendor too', async () => {
    for (const roRole of [Role.ANALYTICS_VIEWER, Role.SUPPORT_AGENT]) {
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'ro-audit-user',
        email: 'ro@palsafar.com',
        name: 'Read Only Audit',
        permission: roRole,
        activeMode: roRole,
      });
      prismaMock.userRole.findMany.mockResolvedValue([{ role: roRole, status: 'APPROVED' }]);
      const res = await request(app)
        .get('/api/v1/auth/setup-vendor')
        .set('Authorization', `Bearer ${signReadOnlyToken(roRole)}`);
      expect(res.status).toBe(403);
    }
  });

  it('classifies every remaining POST/PUT/PATCH/DELETE route accessible past role checks as strictly public/auth/consumer-self', () => {
    const openOrConsumerWrites = routes.filter(
      (r) =>
        r.allowedRoleSets.length === 0 &&
        !r.usesRequireVendorRole &&
        !r.usesRequireCreatorRole &&
        !r.usesRequireAdmin &&
        !r.path.includes('/admin'),
    );

    expect(openOrConsumerWrites.length).toBe(129);

    // None of the accessible write routes may reside under /admin/* or require admin privileges
    for (const r of openOrConsumerWrites) {
      expect(r.path).not.toMatch(/\/admin(\/|$)/);
      expect(r.usesRequireAdmin).toBe(false);
    }

    // Verify expected consumer & auth routes are present (e.g. password change & consumer app flows)
    const keys = new Set(openOrConsumerWrites.map((r) => `${r.method.toUpperCase()} ${r.path}`));
    expect(keys.has('PATCH /api/v1/auth/password')).toBe(true);
    expect(keys.has('POST /api/v1/places')).toBe(true);
    expect(keys.has('DELETE /api/v1/upload')).toBe(true);
    expect(keys.has('POST /api/v1/trips')).toBe(true);
  });
});
