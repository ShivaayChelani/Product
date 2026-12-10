import { Prisma } from '@prisma/client';
import { logger } from '../config/logger';

/** Prisma + Node infra errors that may succeed on retry — never assertion failures. */
const RETRYABLE_ERROR_CODES = new Set([
  'P1017', // Server has closed the connection
  'P1001', // Can't reach database server
  'P1008', // Operations timed out
  'P1011', // Error opening a TLS connection
]);

const TRANSIENT_ERROR_PATTERNS = [
  'kind: closed',
  'kind:closed',
  'error { kind: closed',
  'error in postgresql connection',
  'server has closed the connection',
  'connection pool timeout',
  "can't reach database",
  'cant reach database',
  'econnreset',
  'econnrefused',
  'etimedout',
  'epipe',
  'socket hang up',
  'connection reset',
  'connection reset by peer',
  'connection closed',
  'connection terminated unexpectedly',
  'terminating connection due to administrator command',
  'ssl connection has been closed unexpectedly',
  'response from the engine was empty',
  'broken pipe',
  'neondberror',
  'database is shutting down',
];

export function isTransientDatabaseError(err: unknown): boolean {
  if (!err) return false;

  const rawCode = (err as any)?.code;
  if (rawCode && RETRYABLE_ERROR_CODES.has(String(rawCode))) {
    return true;
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }

  const parts: string[] = [];
  if (typeof err === 'object') {
    const anyErr = err as any;
    if (anyErr.message) parts.push(String(anyErr.message));
    if (anyErr.name) parts.push(String(anyErr.name));
    if (anyErr.code) parts.push(String(anyErr.code));
    if (anyErr.cause) {
      parts.push(typeof anyErr.cause === 'string' ? anyErr.cause : anyErr.cause?.message || '');
    }
  } else if (typeof err === 'string') {
    parts.push(err);
  }

  const haystack = parts.join(' ').toLowerCase();
  return TRANSIENT_ERROR_PATTERNS.some((pattern) => haystack.includes(pattern));
}

export function isRetryableError(err: unknown): boolean {
  return isTransientDatabaseError(err);
}

export interface DbRetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  opName?: string;
  operationName?: string;
  isCancelled?: () => boolean;
}

/**
 * Bounded retry wrapper for safe, idempotent read queries against transient
 * database connection drops (e.g. Neon compute sleep, PgBouncer recycling).
 * Cancellation-aware: aborts immediately if request signal was cancelled.
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  options?: DbRetryOptions,
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? options?.initialDelayMs ?? 100;
  const maxDelayMs = options?.maxDelayMs ?? 1000;
  const signal = options?.signal;
  const isCancelled = options?.isCancelled;
  const opName = options?.opName ?? options?.operationName ?? 'db.query';

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    if (signal?.aborted || isCancelled?.()) {
      const abortErr = new Error(`Database operation [${opName}] was aborted`);
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    try {
      return await fn();
    } catch (err: any) {
      lastError = err;

      if (signal?.aborted || isCancelled?.()) {
        throw err;
      }

      if (attempt > maxRetries || !isTransientDatabaseError(err)) {
        throw err;
      }

      const expDelay = baseDelayMs * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * 50);
      const delay = Math.min(expDelay + jitter, maxDelayMs);

      logger.warn(
        {
          opName,
          attempt,
          nextAttempt: attempt + 1,
          delayMs: delay,
          errorCode: err?.code ?? 'UNKNOWN',
          errorMessage: err?.message,
        },
        'Transient database connection error encountered; retrying bounded query',
      );

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

/** Legacy withRetry preserved for backward compatibility */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number },
): Promise<T> {
  return withDbRetry(fn, {
    maxRetries: options?.maxRetries ?? 3,
    baseDelayMs: options?.baseDelayMs ?? 100,
    opName: 'withRetry',
  });
}
