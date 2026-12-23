import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    place: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    wallet: {
      upsert: vi.fn(),
    },
  },
}));

vi.mock('../config/database', () => ({
  prisma: prismaMock,
  isDatabaseShuttingDown: vi.fn(() => false),
  checkDatabaseReadiness: vi.fn(async () => ({ ready: true, latencyMs: 2 })),
}));

vi.mock('../modules/audit/audit.service', () => ({
  auditService: {
    log: vi.fn(async () => undefined),
  },
}));

vi.mock('../modules/notifications/notification.service', () => ({
  notificationService: {
    sendToUser: vi.fn(async () => undefined),
  },
}));

import { cache, cacheKey } from '../config/cache';
import { AppEvents, eventBus } from '../config/events';
import { placesCrudService } from '../modules/places/services/places.crud.service';

describe('Master Update: MemoryCache bounds & public places list caching', () => {
  beforeEach(async () => {
    await cache.flush();
    vi.clearAllMocks();
  });

  it('bounds cache size to MAX_ENTRIES (5000) when flooded with unique keys', async () => {
    for (let i = 0; i < 5120; i++) {
      await cache.set(`places:flood:${i}`, { ok: i }, 60);
    }
    expect(cache.stats.size).toBeLessThanOrEqual(5000);
    expect(await cache.get('places:flood:0')).toBeNull();
    expect(await cache.get('places:flood:5119')).toEqual({ ok: 5119 });
  });

  it('prunes expired keys before evicting active keys under capacity pressure', async () => {
    await cache.set('places:expired:a', { v: 1 }, -1);
    for (let i = 0; i < 4999; i++) {
      await cache.set(`places:live:${i}`, i, 60);
    }
    await cache.set('places:live:last', 'keep', 60);
    await cache.set('places:live:extra', 'keep2', 60);

    expect(await cache.get('places:expired:a')).toBeNull();
    expect(await cache.get('places:live:extra')).toBe('keep2');
  });

  it('caches anonymous public places.list queries and bypasses cache for admin/authenticated viewers', async () => {
    const samplePlace = {
      id: 'place-1',
      name: 'Taj Mahal',
      slug: 'taj-mahal',
      shortDescription: null,
      description: 'Monument',
      latitude: 27.1751,
      longitude: 78.0421,
      category: 'MONUMENT',
      images: [],
      thumbnail: null,
      tags: [],
      city: 'Agra',
      state: 'Uttar Pradesh',
      country: 'India',
      rating: 4.9,
      reviewCount: 100,
      hiddenGemScore: 0,
      popularityScore: 100,
      verificationLevel: 3,
      bestTimeToVisit: null,
      bestTimeReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prismaMock.place.findMany.mockResolvedValue([samplePlace]);
    prismaMock.place.count.mockResolvedValue(1);

    const r1 = await placesCrudService.list({ page: '1', limit: '20' });
    const r2 = await placesCrudService.list({ page: '1', limit: '20' });

    expect(r1.data).toHaveLength(1);
    expect(r2.data).toHaveLength(1);
    expect(prismaMock.place.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.place.count).toHaveBeenCalledTimes(1);

    // Admin viewer bypasses cache and hits live DB.
    await placesCrudService.list({ page: '1', limit: '20' }, { isAdmin: true, userId: 'admin-1' });
    expect(prismaMock.place.findMany).toHaveBeenCalledTimes(2);

    // Pattern invalidation clears cached list entries cleanly.
    await cache.delPattern(cacheKey('places', 'list'));
    await placesCrudService.list({ page: '1', limit: '20' });
    expect(prismaMock.place.findMany).toHaveBeenCalledTimes(3);
  });

  it('invalidates all places:* discovery caches (map, nearby, list, recommendations) when a place is deleted or updated', async () => {
    await cache.set('places:list:1:20:::::', { rows: ['x'], total: 1 }, 60);
    await cache.set('places:nearby:27.1751:78.0421:5000:all', { data: ['x'], total: 1 }, 60);
    await cache.set('places:map:27.0:27.2:78.0:78.2:12:all:all:start', { places: ['x'] }, 60);
    await cache.set('places:recommendations:p1', ['x'], 60);

    eventBus.emit(AppEvents.PLACE_DELETED, {
      placeId: 'p1',
      actorId: 'admin-1',
      previous: { name: 'Old Place' },
    });

    // Wait a microtask for async event handler
    await new Promise((r) => setTimeout(r, 20));

    expect(await cache.get('places:list:1:20:::::')).toBeNull();
    expect(await cache.get('places:nearby:27.1751:78.0421:5000:all')).toBeNull();
    expect(await cache.get('places:map:27.0:27.2:78.0:78.2:12:all:all:start')).toBeNull();
    expect(await cache.get('places:recommendations:p1')).toBeNull();
  });
});
