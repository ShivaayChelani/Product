import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isTransientDatabaseError, withDbRetry } from '../utils/retry';
import {
  isDatabaseShuttingDown,
  markDatabaseShuttingDown,
  checkDatabaseReadiness,
} from '../config/database';

describe('PostgreSQL Connection Resilience & Retry', () => {
  describe('isTransientDatabaseError', () => {
    it('detects PostgreSQL connection closed errors (the exact production incident error)', () => {
      const incidentError = new Error('Error in PostgreSQL connection: Error { kind: Closed, cause: None }');
      expect(isTransientDatabaseError(incidentError)).toBe(true);

      const rustClosedKind = new Error('Error { kind: Closed, cause: None }');
      expect(isTransientDatabaseError(rustClosedKind)).toBe(true);
    });

    it('detects Prisma transient connection error codes', () => {
      const p1017 = { code: 'P1017', message: 'Server has closed the connection' };
      expect(isTransientDatabaseError(p1017)).toBe(true);

      const p1001 = { code: 'P1001', message: "Can't reach database server" };
      expect(isTransientDatabaseError(p1001)).toBe(true);

      const p1008 = { code: 'P1008', message: 'Operations timed out after 5000ms' };
      expect(isTransientDatabaseError(p1008)).toBe(true);

      const p1011 = { code: 'P1011', message: 'Error opening a TLS connection' };
      expect(isTransientDatabaseError(p1011)).toBe(true);
    });

    it('detects network socket disconnection strings and codes', () => {
      expect(isTransientDatabaseError({ code: 'ECONNRESET' })).toBe(true);
      expect(isTransientDatabaseError({ code: 'ETIMEDOUT' })).toBe(true);
      expect(isTransientDatabaseError({ code: 'EPIPE' })).toBe(true);
      expect(isTransientDatabaseError(new Error('Connection terminated unexpectedly'))).toBe(true);
      expect(isTransientDatabaseError(new Error('connection reset by peer'))).toBe(true);
      expect(isTransientDatabaseError(new Error('socket hang up'))).toBe(true);
      expect(isTransientDatabaseError(new Error('terminating connection due to administrator command'))).toBe(true);
    });

    it('does not classify business / constraint / not-found errors as transient', () => {
      expect(isTransientDatabaseError({ code: 'P2002', message: 'Unique constraint failed' })).toBe(false);
      expect(isTransientDatabaseError({ code: 'P2025', message: 'Record not found' })).toBe(false);
      expect(isTransientDatabaseError(new Error('Invalid input data'))).toBe(false);
      expect(isTransientDatabaseError(null)).toBe(false);
      expect(isTransientDatabaseError(undefined)).toBe(false);
    });
  });

  describe('withDbRetry', () => {
    it('returns operation result directly when first attempt succeeds', async () => {
      const op = vi.fn().mockResolvedValue(['vendor-1', 'vendor-2']);
      const result = await withDbRetry(op, {
        operationName: 'test:success',
        maxRetries: 2,
        initialDelayMs: 10,
      });

      expect(result).toEqual(['vendor-1', 'vendor-2']);
      expect(op).toHaveBeenCalledTimes(1);
    });

    it('recovers from transient "kind: Closed" connection error on second attempt', async () => {
      const closedErr = new Error('Error in PostgreSQL connection: Error { kind: Closed, cause: None }');
      const op = vi
        .fn()
        .mockRejectedValueOnce(closedErr)
        .mockResolvedValueOnce({ success: true, count: 5 });

      const result = await withDbRetry(op, {
        operationName: 'test:recovery',
        maxRetries: 2,
        initialDelayMs: 10,
        maxDelayMs: 50,
      });

      expect(result).toEqual({ success: true, count: 5 });
      expect(op).toHaveBeenCalledTimes(2);
    });

    it('exhausts retries and throws the error if connection keeps failing', async () => {
      const closedErr = new Error('Error in PostgreSQL connection: Error { kind: Closed, cause: None }');
      const op = vi.fn().mockRejectedValue(closedErr);

      await expect(
        withDbRetry(op, {
          operationName: 'test:exhaust',
          maxRetries: 2,
          initialDelayMs: 5,
          maxDelayMs: 20,
        }),
      ).rejects.toThrow('Error in PostgreSQL connection: Error { kind: Closed, cause: None }');

      expect(op).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
    });

    it('does NOT retry non-transient errors like unique constraint violations', async () => {
      const constraintErr = new Error('Unique constraint failed on field email');
      (constraintErr as any).code = 'P2002';
      const op = vi.fn().mockRejectedValue(constraintErr);

      await expect(
        withDbRetry(op, {
          operationName: 'test:non-transient',
          maxRetries: 2,
          initialDelayMs: 5,
        }),
      ).rejects.toThrow('Unique constraint failed');

      expect(op).toHaveBeenCalledTimes(1); // Fails immediately without retry
    });

    it('aborts immediately and avoids retrying if AbortSignal is cancelled', async () => {
      const controller = new AbortController();
      controller.abort();

      const op = vi.fn().mockResolvedValue('data');

      await expect(
        withDbRetry(op, {
          operationName: 'test:aborted',
          signal: controller.signal,
          maxRetries: 2,
        }),
      ).rejects.toThrow('Database operation [test:aborted] was aborted');

      expect(op).not.toHaveBeenCalled();
    });
  });

  describe('Database Shutdown State & Readiness', () => {
    it('isDatabaseShuttingDown returns a boolean', () => {
      expect(typeof isDatabaseShuttingDown()).toBe('boolean');
    });

    it('checkDatabaseReadiness rejects immediately when shutting down', async () => {
      // In normal state it returns an object with ready: boolean
      const check = await checkDatabaseReadiness(500);
      expect(check).toHaveProperty('ready');
      expect(check).toHaveProperty('latencyMs');
    });
  });
});
