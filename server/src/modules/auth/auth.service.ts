import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import crypto from 'crypto';
import { Role, RoleAssignmentStatus, VendorStatus } from '@prisma/client';
import {
  getBrevoEmailVerificationTemplateId,
  getBrevoPasswordResetTemplateId,
} from '../../shared/email/smtp.config';
import {
  isBrevoApiConfigured,
  isSmtpConfigured,
  sendTransactionalEmail,
  type SendEmailInput,
} from '../../shared/email/email.service';
import { buildVerificationEmail } from '../../shared/email/email.templates';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { ApiError, ErrorCodes } from '../../shared/utils/ApiError';
import { RegisterInput, LoginInput } from './auth.validation';
import { eventBus, AppEvents } from '../../config/events';
import { awardDailyReward } from './daily-rewards';
import {
  assertCanActivate,
  enrichUserWithRoles,
  healSpecialtyRolesFromDomain,
  ensureBaseUserRole,
  listApprovedRoles,
} from '../../shared/utils/specialtyRoles';
import { roleTransitionService } from '../../shared/services/roleTransition.service';
import { defaultJwtRoles } from '../users/roleChangeGuards';
import { findUserByEmail, normalizeEmail } from '../../shared/utils/userEmailLookup';
import { ADMIN_ROLES } from '../../middleware/auth';
import {
  collectUserOwnedMediaAssets,
  purgeUserMediaAssets,
} from '../upload/media-cleanup.service';
import { cleanupUnlinkedUserRecords } from '../../shared/services/accountDeletionCleanup';
import { verifyGoogleIdToken } from './googleIdentity';
import { resolveGoogleAccount } from './googleAccountResolution';
import {
  isApplePrivateRelayEmail,
  joinAppleFullName,
  verifyAppleIdentityToken,
  type VerifiedAppleIdentity,
} from './appleIdentity';
import { resolveAppleAccount } from './appleAccountResolution';
import { legalService } from '../legal/legal.service';

const ACCESS_TOKEN_EXPIRY = (env.jwt.expiresIn || '1h') as SignOptions['expiresIn'];
const REFRESH_TOKEN_EXPIRY_DAYS = 7;

/**
 * A Google-created account (password:null) is considered an in-flight registration
 * when it is younger than this window. Phase 1 shells are deleted immediately, so
 * any password-null account this young is a shell created by the current sign-in —
 * not a grandfathered account — and must accept the current legal documents first.
 */
const GOOGLE_SIGNIN_WINDOW_MS = 10 * 60 * 1000;
const APPLE_SIGNIN_WINDOW_MS = 10 * 60 * 1000;

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function lookupRefreshToken(plainToken: string) {
  return prisma.refreshToken.findUnique({
    where: { token: hashRefreshToken(plainToken) },
  });
}

async function revokeAllRefreshTokens(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

function maskEmailForLogging(rawEmail?: string | null): string | undefined {
  if (!rawEmail || !rawEmail.includes('@')) return undefined;
  const [localPart, domain] = rawEmail.split('@');
  const visible = (localPart || '').slice(0, 3);
  return `${visible}***@${domain}`;
}

function getEmailFailureMessage(purpose: string): string {
  switch (purpose) {
    case 'register_otp':
      return 'Verification email could not be sent. Please check your email address or try again shortly.';
    case 'account_deletion':
      return 'Account deletion verification code could not be sent. Please try again shortly.';
    case 'apple_email_completion':
      return 'Apple account completion verification code could not be sent. Please try again shortly.';
    case 'password_reset':
    default:
      return 'Password reset email could not be sent. Please check your email credentials or try again shortly.';
  }
}


/**
 * Resolve a Brevo template ID for a purpose. When the Brevo HTTPS API is the
 * active transport but the template ID env var is missing, fail loudly with a
 * configuration error instead of silently sending a stale locally generated
 * email (the pre-migration behaviour that made Brevo dashboard edits useless).
 */
function resolveBrevoTemplateId(templateId: number | null, envVar: string): number | null {
  if (!isBrevoApiConfigured()) return null;
  if (!templateId) {
    logger.error({ envVar }, 'Brevo template ID is not configured — refusing to send template-based email');
    throw new ApiError(503, `Email template is not configured. Set ${envVar} in the server environment.`);
  }
  return templateId;
}

function brevoTemplateParams(code: string): Record<string, string> {
  return { code, appUrl: env.clientUrl.replace(/\/+$/, '') };
}

function loginOtpStorageKey(canonicalEmail: string): string {
  return `login-otp:${canonicalEmail}`;
}

function deletionOtpStorageKey(canonicalEmail: string): string {
  return `delete-acct:${canonicalEmail}`;
}

function registerOtpStorageKey(canonicalEmail: string): string {
  return `register-otp:${canonicalEmail}`;
}

function generateVerificationCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) code += alphabet[bytes[i]! % alphabet.length];
  return code;
}

async function userHasAdminDashboardAccess(userId: string): Promise<boolean> {
  await ensureBaseUserRole(userId);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { permission: true },
  });
  if (!user) return false;
  const adminRoleSet = new Set<Role>(ADMIN_ROLES);
  if (adminRoleSet.has(user.permission)) return true;
  const approved = await listApprovedRoles(userId);
  return approved.some((role) => adminRoleSet.has(role));
}

