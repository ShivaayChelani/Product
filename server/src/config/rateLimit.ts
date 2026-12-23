import rateLimit, { Options, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from './env';
import { getRedisClient } from './redis';

type PeekAuth = {
  userId?: string;
  permission?: string;
};

/** Per-client key for unauthenticated traffic. Never share one global "anonymous" bucket. */
export function rateLimitClientIp(req: Request): string {
  const ip = typeof req.ip === 'string' ? req.ip.trim() : '';
  return ip || 'unknown';
}

function peekAuth(req: Request): PeekAuth {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return {};
    const decoded = jwt.verify(header.slice(7), env.jwt.secret, { algorithms: ['HS256'] }) as {
      userId?: string;
      permission?: string;
      role?: string;
      roles?: string[];
    };
    const permission =
      decoded.permission ||
      decoded.role ||
      (Array.isArray(decoded.roles) && decoded.roles.includes('ADMIN') ? 'ADMIN' : undefined);
    return { userId: decoded.userId, permission };
  } catch {
    return {};
  }
}

const ADMIN_RATE_LIMIT_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'OPS_ADMIN',
  'VENDOR_MANAGER',
  'CONTENT_MODERATOR',
  'FINANCE_MANAGER',
  'SUPPORT_AGENT',
  'MARKETING_ADMIN',
  'ANALYTICS_VIEWER',
]);

function isAdminRequest(req: Request): boolean {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return false;
    const decoded = jwt.verify(header.slice(7), env.jwt.secret, { algorithms: ['HS256'] }) as {
      permission?: string;
      role?: string;
      roles?: string[];
    };
    const roles = [
      decoded.permission,
      decoded.role,
      ...(Array.isArray(decoded.roles) ? decoded.roles : []),
    ].filter(Boolean) as string[];
    return roles.some((role) => ADMIN_RATE_LIMIT_ROLES.has(role));
  } catch {
    return false;
  }
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RedisStore = require('rate-limit-redis').default;

const createLimiter = (options: Partial<Options>): RateLimitRequestHandler => {
  const userSkip = options.skip;
  const redisClient = getRedisClient();
  
  return rateLimit({
    ...options,
    ...(redisClient
      ? {
          store: new RedisStore({
            sendCommand: (command: string, ...args: (string | number | Buffer)[]) =>
              redisClient.call(command, ...args),
          }),
        }
      : {}),
    validate: {
      // We intentionally use a custom key (user id) behind a reverse proxy.
      xForwardedForHeader: false,
      default: true,
    },
    skip: (req: Request, res: Response) => {
      if (process.env.NODE_ENV === 'test') return true;
      if (userSkip?.(req, res)) return true;
      return false;
    },
  });
};

export const globalLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  // Authenticated mobile clients (vendor dashboard + map) are chatty; a prior
  // refresh loop could burn a low budget and block offer creation.
  max: 8000,
  standardHeaders: true,
  legacyHeaders: false,
  // Admin dashboard loads many endpoints on each page — never throttle ADMIN JWTs.
  skip: (req) => isAdminRequest(req),
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    if (userId) return `uid:${userId}`;
    return `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many requests. Please try again later.' },
});

export const directionsLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `directions:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many directions requests. Please try again later.' },
});

export const placesDiscoveryLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many requests. Please try again later.' },
});

export const registerLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many accounts created. Try again later.' },
});

export const refreshLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many refresh requests. Please try again later.' },
});

export const loginLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = rateLimitClientIp(req);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email) return `login:${ip}:${email}`;
    return `ip:${ip}`;
  },
  message: { success: false, data: null, message: 'Too many login attempts. Please try again in 15 minutes.' },
});

export const uploadLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Upload limit reached. Try again later.' },
});

export const statsLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many requests. Slow down.' },
});

export const metricWriteLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    const actor = userId ?? `ip:${rateLimitClientIp(req)}`;
    const id = typeof req.params?.id === 'string' ? req.params.id : 'none';
    return `metric:${id}:${actor}`;
  },
  message: { success: false, data: null, message: 'Too many requests. Slow down.' },
});

export const createPlaceLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Place creation limit reached (10/hour). Try again later.' },
});

export const createHiddenGemLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Hidden gem submission limit reached (10/hour). Try again later.' },
});

// ── Community Events ─────────────────────────────────────────────────────────
// The audit found that the legacy Place/Vendor event write routes had NO rate
// limiting at all, so an authenticated user could flood the map feed. These
// three cover the distinct costs: creating a row that enters the moderation
// queue, mutating a row, and reading the public map at high frequency.
export const createEventLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Event submission limit reached (10/hour). Try again later.' },
});

/** Edits are cheaper than creates but can still drain the moderation queue. */
export const updateEventLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Event edit limit reached (30/hour). Try again later.' },
});

/**
 * The map client debounces at 400 ms while panning, so a legitimate session
 * fires far more reads than writes. Cached at the edge and in `cache` for
 * minutes at a time; 120/min leaves ample headroom for a fast pan while still
 * stopping a scripted scrape.
 */
export const eventMapLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many map requests. Slow down and try again.' },
});

export const videoUploadLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Video upload limit reached (5/hour). Try again later.' },
});

export const forgotPasswordLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many password reset requests. Try again later.' },
});

export const resetPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many reset attempts. Try again later.' },
});

export const leaderboardLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many leaderboard requests. Slow down.' },
});

export const aiLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many AI requests. Please try again later.' },
});

export const adClaimLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `ad-claim:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many ad reward claims. Please try again later.' },
});

export const partnerRedeemLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `partner-redeem:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many redemption attempts. Please try again later.' },
});

export const challengeCompleteLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `challenge-complete:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many challenge completions. Please try again later.' },
});

export const gameCompletionLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `game-complete:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many game reward claims. Please try again later.' },
});

export const huntAnswerLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `hunt-answer:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many answer attempts. Please try again later.' },
});

/**
 * Spreadsheet bulk-import endpoints.
 *
 * Parsing a workbook is the most expensive CPU/memory operation reachable by
 * an authenticated admin, and the global limiter's window is too coarse to
 * stop a tight loop of large uploads. Keyed per user so one operator cannot
 * lock out the rest of the content team.
 */
export const spreadsheetImportLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `spreadsheet-import:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: {
    success: false,
    data: null,
    message: 'Too many spreadsheet imports. Please wait before trying again.',
  },
});

export const ssvCallbackLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, message: 'Too many ad verification callbacks. Slow down.' },
});

export const usernameCheckLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const { userId } = peekAuth(req);
    return userId ? `username-check:${userId}` : `ip:${rateLimitClientIp(req)}`;
  },
  message: { success: false, data: null, message: 'Too many username checks. Please try again later.' },
});

export const otpVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = rateLimitClientIp(req);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email) return `otp-verify:${ip}:${email}`;
    return `ip:${ip}`;
  },
  message: { success: false, data: null, message: 'Too many verification attempts. Please try again later.' },
});
