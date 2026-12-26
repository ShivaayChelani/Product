import { AuditAction } from '@prisma/client';
import { prisma } from '../../config/database';
import { getPaginationParams, paginatedResponse } from '../../shared/utils/pagination';
import { toCsv } from '../../shared/utils/csv';

const AUDIT_ACTION_VALUES = Object.values(AuditAction) as string[];

export const auditService = {
  async log(
    action: AuditAction,
    entityType: string,
    entityId: string,
    actorId: string,
    placeId?: string | null,
    previous?: Record<string, any> | null,
    newValues?: Record<string, any> | null,
  ) {
    await prisma.auditLog.create({
      data: {
        action,
        entityType,
        entityId,
        actorId,
        placeId: placeId || null,
        previous: previous || undefined,
        newValues: newValues || undefined,
      },
    });
  },

  async list(query: {
    page?: string;
    limit?: string;
    entityType?: string;
    entityId?: string;
    action?: string;
    search?: string;
    from?: string;
    to?: string;
    sortBy?: string;
    sortOrder?: string;
  }) {
    const pagination = getPaginationParams(query);
    const where: any = {};

    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.action && AUDIT_ACTION_VALUES.includes(query.action)) {
      where.action = query.action;
    }

    if (query.search) {
      const needle = query.search.trim();
      const matchingActions = AUDIT_ACTION_VALUES.filter((action) =>
        action.toLowerCase().includes(needle.toLowerCase()),
      );
      const or: any[] = [
        { entityType: { contains: needle, mode: 'insensitive' } },
        { entityId: { contains: needle } },
      ];
      if (matchingActions.length > 0) {
        or.push({ action: { in: matchingActions } });
      }
      where.OR = or;
    }

    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = new Date(query.from);
      if (query.to) where.createdAt.lte = new Date(query.to + 'T23:59:59.999Z');
    }

    const orderBy: any = {};
    if (query.sortBy === 'createdAt') {
      orderBy.createdAt = query.sortOrder === 'asc' ? 'asc' : 'desc';
    } else {
      orderBy.createdAt = 'desc';
    }

    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy,
        include: {
          actor: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return paginatedResponse(data, total, pagination);
  },

  async getDistinctActions() {
    const result = await prisma.auditLog.findMany({
      select: { action: true },
      distinct: ['action'],
      orderBy: { action: 'asc' },
    });
    return result.map(r => r.action);
  },

  async getDistinctEntityTypes() {
    const result = await prisma.auditLog.findMany({
      select: { entityType: true },
      distinct: ['entityType'],
      orderBy: { entityType: 'asc' },
    });
    return result.map(r => r.entityType);
  },

  async exportCSV(query: {
    entityType?: string;
    action?: string;
    from?: string;
    to?: string;
  }) {
    const where: any = {};
    if (query.entityType) where.entityType = query.entityType;
    if (query.action && AUDIT_ACTION_VALUES.includes(query.action)) {
      where.action = query.action;
    }
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = new Date(query.from);
      if (query.to) where.createdAt.lte = new Date(query.to + 'T23:59:59.999Z');
    }

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { actor: { select: { name: true, email: true } } },
      take: 10000,
    });

    return toCsv(
      ['ID', 'Action', 'Entity Type', 'Entity ID', 'Actor Name', 'Actor Email', 'Previous Values', 'New Values', 'Created At'],
      logs.map((l) => [
        l.id,
        l.action,
        l.entityType,
        l.entityId,
        l.actor?.name || '',
        l.actor?.email || '',
        l.previous ? JSON.stringify(l.previous) : '',
        l.newValues ? JSON.stringify(l.newValues) : '',
        l.createdAt,
      ]),
    );
  },
};
