import { PrismaClient } from '@prisma/client';
import { logger } from './logger';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Normalizes PostgreSQL connection string with robust timeouts for serverless
 * providers (Neon / PgBouncer), preventing cold-start timeouts and stale connections.
 * Never logs or modifies credentials.
 */
export function buildNormalizedDatabaseUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    // When using PgBouncer/Neon, provide generous connect & pool timeouts
    // so cold-start compute resumptions don't prematurely reject queries.
    if (!parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '15');
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '20');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Safe connection metadata inspector. Never exposes username, password, or auth tokens.
 */
export function getSafeDatabaseMetadata(rawUrl?: string): {
  host: string;
  isPooler: boolean;
  sslMode?: string;
  connectionLimit?: string;
  provider: 'neon' | 'postgres' | 'unknown';
} {
  const urlStr = rawUrl || process.env.DATABASE_URL || '';
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    const isPooler = host.includes('-pooler') || parsed.searchParams.get('pgbouncer') === 'true';
    const sslMode = parsed.searchParams.get('sslmode') || undefined;
    const connectionLimit = parsed.searchParams.get('connection_limit') || undefined;
    const provider = host.endsWith('.neon.tech') ? 'neon' : 'postgres';
    return { host, isPooler, sslMode, connectionLimit, provider };
  } catch {
    return { host: 'unknown', isPooler: false, provider: 'unknown' };
  }
}

let isShuttingDown = false;

export function isDatabaseShuttingDown(): boolean {
  return isShuttingDown;
}

export function markDatabaseShuttingDown(): void {
  isShuttingDown = true;
  logger.info(
    { instanceId: process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local' },
    'Database marked as shutting down; rejecting new traffic',
  );
}

function createPrismaClient(): PrismaClient {
  const normalizedUrl = buildNormalizedDatabaseUrl(process.env.DATABASE_URL);
  const meta = getSafeDatabaseMetadata(normalizedUrl);

  logger.info(
    {
      dbHost: meta.host,
      isPooler: meta.isPooler,
      provider: meta.provider,
      connectionLimit: meta.connectionLimit,
      instanceId: process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local',
    },
    'Instantiating shared Prisma client',
  );

  const client = new PrismaClient({
    datasources: normalizedUrl ? { db: { url: normalizedUrl } } : undefined,
    log: [
      { emit: 'event', level: 'error' },
      { emit: 'event', level: 'warn' },
    ],
  });

  client.$on('error' as never, (e: any) => {
    logger.error(
      {
        target: e?.target,
        message: e?.message,
        timestamp: e?.timestamp,
        instanceId: process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local',
      },
      'Prisma client connection/engine error',
    );
  });

  client.$on('warn' as never, (e: any) => {
    logger.warn(
      {
        target: e?.target,
        message: e?.message,
        timestamp: e?.timestamp,
      },
      'Prisma client warning',
    );
  });

  return client;
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// Always store on globalThis across all environments to guarantee single shared instance
globalForPrisma.prisma = prisma;

/**
 * Lightweight database readiness probe. Executes `SELECT 1` with a bounded timeout.
 * Returns 503-friendly payload if database is unavailable or shutting down.
 */
export async function checkDatabaseReadiness(timeoutMs = 4000): Promise<{
  ready: boolean;
  latencyMs: number;
  error?: string;
}> {
  if (isShuttingDown) {
    return { ready: false, latencyMs: 0, error: 'Database is shutting down' };
  }

  const start = Date.now();
  try {
    const timer = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Database readiness check timed out')), timeoutMs),
    );

    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      timer,
    ]);

    return { ready: true, latencyMs: Date.now() - start };
  } catch (err: any) {
    const latency = Date.now() - start;
    logger.warn(
      {
        latencyMs: latency,
        err: err?.message,
        instanceId: process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local',
      },
      'Database readiness check failed',
    );
    return {
      ready: false,
      latencyMs: latency,
      error: err?.message || 'Database connection error',
    };
  }
}

/**
 * Controlled database disconnect for graceful process termination.
 */
export async function disconnectDatabase(): Promise<void> {
  markDatabaseShuttingDown();
  try {
    await prisma.$disconnect();
    logger.info('Shared Prisma client disconnected cleanly');
  } catch (err: any) {
    logger.error({ err: err?.message }, 'Error disconnecting Prisma client');
  }
}
