import { Server } from 'http';
import app from './app';
import { env } from './config/env';
import { prisma, markDatabaseShuttingDown, disconnectDatabase } from './config/database';
import { logger } from './config/logger';
import { initFirebase } from './config/firebase';
import { ensureDbExtensions } from './config/db-extensions';
import { ensureSeedData } from './config/db-seed';
import { analyticsService } from './modules/analytics/analytics.service';
import { isSmtpConfigured, verifySmtpConnection } from './shared/email/email.service';
import { disconnectDirectPrisma } from './modules/database-admin/database-admin.service';
import { closeRedis } from './config/redis';

let server: Server;

async function start() {
  try {
    await prisma.$connect();
    logger.info('Connected to PostgreSQL database');

    await ensureDbExtensions();
    await ensureSeedData();

    initFirebase();

    if (!env.cloudinary.cloudName || !env.cloudinary.apiKey || !env.cloudinary.apiSecret) {
      logger.warn('Cloudinary credentials not configured. Image uploads will fail.');
    }

    if (isSmtpConfigured()) {
      if (!process.env.SMTP_FROM_EMAIL?.trim()) {
        logger.warn(
          'SMTP_FROM_EMAIL is unset — set a verified Brevo sender or emails may be rejected.',
        );
      }
      setImmediate(() => {
        verifySmtpConnection().catch((err) =>
          logger.warn({ err }, 'Email startup verification failed'),
        );
      });
    } else {
      logger.warn(
        'Email not configured — set BREVO_API_KEY + SMTP_FROM_EMAIL (Render) or SMTP_HOST/USER/PASS',
      );
    }

    server = app.listen(env.port, () => {
      logger.info({ port: env.port, mode: env.nodeEnv }, 'Server started');
      setImmediate(() => {
        analyticsService.getDashboard().catch((err) =>
          logger.warn({ err }, 'Analytics dashboard pre-warm failed')
        );
      });
    });

    server.timeout = 120000;
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 70000;
  } catch (error) {
    logger.fatal({ err: error }, 'Failed to start server');
    process.exit(1);
  }
}

async function shutdown(signal: string) {
  logger.info(
    { signal, instanceId: process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || 'local' },
    'Shutdown signal received. Closing gracefully...',
  );
  markDatabaseShuttingDown();

  if (server) {
    server.close(async () => {
      await Promise.allSettled([
        disconnectDatabase(),
        disconnectDirectPrisma(),
        closeRedis(),
      ]);
      logger.info('Server closed and DB disconnected cleanly');
      process.exit(0);
    });
    const forceTimer = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
    (forceTimer as any).unref?.();
  } else {
    await Promise.allSettled([
      disconnectDatabase(),
      disconnectDirectPrisma(),
      closeRedis(),
    ]);
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason: Error | any) => {
  // Log and keep serving. A stray rejected promise must not take the API down.
  logger.error({ err: reason, type: 'unhandledRejection' }, 'Unhandled Promise rejection');
});

process.on('uncaughtException', (error: Error) => {
  logger.fatal({ err: error, type: 'uncaughtException' }, 'Uncaught exception');
  shutdown('uncaughtException');
});

start();