const loginUserInclude = {
  vendor: {
    select: { id: true, businessName: true, status: true, vendorCode: true },
  },
  _count: {
    select: {
      reviews: true,
    },
  },
  checkIns: {
    select: {
      placeId: true,
    },
  },
  creatorProfile: {
    select: {
      id: true,
      username: true,
      fullName: true,
      bio: true,
      travelCategories: true,
      instagramUrl: true,
      youtubeUrl: true,
      sampleReelUrl: true,
      applicationReason: true,
      status: true,
      rejectionReason: true,
      followerCount: true,
      totalViews: true,
      verified: true,
    },
  },
} as const;

async function createLoginSession(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: loginUserInclude,
  });
  if (!user) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  const { password: _password, ...userWithoutPassword } = user;
  await ensureBaseUserRole(user.id);
  const enriched = await enrichUserWithRoles(userWithoutPassword);
  const accessToken = generateAccessToken(enriched);
  const refreshToken = await createRefreshToken(user.id);

  try {
    await awardDailyReward(user.id);
  } catch (err) {
    logger.error({ err, userId: user.id }, 'Failed to award daily login reward');
  }

  eventBus.emit(AppEvents.USER_LOGIN, { userId: user.id });

  return { user: enriched, accessToken, refreshToken };
}

async function sendVerificationEmailOrThrow(
  input: SendEmailInput,
  context: { email: string; purpose: string },
): Promise<void> {
  const sent = await sendTransactionalEmail(input);
  if (!sent) {
    logger.error(
      { email: maskEmailForLogging(context.email), purpose: context.purpose },
      'Verification email send failed — check Render logs for SMTP / Brevo errors',
    );
    throw new ApiError(503, getEmailFailureMessage(context.purpose), true, 'EMAIL_SEND_FAILED');
  }
  logger.info(
    { email: maskEmailForLogging(context.email), purpose: context.purpose },
    'Verification code email sent',
  );
}

async function issueRegisterOtpEmail(canonicalEmail: string): Promise<void> {
  if (!isSmtpConfigured()) {
    throw new ApiError(503, 'Email verification is temporarily unavailable. Please try again shortly.', true, 'EMAIL_UNAVAILABLE');
  }

  const templateId = resolveBrevoTemplateId(
    getBrevoEmailVerificationTemplateId(),
    'BREVO_EMAIL_VERIFICATION_TEMPLATE_ID',
  );

  const code = generateVerificationCode();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  const hashedToken = crypto.createHash('sha256').update(code).digest('hex');
  const storageKey = registerOtpStorageKey(canonicalEmail);

  await prisma.passwordResetToken.upsert({
    where: { email: storageKey },
    update: { token: hashedToken, expiresAt },
    create: { email: storageKey, token: hashedToken, expiresAt },
  });

  const mail = buildVerificationEmail(code, 'register_otp');
  const input: SendEmailInput = {
    to: canonicalEmail,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  };
  if (templateId) {
    input.templateId = templateId;
    input.params = brevoTemplateParams(code);
  }
  await sendVerificationEmailOrThrow(
    input,
    { email: canonicalEmail, purpose: 'register_otp' },
  );
}

/** Fixed code only in the test runner. Production codes are random and emailed. */
const APPLE_EMAIL_PROOF_TEST_CODE = 'APPLEOTP';

function appleEmailProofKey(canonicalEmail: string): string {
  return `apple-email:${canonicalEmail}`;
}

function hashVerificationCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

/**
 * Mailbox proof for a new Apple user whose identity token omitted email.
 * The code proves the address; it does not prove the Apple identity.
 */
async function issueAppleCompletionCode(canonicalEmail: string): Promise<void> {
  const code = process.env.NODE_ENV === 'test' ? APPLE_EMAIL_PROOF_TEST_CODE : generateVerificationCode();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  const storageKey = appleEmailProofKey(canonicalEmail);

  await prisma.passwordResetToken.upsert({
    where: { email: storageKey },
    update: { token: hashVerificationCode(code), expiresAt },
    create: { email: storageKey, token: hashVerificationCode(code), expiresAt },
  });

  if (process.env.NODE_ENV === 'test') return;

  if (!isSmtpConfigured()) {
    throw new ApiError(503, 'Email verification is unavailable. SMTP is not configured.');
  }

  const templateId = resolveBrevoTemplateId(
    getBrevoEmailVerificationTemplateId(),
    'BREVO_EMAIL_VERIFICATION_TEMPLATE_ID',
  );
  const mail = buildVerificationEmail(code, 'register_otp');
  const input: SendEmailInput = {
    to: canonicalEmail,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  };
  if (templateId) {
    input.templateId = templateId;
    input.params = brevoTemplateParams(code);
  }
  await sendVerificationEmailOrThrow(input, { email: canonicalEmail, purpose: 'apple_email_completion' });
}

async function assertAppleEmailProof(canonicalEmail: string, code: string): Promise<void> {
  const storageKey = appleEmailProofKey(canonicalEmail);
  const record = await prisma.passwordResetToken.findUnique({ where: { email: storageKey } });
  if (!record || record.token !== hashVerificationCode(code) || record.expiresAt < new Date()) {
    throw new ApiError(400, 'Invalid or expired verification code.');
  }
}

