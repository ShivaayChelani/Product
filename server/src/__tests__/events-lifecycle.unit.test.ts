import { describe, expect, it } from 'vitest';
import { EventStatus, EventType } from '@prisma/client';
import { isEventPubliclyVisible } from '../modules/events/events.helpers';
import { createEventSchema } from '../modules/events/events.validation';
import {
  buildEventLifecycleCountsWhere,
  buildEventLifecycleWhere,
  deriveEventLifecycle,
  isAdminEventDeletable,
} from '../modules/events/events.lifecycle';
import { publicEventWhere, publicEventSqlConditions } from '../modules/events/events-public-visibility';

describe('event lifecycle', () => {
  const approved = {
    status: 'APPROVED',
    startDate: '2026-10-10T00:00:00.000Z',
    endDate: '2026-10-12T00:00:00.000Z',
    startTime: '09:30',
    endTime: '18:00',
  };

  it('uses inclusive start and exclusive end instants for approved events', () => {
    expect(deriveEventLifecycle(approved, new Date('2026-10-10T09:29:59.999Z'))).toBe('UPCOMING');
    expect(deriveEventLifecycle(approved, new Date('2026-10-10T09:30:00.000Z'))).toBe('LIVE');
    expect(deriveEventLifecycle(approved, new Date('2026-10-12T17:59:59.999Z'))).toBe('LIVE');
    expect(deriveEventLifecycle(approved, new Date('2026-10-12T18:00:00.000Z'))).toBe('ENDED');
    expect(deriveEventLifecycle({ ...approved, status: 'PENDING' }, new Date('2026-10-10T12:00:00.000Z'))).toBeNull();
  });

  it('treats a date-only end date as inclusive through the end of that UTC day', () => {
    const event = { ...approved, startTime: null, endTime: null };
    expect(deriveEventLifecycle(event, new Date('2026-10-12T23:59:59.999Z'))).toBe('LIVE');
    expect(deriveEventLifecycle(event, new Date('2026-10-13T00:00:00.000Z'))).toBe('ENDED');
  });

  it('builds approved-only filters and three independent count filters', () => {
    const now = new Date('2026-10-10T12:00:00.000Z');
    expect(buildEventLifecycleWhere('UPCOMING', now)).toMatchObject({
      status: 'APPROVED',
      OR: expect.any(Array),
    });
    expect(buildEventLifecycleWhere('LIVE', now)).toMatchObject({
      status: 'APPROVED',
      AND: expect.any(Array),
    });
    expect(buildEventLifecycleWhere('ENDED', now)).toMatchObject({
      status: 'APPROVED',
      OR: expect.any(Array),
    });
    expect(Object.keys(buildEventLifecycleCountsWhere(now))).toEqual(['LIVE', 'UPCOMING', 'ENDED']);
  });

  it('permits cleanup only for terminal states and completed approved events', () => {
    const now = new Date('2026-10-10T18:00:00.000Z');
    const ended = {
      status: EventStatus.APPROVED,
      startDate: new Date('2026-10-10T00:00:00.000Z'),
      endDate: new Date('2026-10-10T00:00:00.000Z'),
      startTime: '09:30',
      endTime: '18:00',
    };

    expect(isAdminEventDeletable(ended, now)).toBe(true);
    expect(isAdminEventDeletable(ended, new Date('2026-10-10T17:59:59.999Z'))).toBe(false);
    expect(isAdminEventDeletable({ ...ended, status: EventStatus.PENDING }, now)).toBe(false);
    expect(isAdminEventDeletable({ ...ended, status: EventStatus.REJECTED }, now)).toBe(true);
    expect(isAdminEventDeletable({ ...ended, status: EventStatus.CANCELLED }, now)).toBe(true);
    expect(isAdminEventDeletable({ ...ended, status: EventStatus.EXPIRED }, now)).toBe(true);
  });

  it('treats a missing end time as the end of the inclusive final day', () => {
    const event = {
      status: EventStatus.APPROVED,
      startDate: new Date('2026-10-10T00:00:00.000Z'),
      endDate: new Date('2026-10-10T00:00:00.000Z'),
      startTime: null,
      endTime: null,
    };
    expect(isAdminEventDeletable(event, new Date('2026-10-10T23:59:59.999Z'))).toBe(false);
    expect(isAdminEventDeletable(event, new Date('2026-10-11T00:00:00.000Z'))).toBe(true);
  });

  it('excludes soft-deleted events from Prisma, SQL, and detail visibility rules', () => {
    expect(publicEventWhere(new Date('2026-10-10T12:00:00.000Z'))).toMatchObject({ deletedAt: null });
    expect(publicEventSqlConditions(new Date('2026-10-10T12:00:00.000Z')).sql).toContain('e.deleted_at IS NULL');
    expect(buildEventLifecycleWhere('ENDED', new Date('2026-10-10T12:00:00.000Z'))).toMatchObject({
      deletedAt: null,
    });
    expect(isEventPubliclyVisible({
      status: EventStatus.APPROVED,
      endDate: new Date('2026-10-12T00:00:00.000Z'),
      deletedAt: new Date('2026-10-10T12:00:00.000Z'),
    }, new Date('2026-10-10T12:00:00.000Z'))).toBe(false);
  });

  it('isolates and excludes QA and test fixture events from public feeds', () => {
    const validDate = new Date('2027-03-15T00:00:00.000Z');
    const now = new Date('2026-10-10T12:00:00.000Z');

    // PALSAFAR QA EVENT 55987017 must be blocked
    expect(isEventPubliclyVisible({
      title: 'PALSAFAR QA EVENT 55987017',
      status: EventStatus.APPROVED,
      endDate: validDate,
      deletedAt: null,
    }, now)).toBe(false);

    // Test events must be blocked
    expect(isEventPubliclyVisible({
      title: 'PALSAFAR HOME LIVE EVENT TEST 20261008-0138',
      status: EventStatus.APPROVED,
      endDate: validDate,
      deletedAt: null,
    }, now)).toBe(false);

    // Real events with partial letter overlap must NOT be blocked
    expect(isEventPubliclyVisible({
      title: 'Qatar Cultural Exhibition',
      status: EventStatus.APPROVED,
      endDate: validDate,
      deletedAt: null,
    }, now)).toBe(true);

    expect(isEventPubliclyVisible({
      title: 'Taste of Jabalpur Food Carnival',
      status: EventStatus.APPROVED,
      endDate: validDate,
      deletedAt: null,
    }, now)).toBe(true);

    // SQL and Prisma where clauses must include test exclusions
    expect(publicEventSqlConditions(now).sql).toContain('e.title !~*');
    expect(publicEventWhere(now)).toHaveProperty('NOT');
  });

  it('allows overnight endTime across consecutive days and rejects equal/earlier endTime on the same day', () => {
    const overnight = createEventSchema.safeParse({
      title: 'New Year Party',
      eventType: EventType.OTHER,
      startDate: '2026-12-31',
      endDate: '2027-01-01',
      startTime: '22:00',
      endTime: '01:00',
      latitude: 23.1815,
      longitude: 79.9864,
    });
    expect(overnight.success).toBe(true);

    const sameDayInvalid = createEventSchema.safeParse({
      title: 'New Year Party',
      eventType: EventType.OTHER,
      startDate: '2026-12-31',
      endDate: '2026-12-31',
      startTime: '22:00',
      endTime: '01:00',
      latitude: 23.1815,
      longitude: 79.9864,
    });
    expect(sameDayInvalid.success).toBe(false);
    if (!sameDayInvalid.success) {
      expect(sameDayInvalid.error.issues.some((i) => i.path.includes('endTime'))).toBe(true);
    }
  });
});
