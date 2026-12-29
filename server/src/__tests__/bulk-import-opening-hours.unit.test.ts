import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('../config/database', () => ({
  prisma: {
    place: {
      findMany: h.findMany,
      findUnique: h.findUnique,
      create: h.create,
      update: h.update,
    },
    $transaction: h.transaction,
  },
}));

import { placesBulkService } from '../modules/places/services/places.bulk.service';

const baseRow = {
  name: 'Nagchoon Park',
  city: 'Khandwa',
  state: 'Madhya Pradesh',
  category: 'park',
  latitude: 21.825,
  longitude: 76.352,
};

describe('placesBulkService.bulkImport (opening hours gate)', () => {
  beforeEach(() => {
    h.findMany.mockReset().mockResolvedValue([]);
    h.findUnique.mockReset().mockResolvedValue(null);
    h.create.mockReset().mockResolvedValue({ id: 'created-place-id' });
    h.update.mockReset().mockResolvedValue({ id: 'updated-place-id' });
    h.transaction.mockReset().mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  });

  it('auto-converts clear 24-hour entries to 00:00-23:59 before saving', async () => {
    const res = await placesBulkService.bulkImport([
      {
        ...baseRow,
        openingHours: {
          Monday: [{ open: '24hrs', close: '24hrs' }],
          Tuesday: [{ open: 'Open 24 hours', close: 'Open 24 hours' }],
        },
      },
    ]);
    expect(res.created).toBe(1);
    expect(res.errors).toBe(0);
    const [createCall] = h.create.mock.calls[0];
    expect(createCall.data.openingHours).toEqual({
      Monday: [{ open: '00:00', close: '23:59' }],
      Tuesday: [{ open: '00:00', close: '23:59' }],
    });
  });

  it('rejects unclear or corrupted openingHours rows instead of writing them', async () => {
    const res = await placesBulkService.bulkImport([
      {
        ...baseRow,
        name: 'Unclear Spot',
        openingHours: { Monday: [{ open: 'Daylight hours', close: 'Daylight hours' }] },
      },
      {
        ...baseRow,
        name: 'Zero Length Spot',
        latitude: 22.1,
        longitude: 76.5,
        openingHours: { Monday: [{ open: '00:00', close: '00:00' }] },
      },
      {
        ...baseRow,
        name: 'Valid Spot',
        latitude: 22.5,
        longitude: 76.9,
        openingHours: { Monday: [{ open: '09:00', close: '18:00' }] },
      },
    ]);
    expect(res.created).toBe(1);
    expect(res.errors).toBe(2);
    expect(res.errorDetails.map((e) => e.name)).toEqual(['Unclear Spot', 'Zero Length Spot']);
    expect(res.errorDetails[0].error).toMatch(/Invalid opening hours/i);
  });
});