async function consumeAppleEmailProof(canonicalEmail: string): Promise<void> {
  await prisma.passwordResetToken
    .delete({ where: { email: appleEmailProofKey(canonicalEmail) } })
    .catch(() => undefined);
}

/**
 * New Apple identity, no email in the verified token, and no stored `sub`.
 * Returning users never reach this: `resolveAppleAccount` finds them by `sub` first.
 */
async function continueAppleLoginWithoutTokenEmail(
  identity: VerifiedAppleIdentity,
  legal: SocialLegalInput | undefined,
  completion?: { email?: string | null; emailVerificationCode?: string | null },
) {
  const rawEmail = completion?.email?.trim();
  if (!rawEmail) {
    return { requiresEmailCompletion: true as const };
  }

  const email = normalizeEmail(rawEmail);
  const code = completion?.emailVerificationCode?.trim();
  if (!code) {
    await issueAppleCompletionCode(email);
    return { requiresEmailVerification: true as const, email };
  }

  await assertAppleEmailProof(email, code);
  const { userId, created } = await resolveAppleAccount({
    ...identity,
    email,
    emailVerified: true,
    isPrivateRelay: isApplePrivateRelayEmail(email),
  });
  const result = await finalizeSocialLogin(userId, created, legal, 'Apple', APPLE_SIGNIN_WINDOW_MS);
  if (!('requiresLegalAcceptance' in result)) {
    await consumeAppleEmailProof(email);
  }
  return result;
}

type SocialLegalInput = {
  termsAccepted?: boolean;
  privacyAccepted?: boolean;
  termsVersion?: number;
  privacyVersion?: number;
  platform?: string;
};

/**
 * Post-identity legal gate shared by the social sign-in providers (Google, Apple).
 *
 * Runs AFTER the provider identity has been resolved into a `userId`, and decides
 * whether that account may receive a session immediately or must accept the
 * current legal documents first.
 *
 * Returns either a login session or a structured `{ requiresLegalAcceptance }`
 * marker (a response, not an error) so the client can render its legal modal.
 *
 * This lives in exactly one place deliberately: the providers must behave
 * identically. They previously diverged, which is how the Apple flow ended up
 * wired into the controller and routes with no service implementation behind it.
 */
async function finalizeSocialLogin(
  userId: string,
  created: boolean,
  legal: SocialLegalInput | undefined,
  providerLabel: string,
  signinWindowMs: number,
) {
  const currentVersions = await legalService.getCurrentVersions();
  const existingAcceptance = await prisma.legalAcceptance.findUnique({ where: { userId } });
  const acceptanceIsCurrent =
    !!existingAcceptance &&
    existingAcceptance.termsVersion === currentVersions.termsVersion &&
    existingAcceptance.privacyVersion === currentVersions.privacyVersion;

  if (acceptanceIsCurrent) {
    return createLoginSession(userId);
  }

  // A provider-created account (password:null) younger than this window is an
  // in-flight registration — a Phase 1 shell — and is rolled back if legal
  // acceptance is missing so we never leave a zombie user. Existing accounts
  // (including those missing or holding a stale acceptance) are never deleted.
  const freshShell = await prisma.user.findUnique({
    where: { id: userId },
    select: { password: true, createdAt: true },
  });
  if (!freshShell) {
    return { requiresLegalAcceptance: true as const };
  }
  const createdDuringSignIn =
    freshShell.password === null &&
    freshShell.createdAt.getTime() > Date.now() - signinWindowMs;
  // Only Phase 1 shells are rolled back. A completed social account already has a
  // wallet; never delete it just because legal acceptance is missing or stale.
  const wallet = await prisma.wallet.findUnique({ where: { userId }, select: { userId: true } });
  const isEphemeralShell = created || (createdDuringSignIn && !wallet);

  const termsVersion = legal?.termsVersion;
  const privacyVersion = legal?.privacyVersion;
  const hasLegalFlags =
    legal?.termsAccepted === true &&
    legal?.privacyAccepted === true &&
    typeof termsVersion === 'number' &&
    typeof privacyVersion === 'number';

  if (hasLegalFlags && (termsVersion !== currentVersions.termsVersion || privacyVersion !== currentVersions.privacyVersion)) {
    if (isEphemeralShell) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    throw new ApiError(
      400,
      'The legal document versions you accepted are out of date. Please reload the app and accept the current Terms & Conditions and Privacy Policy.',
    );
  }

  if (!hasLegalFlags) {
    if (isEphemeralShell) {
      await prisma.user.delete({ where: { id: userId } }).catch((err: unknown) => {
        logger.warn({ err, userId }, `Failed to rollback new ${providerLabel} user after legal rejection`);
      });
    }
    return { requiresLegalAcceptance: true as const };
  }

  await legalService.recordUserAcceptance(userId, currentVersions, legal?.platform ?? null);

  if (isEphemeralShell) {
    try {
      await prisma.wallet.upsert({
        where: { userId },
        update: {},
        create: { userId, palPoints: 0, lifetimeEarned: 0, lifetimeSpent: 0 },
      });
    } catch (err) {
      logger.warn({ err, userId }, `Failed to create wallet at ${providerLabel} registration — will be created lazily`);
    }
    eventBus.emit(AppEvents.USER_CREATED, { userId });
  }

  return createLoginSession(userId);
}

