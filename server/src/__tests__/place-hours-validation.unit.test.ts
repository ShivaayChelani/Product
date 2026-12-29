import { describe, expect, it } from 'vitest';
import {
  createPlaceSchema,
  updatePlaceSchema,
  validateBulkOpeningHours,
} from '../modules/places/places.validation';

const basePlace = {
  name: 'Test Waterfall',
  description: 'A scenic waterfall for validation testing.',
  latitude: 23.13,
  longitude: 79.8,
  category: 'waterfall',
};

describe('openingHoursWriteSchema (corruption guard)', () => {
  it('accepts the production per-day window shape', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: {
        Monday: [{ open: '09:00', close: '18:00' }],
        Tuesday: [{ open: '7:00am', close: '6pm' }],
        Wednesday: [],
      },
    });
    expect(res.success).toBe(true);
  });

  it('rejects zero-length windows (the audit corruption class)', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { Friday: [{ open: '07:00', close: '07:00' }] },
    });
    expect(res.success).toBe(false);
  });

  it('rejects unparseable time tokens', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { Friday: [{ open: 'garbage', close: '18:00' }] },
    });
    expect(res.success).toBe(false);
  });

  it('rejects unknown day keys the engine would ignore', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { Funday: [{ open: '09:00', close: '18:00' }] },
    });
    expect(res.success).toBe(false);
  });

  it('allows overnight windows where close is earlier than open', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { Friday: [{ open: '21:00', close: '02:00' }] },
    });
    expect(res.success).toBe(true);
  });

  it('still accepts legacy freeform strings per key', () => {
    const res = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { friday: '09:00 - 18:00', monday: 'Closed' },
    });
    expect(res.success).toBe(true);
  });

  it('auto-converts clear 24-hour markers into 00:00-23:59', () => {
    for (const token of ['24hrs', '24 Hours', 'Open 24 hours', '24 Hours (Open)', '24 hrs']) {
      const res = createPlaceSchema.safeParse({
        ...basePlace,
        openingHours: {
          Monday: [{ open: token, close: token }],
          Tuesday: [{ open: '09:00', close: '18:00' }],
          Wednesday: [],
        },
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.openingHours?.Monday).toEqual([{ open: '00:00', close: '23:59' }]);
        expect(res.data.openingHours?.Tuesday).toEqual([{ open: '09:00', close: '18:00' }]);
        expect(res.data.openingHours?.Wednesday).toEqual([]);
      }
    }

    const stringDay = updatePlaceSchema.safeParse({
      openingHours: { daily: 'Open 24 hours' },
    });
    expect(stringDay.success).toBe(true);
    if (stringDay.success) {
      expect(stringDay.data.openingHours?.daily).toEqual([{ open: '00:00', close: '23:59' }]);
    }
  });

  it('rejects unclear text in both window objects and string day entries', () => {
    for (const bad of ['Daylight hours', 'Open all day', 'Sunrise', '24 Hours*', '24 hours (as supplied)', '0.25', '08:00 sm']) {
      const objRes = createPlaceSchema.safeParse({
        ...basePlace,
        openingHours: { Monday: [{ open: bad, close: bad }] },
      });
      expect(objRes.success).toBe(false);

      const strRes = createPlaceSchema.safeParse({
        ...basePlace,
        openingHours: { Monday: bad },
      });
      expect(strRes.success).toBe(false);
    }

    const mismatched = createPlaceSchema.safeParse({
      ...basePlace,
      openingHours: { Monday: [{ open: '24hrs', close: '18:00' }] },
    });
    expect(mismatched.success).toBe(false);
  });

  it('validates and normalizes openingHours for bulk imports', () => {
    expect(validateBulkOpeningHours(undefined)).toEqual({ ok: true, openingHours: undefined });
    expect(validateBulkOpeningHours({ Monday: [{ open: '24hrs', close: '24hrs' }] })).toEqual({
      ok: true,
      openingHours: { Monday: [{ open: '00:00', close: '23:59' }] },
    });
    const bad = validateBulkOpeningHours({ Monday: [{ open: 'Daylight hours', close: 'Daylight hours' }] });
    expect(bad.ok).toBe(false);
  });
});

describe('estimatedDurationMinutes field', () => {
  it('persists through update and enforces sane bounds', () => {
    expect(updatePlaceSchema.safeParse({ estimatedDurationMinutes: 90 }).success).toBe(true);
    expect(updatePlaceSchema.safeParse({ estimatedDurationMinutes: null }).success).toBe(true);
    expect(updatePlaceSchema.safeParse({ estimatedDurationMinutes: 2 }).success).toBe(false);
    expect(updatePlaceSchema.safeParse({ estimatedDurationMinutes: 9999 }).success).toBe(false);
  });
});