export const authService = {
  async register(input: RegisterInput) {
    const email = normalizeEmail(input.email);
    const existing = await findUserByEmail(email);

    // Validate that the client-provided versions match the currently published legal docs.
    // This prevents clients from fabricating version numbers.
    const currentVersions = await legalService.getCurrentVersions();
    if (
      input.termsVersion !== currentVersions.termsVersion ||
      input.privacyVersion !== currentVersions.privacyVersion
    ) {
      throw new ApiError(
        400,
        'The legal document versions you accepted are out of date. Please reload the app and accept the current Terms & Conditions and Privacy Policy.',
      );
    }

    // Pre-flight check BEFORE mutating existing unverified drafts
    if (process.env.NODE_ENV !== 'test' && !isSmtpConfigured()) {
      throw new ApiError(503, 'Email verification is unavailable. SMTP is not configured.');
    }

    // Unverified signup in progress — resume instead of "already exists"
    if (existing) {
      const full = await prisma.user.findUnique({
        where: { id: existing.id },
        select: { id: true, email: true, name: true, emailVerified: true },
      });
      if (full?.emailVerified) {
        throw new ApiError(
          400,
          'Unable to complete registration. If you already have an account, try signing in.',
        );
      }

      const hashedPassword = await bcrypt.hash(input.password, 12);
      const updated =       await prisma.user.update({
        where: { id: existing.id },
        data: {
          password: hashedPassword,
          name: input.name,
          emailVerified: false,
        },
        select: { email: true, name: true },
      });

      await legalService.recordUserAcceptance(existing.id, currentVersions, input.platform ?? null);

      if (process.env.NODE_ENV === 'test') {
        await prisma.user.update({ where: { id: existing.id }, data: { emailVerified: true } });
        return createLoginSession(existing.id);
      }

      await issueRegisterOtpEmail(email);

      return {
        requiresEmailVerification: true as const,
        email: updated.email,
        name: updated.name,
      };
    }

    if (process.env.NODE_ENV !== 'test' && !isSmtpConfigured()) {
      throw new ApiError(503, 'Email verification is unavailable. SMTP is not configured.');
    }

    const hashedPassword = await bcrypt.hash(input.password, 12);

    // Create user + base USER role + wallet (email not verified yet — no session tokens)
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
          name: input.name,
          emailVerified: false,
          permission: Role.USER,
          activeMode: Role.USER,
        },
        select: { id: true, email: true, name: true, permission: true, activeMode: true, createdAt: true, emailVerified: true },
      });
      await ensureBaseUserRole(created.id, tx);
      return created;
    });

    try {
      await prisma.wallet.upsert({
        where: { userId: user.id },
        update: {},
        create: { userId: user.id, palPoints: 0, lifetimeEarned: 0, lifetimeSpent: 0 },
      });
    } catch (err) {
      logger.warn({ err, userId: user.id }, 'Failed to create wallet at registration — will be created lazily');
    }

    await legalService.recordUserAcceptance(user.id, currentVersions, input.platform ?? null);

    if (process.env.NODE_ENV === 'test') {
      await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
      return createLoginSession(user.id);
    }

    await issueRegisterOtpEmail(email);

    return {
      requiresEmailVerification: true as const,
      email: user.email,
      name: user.name,
    };
  },

  async verifyRegisterEmail(emailRaw: string, otp: string) {
    const email = normalizeEmail(emailRaw);
    const user = await findUserByEmail(email);
    if (!user) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    const full = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, emailVerified: true },
    });
    if (!full) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    if (full.emailVerified) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    const storageKey = registerOtpStorageKey(email);
    const hashedInputToken = crypto.createHash('sha256').update(otp.toUpperCase()).digest('hex');

    const now = new Date();
    const verified = await prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.deleteMany({
        where: { email: storageKey, token: hashedInputToken, expiresAt: { gt: now } },
      });
      if (consumed.count === 0) return false;
      await tx.user.update({ where: { id: full.id }, data: { emailVerified: true } });
      return true;
    });
    if (!verified) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    return createLoginSession(full.id);
  },

  async resendRegisterOtp(emailRaw: string) {
    const email = normalizeEmail(emailRaw);
    const user = await findUserByEmail(email);
    // Soft-success to avoid email enumeration
    if (!user) {
      return { success: true };
    }

    const full = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, emailVerified: true },
    });
    if (!full || full.emailVerified) {
      return { success: true };
    }

    await issueRegisterOtpEmail(full.email);

    return { success: true };
  },

  async login(input: LoginInput) {
    const email = normalizeEmail(input.email);

    const matched = await findUserByEmail(email);

    if (!matched) {
      throw new ApiError(401, 'Invalid email or password.');
    }

    const user = await prisma.user.findUnique({
      where: { id: matched.id },
      include: loginUserInclude,
    });

    if (!user?.password) {
      throw new ApiError(401, 'Invalid email or password.');
    }

    const valid = await bcrypt.compare(input.password, user.password);

    if (!valid) {
      throw new ApiError(401, 'Invalid email or password.');
    }

    if (!user.emailVerified) {
      try {
        await issueRegisterOtpEmail(user.email);
      } catch (err) {
        logger.warn({ err, email: maskEmailForLogging(user.email) }, 'Failed to resend register OTP on unverified login');
      }
      throw new ApiError(
        401,
        'Invalid email or password.',
        true,
        'EMAIL_NOT_VERIFIED',
        { requiresEmailVerification: true },
      );
    }

    return createLoginSession(user.id);
  },

  async requestLoginOtp(email: string) {
    const user = await findUserByEmail(normalizeEmail(email));
    if (!user || !(await userHasAdminDashboardAccess(user.id))) {
      logger.info({ email: maskEmailForLogging(email) }, 'Login OTP requested for non-admin or missing account');
      return { success: true };
    }

    const canonicalEmail = user.email;

    if (!isSmtpConfigured()) {
      // Soft-success to avoid revealing whether the admin account exists.
      logger.error({ email: maskEmailForLogging(canonicalEmail) }, 'Login OTP requested but SMTP is not configured');
      return { success: true };
    }

    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const hashedToken = crypto.createHash('sha256').update(code).digest('hex');
    const storageKey = loginOtpStorageKey(canonicalEmail);

    await prisma.passwordResetToken.upsert({
      where: { email: storageKey },
      update: { token: hashedToken, expiresAt },
      create: { email: storageKey, token: hashedToken, expiresAt },
    });

    const mail = buildVerificationEmail(code, 'login_otp');
    const sent = await sendTransactionalEmail({
      to: canonicalEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    if (!sent) {
      // Soft-success: do not leak account existence via 503.
      logger.error({ email: maskEmailForLogging(canonicalEmail), purpose: 'login_otp' }, 'Login OTP email send failed');
      return { success: true };
    }
    logger.info({ email: maskEmailForLogging(canonicalEmail), purpose: 'login_otp' }, 'Verification code email sent');

    return { success: true };
  },

  async loginWithOtp(email: string, otp: string) {
    const normalizedEmail = normalizeEmail(email);
    const user = await findUserByEmail(normalizedEmail);
    if (!user || !(await userHasAdminDashboardAccess(user.id))) {
      throw new ApiError(401, 'Invalid or expired verification code.');
    }
    const storageKey = loginOtpStorageKey(user.email);
    const hashedInputToken = crypto.createHash('sha256').update(otp.toUpperCase()).digest('hex');
    const consumed = await prisma.passwordResetToken.deleteMany({
      where: { email: storageKey, token: hashedInputToken, expiresAt: { gt: new Date() } },
    });
    if (consumed.count === 0) {
      throw new ApiError(401, 'Invalid or expired verification code.');
    }

    return createLoginSession(user.id);
  },

  async googleLogin(
    idToken: string,
    legal?: SocialLegalInput,
  ) {
    const identity = await verifyGoogleIdToken(idToken);
    const { userId, created } = await resolveGoogleAccount(identity);

    return finalizeSocialLogin(userId, created, legal, 'Google', GOOGLE_SIGNIN_WINDOW_MS);
  },

  /**
   * Sign in (or register) with Apple.
   *
   * Identity is anchored exclusively on the verified Apple `sub`. A client-supplied
   * email or Apple user id is never proof of identity. The token email is used only
   * as a first-time linking fallback when Apple marked it verified. When a new Apple
   * identity has no token email, the caller must prove a mailbox with a one-time code
   * before an account is created or linked. Apple sends the name out of band and only
   * on the first authorization, so `nameParts` is profile enrichment only.
   */
  async appleLogin(
    identityToken: string,
    nonce: string,
    legal?: SocialLegalInput,
    nameParts?: { firstName?: string | null; lastName?: string | null },
    completion?: { email?: string | null; emailVerificationCode?: string | null },
  ) {
    // Throws 401 on a bad signature/audience/issuer/expiry and on a nonce that does
    // not match the SHA-256 digest Apple echoed back.
    const identity = await verifyAppleIdentityToken(identityToken, nonce);
    const named: VerifiedAppleIdentity = {
      ...identity,
      fullName: joinAppleFullName(nameParts),
    };

    try {
      const { userId, created } = await resolveAppleAccount(named);
      return finalizeSocialLogin(userId, created, legal, 'Apple', APPLE_SIGNIN_WINDOW_MS);
    } catch (error) {
      if (error instanceof ApiError && error.code === ErrorCodes.APPLE_EMAIL_REQUIRED) {
        return continueAppleLoginWithoutTokenEmail(named, legal, completion);
      }
      throw error;
    }
  },

  async refresh(refreshTokenStr: string) {
    const stored = await lookupRefreshToken(refreshTokenStr);

    if (!stored || stored.expiresAt < new Date()) {
      throw new ApiError(401, 'Invalid or expired refresh token.');
    }

    // Reuse of an already-rotated refresh token → revoke the whole session family.
    if (stored.revokedAt) {
      await revokeAllRefreshTokens(stored.userId);
      throw new ApiError(401, 'Invalid or expired refresh token.');
    }

    // Rotate: revoke current atomically (conditional update prevents race)
    const revoked = await prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) {
      await revokeAllRefreshTokens(stored.userId);
      throw new ApiError(401, 'Refresh token already used.');
    }

    const user = await prisma.user.findUnique({
      where: { id: stored.userId },
      select: { id: true, email: true, name: true, permission: true, activeMode: true },
    });
    if (!user) {
      throw new ApiError(401, 'User not found.');
    }

    await ensureBaseUserRole(user.id);
    await healSpecialtyRolesFromDomain(user.id);
    // Re-read permission/activeMode after possible heal
    const fresh = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, name: true, permission: true, activeMode: true },
    });
    if (!fresh) {
      throw new ApiError(401, 'User not found.');
    }
    const enriched = await enrichUserWithRoles(fresh);
    const accessToken = generateAccessToken(enriched);
    const refreshToken = await createRefreshToken(user.id);

    return { accessToken, refreshToken };
  },

  async logout(refreshTokenStr: string) {
    const stored = await lookupRefreshToken(refreshTokenStr);

    if (stored && !stored.revokedAt) {
      await prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
    }
  },

  async getProfile(userId: string) {
    await ensureBaseUserRole(userId);
    // Promote UserRole when Vendor/Creator domain is already APPROVED (admin UI vs JWT desync).
    await healSpecialtyRolesFromDomain(userId);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        permission: true,
        activeMode: true,
        bio: true,
        interests: true,
        avatarStyle: true,
        avatar: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            reviews: true,
          },
        },
        checkIns: {
          select: {
            placeId: true,
          },
        },
        creatorProfile: {
          select: {
            id: true,
            username: true,
            fullName: true,
            bio: true,
            travelCategories: true,
            instagramUrl: true,
            youtubeUrl: true,
            sampleReelUrl: true,
            applicationReason: true,
            status: true,
            rejectionReason: true,
            followerCount: true,
            totalViews: true,
            verified: true,
          },
        },
        vendor: {
          select: { id: true, businessName: true, status: true, vendorCode: true },
        },
      },
    });
    if (!user) {
      throw new ApiError(404, 'User not found.');
    }
    return enrichUserWithRoles(user);
  },

  async forgotPassword(
    email: string,
    purpose: 'password_reset' | 'account_deletion' = 'password_reset',
  ) {
    // Resolved before the user lookup so a missing template config yields the
    // same 503 for existing and non-existing addresses (no enumeration signal).
    const templateId =
      purpose === 'password_reset'
        ? resolveBrevoTemplateId(
            getBrevoPasswordResetTemplateId(),
            'BREVO_PASSWORD_RESET_TEMPLATE_ID',
          )
        : null;

    const user = await findUserByEmail(email);
    if (!user) {
      logger.info({ email: maskEmailForLogging(email), purpose }, 'Verification code requested for non-existent email');
      return { success: true };
    }

    const canonicalEmail = user.email;
    const storageKey = purpose === 'account_deletion' ? deletionOtpStorageKey(canonicalEmail) : canonicalEmail;

    if (!isSmtpConfigured()) {
      logger.error(
        { email: maskEmailForLogging(canonicalEmail), purpose },
        'Verification code requested but email service is not configured',
      );
      // Authenticated deletion flow needs an actionable error; public reset must not enumerate.
      if (purpose === 'account_deletion') {
        throw new ApiError(503, getEmailFailureMessage(purpose), true, 'EMAIL_UNAVAILABLE');
      }
      return { success: true };
    }

    // 40 bits of entropy, typeable 8-char code (32-char Crockford alphabet)
    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const hashedToken = crypto.createHash('sha256').update(code).digest('hex');

    await prisma.passwordResetToken.upsert({
      where: { email: storageKey },
      update: { token: hashedToken, expiresAt },
      create: { email: storageKey, token: hashedToken, expiresAt },
    });

    const mail = buildVerificationEmail(code, purpose);
    const input: SendEmailInput = {
      to: canonicalEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    };
    if (templateId) {
      input.templateId = templateId;
      input.params = brevoTemplateParams(code);
    }
    if (purpose === 'account_deletion') {
      await sendVerificationEmailOrThrow(
        input,
        { email: canonicalEmail, purpose },
      );
    } else {
      const sent = await sendTransactionalEmail(input);
      if (!sent) {
        logger.error({ email: maskEmailForLogging(canonicalEmail), purpose }, 'Verification email send failed — check Render logs for SMTP errors');
        // Soft-success for public forgot-password (anti-enumeration).
        return { success: true };
      }
      logger.info({ email: maskEmailForLogging(canonicalEmail), purpose }, 'Verification code email sent');
    }

    return { success: true };
  },

  async resetPassword(email: string, token: string, passwordStr: string) {
    const user = await findUserByEmail(email);
    if (!user) throw new ApiError(400, 'Invalid or expired verification code.');

    const canonicalEmail = user.email;
    const hashedInputToken = crypto.createHash('sha256').update(token.trim()).digest('hex');

    const deleted = await prisma.passwordResetToken.deleteMany({
      where: {
        email: canonicalEmail,
        token: hashedInputToken,
        expiresAt: { gt: new Date() },
      },
    });

    if (deleted.count === 0) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    const hashedPassword = await bcrypt.hash(passwordStr, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });

    await revokeAllRefreshTokens(user.id);

    return { success: true };
  },

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
    if (!user) throw new ApiError(404, 'User not found.');

    const valid = user.password ? await bcrypt.compare(currentPassword, user.password) : false;
    if (!valid) throw new ApiError(400, 'Current password is incorrect.');

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({ where: { id: userId }, data: { password: hashedPassword } });

    await revokeAllRefreshTokens(userId);

    return { success: true };
  },

  async getDeletionInfo(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        password: true,
        permission: true,
        wallet: { select: { palPoints: true } },
        vendor: { select: { id: true, status: true, businessName: true } },
        creatorProfile: { select: { id: true, status: true, username: true } },
        _count: {
          select: {
            redemptions: { where: { status: 'PENDING' } },
          },
        },
      },
    });
    if (!user) throw new ApiError(404, 'User not found.');

    const isAdmin = await userHasAdminDashboardAccess(userId);

    return {
      hasPassword: Boolean(user.password),
      palPoints: user.wallet?.palPoints ?? 0,
      pendingRedemptions: user._count.redemptions,
      vendor: user.vendor
        ? { id: user.vendor.id, status: user.vendor.status, businessName: user.vendor.businessName }
        : null,
      creator: user.creatorProfile
        ? {
            id: user.creatorProfile.id,
            status: user.creatorProfile.status,
            username: user.creatorProfile.username,
          }
        : null,
      canSelfDelete: !isAdmin,
    };
  },

  async requestAccountDeletionCode(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user) throw new ApiError(404, 'User not found.');
    if (await userHasAdminDashboardAccess(userId)) {
      throw new ApiError(403, 'Admin accounts cannot be deleted from the app.');
    }
    return this.forgotPassword(user.email, 'account_deletion');
  },

  async verifyResetOtp(email: string, otp: string) {
    const user = await findUserByEmail(email);
    if (!user) throw new ApiError(400, 'Invalid or expired verification code.');

    const record = await prisma.passwordResetToken.findUnique({ where: { email: user.email } });
    const hashedInputToken = crypto.createHash('sha256').update(otp.toUpperCase()).digest('hex');
    if (!record || record.token !== hashedInputToken || record.expiresAt < new Date()) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }

    // Consume OTP immediately — reset step must use the issued reset session token.
    const resetSessionToken = crypto.randomUUID();
    const resetSessionHash = crypto.createHash('sha256').update(resetSessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.passwordResetToken.update({
      where: { email: user.email },
      data: { token: resetSessionHash, expiresAt },
    });

    return { valid: true, resetSessionToken };
  },

  async verifyDeletionOtp(email: string, otp: string) {
    const storageKey = deletionOtpStorageKey(normalizeEmail(email));
    const hashedInputToken = crypto.createHash('sha256').update(otp.trim().toUpperCase()).digest('hex');
    const consumed = await prisma.passwordResetToken.deleteMany({
      where: {
        email: storageKey,
        token: hashedInputToken,
        expiresAt: { gt: new Date() },
      },
    });
    if (consumed.count === 0) {
      throw new ApiError(400, 'Invalid or expired verification code.');
    }
    return { valid: true };
  },

  async deleteAccount(userId: string, password: string | undefined, confirmDeletion: boolean, otp?: string) {
    if (!confirmDeletion) {
      throw new ApiError(400, 'Account deletion must be explicitly confirmed.');
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        password: true,
        permission: true,
        wallet: { select: { palPoints: true } },
        vendor: { select: { id: true } },
        creatorProfile: { select: { id: true } },
        _count: { select: { redemptions: { where: { status: 'PENDING' } } } },
      },
    });
    if (!user) throw new ApiError(404, 'User not found.');
    if (await userHasAdminDashboardAccess(userId)) {
      throw new ApiError(403, 'Admin accounts cannot be deleted from the app.');
    }

    const trimmedPassword = password?.trim() || '';
    const trimmedOtp = otp?.trim() || '';

    if (user.password) {
      if (trimmedPassword) {
        const valid = await bcrypt.compare(trimmedPassword, user.password);
        if (!valid) throw new ApiError(400, 'Password is incorrect.');
      } else if (!trimmedOtp) {
        throw new ApiError(400, 'Password or email verification code is required.');
      }
      if (trimmedOtp) {
        await this.verifyDeletionOtp(user.email, trimmedOtp);
      }
    } else {
      // Social / passwordless user: require verified email deletion OTP
      if (!trimmedOtp) {
        throw new ApiError(400, 'Email verification code is required for passwordless accounts.');
      }
      await this.verifyDeletionOtp(user.email, trimmedOtp);
    }

    const forfeitedPalPoints = user.wallet?.palPoints ?? 0;
    const cancelledPendingRedemptions = user._count.redemptions;

    // Collect every Cloudinary asset this user owns BEFORE the transaction —
    // ownership is proven by rows that cascade away with the user.
    const mediaAssets = await collectUserOwnedMediaAssets(userId);

    // Permanent delete — schema has no soft-delete column; related rows cascade or null per Prisma.
    await prisma.$transaction(async (tx) => {
      await tx.redemption.updateMany({
        where: { userId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await cleanupUnlinkedUserRecords(tx, userId);
      await tx.user.delete({ where: { id: userId } });
    }, { maxWait: 10_000, timeout: 20_000 });

    // Post-commit CDN purge (compensating action). The database is already
    // consistent; purgeUserMediaAssets never throws — per-asset failures are
    // persisted to MediaCleanupTask for the retry job.
    const mediaCleanup = await purgeUserMediaAssets(mediaAssets, userId).catch((purgeErr) => {
      logger.error({ err: purgeErr, userId }, 'Account media cleanup crashed after delete');
      return null;
    });

    logger.info(
      { userId, forfeitedPalPoints, cancelledPendingRedemptions, vendorRemoved: !!user.vendor, creatorRemoved: !!user.creatorProfile, mediaCleanup },
      'Account permanently deleted',
    );

    return {
      deleted: true,
      forfeitedPalPoints,
      cancelledPendingRedemptions,
      vendorRemoved: !!user.vendor,
      creatorRemoved: !!user.creatorProfile,
      mediaCleanup,
    };
  },

  async updateProfile(userId: string, data: any) {
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.bio !== undefined) updateData.bio = data.bio;
    if (data.interests !== undefined) updateData.interests = data.interests;
    if (data.avatarStyle !== undefined) updateData.avatarStyle = data.avatarStyle;
    if (data.avatar !== undefined) updateData.avatar = data.avatar;

    const updated = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        email: true,
        name: true,
        permission: true,
        activeMode: true,
        bio: true,
        interests: true,
        avatarStyle: true,
        avatar: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            reviews: true,
          },
        },
        checkIns: {
          select: {
            placeId: true,
          },
        },
        creatorProfile: {
          select: {
            id: true,
            username: true,
            fullName: true,
            bio: true,
            travelCategories: true,
            instagramUrl: true,
            youtubeUrl: true,
            sampleReelUrl: true,
            applicationReason: true,
            status: true,
            rejectionReason: true,
            followerCount: true,
            totalViews: true,
            verified: true,
          },
        },
        vendor: {
          select: { id: true, businessName: true, status: true, vendorCode: true },
        },
      },
    });

    return enrichUserWithRoles(updated);
  },

  async setActiveMode(userId: string, activeMode: Role) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        permission: true,
        activeMode: true,
      },
    });
    if (!user) throw new ApiError(404, 'User not found.');

    await ensureBaseUserRole(userId);
    await assertCanActivate(userId, activeMode);

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { activeMode },
      select: {
        id: true,
        email: true,
        name: true,
        permission: true,
        activeMode: true,
        creatorProfile: {
          select: {
            id: true,
            username: true,
            fullName: true,
            bio: true,
            travelCategories: true,
            instagramUrl: true,
            youtubeUrl: true,
            sampleReelUrl: true,
            applicationReason: true,
            rejectionReason: true,
            status: true,
            followerCount: true,
            totalViews: true,
            verified: true,
          },
        },
        vendor: {
          select: { id: true, businessName: true, status: true, vendorCode: true },
        },
      },
    });
    const enriched = await enrichUserWithRoles(updated);
    return {
      user: enriched,
      accessToken: generateAccessToken(enriched),
    };
  },

  async setupVendor(emailOverride?: string) {
    const email = emailOverride || process.env.SEED_VENDOR_EMAIL || 'streetstory@palsafar.com';
    const password = process.env.SEED_VENDOR_PASSWORD || 'Vendor@123';
    const name = 'Madan Mahal Heritage Cafe';

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await prisma.user.upsert({
      where: { email },
      update: {
        name,
        permission: Role.VENDOR,
        activeMode: Role.VENDOR,
        ...(process.env.NODE_ENV !== 'production' ? { password: hashedPassword } : {}),
      },
      create: {
        email,
        name,
        permission: Role.VENDOR,
        activeMode: Role.VENDOR,
        password: hashedPassword,
      },
    });

    let vendor = await prisma.vendor.findUnique({ where: { userId: user.id } });
    if (!vendor) {
      const admin = await prisma.user.findFirst({ where: { permission: Role.ADMIN } });
      vendor = await prisma.vendor.create({
        data: {
          userId: user.id,
          businessName: name,
          businessType: 'restaurant',
          phone: '+91 98765 43200',
          address: 'Street No. 1, Near Center, Jabalpur',
          city: 'Jabalpur',
          state: 'Madhya Pradesh',
          latitude: 23.161,
          longitude: 79.902,
          description: 'A cozy cafe near the historic Madan Mahal Fort serving delicious snacks.',
          imageUrl: 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=480',
          operatingHours: '09:00 AM - 10:00 PM',
          status: VendorStatus.APPROVED,
          reviewedById: admin?.id ?? null,
          reviewedAt: new Date(),
          showOnMap: true,
          showContact: true,
          showWebsite: true,
          showImages: true,
          showOffers: true,
          showReels: true,
          showNavigation: true,
        },
      });
    }

    await roleTransitionService.applyVerificationOutcome({
      userId: user.id,
      role: Role.VENDOR,
      status: RoleAssignmentStatus.APPROVED,
    });

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { id: true, email: true, name: true, permission: true, activeMode: true },
    });

    return {
      ...(await enrichUserWithRoles(refreshed)),
      vendorId: vendor.id,
      vendorStatus: vendor.status,
    };
  },
};

export function generateAccessToken(user: {
  id: string;
  email: string;
  permission: Role;
  activeMode: Role;
  name: string;
  roles?: Role[];
  approvedRoles?: Role[];
}): string {
  const roles = user.approvedRoles ?? user.roles ?? defaultJwtRoles(user.permission);

  return jwt.sign(
    {
      userId: user.id,
      email: user.email,
      permission: user.permission,
      activeMode: user.activeMode,
      roles,
      role: user.permission,
      activeRole: user.activeMode,
      name: user.name,
      jti: crypto.randomUUID(),
    },
    env.jwt.secret,
    { expiresIn: ACCESS_TOKEN_EXPIRY, algorithm: 'HS256' },
  );
}

async function createRefreshToken(userId: string): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS);

  await prisma.refreshToken.create({
    data: { token: hashRefreshToken(token), userId, expiresAt },
  });

  return token;
}
