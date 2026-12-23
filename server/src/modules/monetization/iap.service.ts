import crypto from 'crypto';
import {
  CreatorStatus,
  PlanAudience,
  PlanBillingPeriod,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
  VendorStatus,
  VendorSubscriptionStatus,
} from '@prisma/client';
import { prisma } from '../../config/database';
import { logger } from '../../config/logger';
import { ApiError } from '../../shared/utils/ApiError';
import { plansService } from './plans.service';
import { paymentsService } from './payments.service';
import { subscriptionAuditService } from './subscription-audit.service';

// Official Apple Root CA - G3 SHA-256 fingerprint (uppercase hex without colons).
const APPLE_ROOT_CA_G3_SHA256 =
  process.env.APPLE_ROOT_CA_G3_SHA256?.replace(/[^A-Fa-f0-9]/g, '').toUpperCase() ||
  '63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179';

export interface AppleTransactionClaims {
  transactionId: string;
  originalTransactionId?: string;
  bundleId: string;
  productId: string;
  purchaseDate?: number;
  expiresDate?: number;
  revocationDate?: number;
  revocationReason?: number;
  type?: string;
  environment?: 'Sandbox' | 'Production' | string;
}

export interface AppleNotificationPayload {
  notificationType: string;
  subtype?: string;
  notificationUUID?: string;
  data?: {
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
    signedRenewalInfo?: string;
  };
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

/**
 * Cryptographically verify an Apple StoreKit 2 JWS (signedTransactionInfo or
 * App Store Server Notification V2 signedPayload) using the embedded x5c X.509
 * certificate chain and ES256 signature.
 */
export function verifyAppleSignedJws<T = Record<string, unknown>>(
  jws: string,
  options?: { allowUnpinnedTestChain?: boolean },
): T {
  if (!jws || typeof jws !== 'string') {
    throw new ApiError(400, 'Missing Apple JWS payload');
  }
  const parts = jws.split('.');
  if (parts.length !== 3) {
    throw new ApiError(400, 'Malformed Apple JWS token');
  }
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; x5c?: string[] };
  try {
    header = decodeBase64UrlJson<{ alg?: string; x5c?: string[] }>(headerB64);
  } catch {
    throw new ApiError(400, 'Malformed Apple JWS header');
  }

  if (header.alg !== 'ES256') {
    throw new ApiError(401, `Unsupported Apple JWS algorithm: ${String(header.alg)}`);
  }
  if (!Array.isArray(header.x5c) || header.x5c.length < 2) {
    throw new ApiError(401, 'Apple JWS missing x5c certificate chain');
  }

  let certs: crypto.X509Certificate[];
  try {
    certs = header.x5c.map((b64) => {
      const der = Buffer.from(b64, 'base64');
      return new crypto.X509Certificate(der);
    });
  } catch {
    throw new ApiError(401, 'Invalid x5c certificate in Apple JWS');
  }

  const now = Date.now();
  for (let i = 0; i < certs.length; i++) {
    const cert = certs[i];
    const notBefore = Date.parse(cert.validFrom);
    const notAfter = Date.parse(cert.validTo);
    if (!Number.isFinite(notBefore) || !Number.isFinite(notAfter) || now < notBefore || now > notAfter) {
      throw new ApiError(401, 'Apple x5c certificate is expired or not yet valid');
    }
    if (i < certs.length - 1) {
      const parent = certs[i + 1];
      if (!cert.verify(parent.publicKey)) {
        throw new ApiError(401, 'Apple x5c certificate chain signature invalid');
      }
    }
  }

  const allowUnpinned =
    options?.allowUnpinnedTestChain !== undefined
      ? options.allowUnpinnedTestChain
      : process.env.NODE_ENV === 'test' && process.env.APPLE_IAP_REQUIRE_ROOT_PIN !== 'true';

  if (!allowUnpinned) {
    const rootCert = certs[certs.length - 1];
    const rootFp = rootCert.fingerprint256.replace(/[^A-Fa-f0-9]/g, '').toUpperCase();
    if (rootFp !== APPLE_ROOT_CA_G3_SHA256) {
      throw new ApiError(401, 'Apple x5c root certificate does not match Apple Root CA G3');
    }
  }

  const leafCert = certs[0];
  const verifier = crypto.createVerify('SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureValid = verifier.verify(
    { key: leafCert.publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sigB64, 'base64url'),
  );
  if (!signatureValid) {
    throw new ApiError(401, 'Apple JWS signature verification failed');
  }

  try {
    return decodeBase64UrlJson<T>(payloadB64);
  } catch {
    throw new ApiError(400, 'Malformed Apple JWS payload');
  }
}

function timingSafeSecretEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function assertAudienceRoleEligibility(userId: string, audience: PlanAudience): Promise<void> {
  if (audience === PlanAudience.USER_PREMIUM) return;

  if (audience === PlanAudience.VENDOR) {
    const vendor = await prisma.vendor.findUnique({
      where: { userId },
      select: { status: true, suspendedAt: true },
    });
    if (!vendor || vendor.status !== VendorStatus.APPROVED || vendor.suspendedAt) {
      throw new ApiError(403, 'An approved vendor account is required before activating a vendor plan');
    }
    return;
  }

  if (audience === PlanAudience.CREATOR) {
    const creator = await prisma.creatorProfile.findUnique({
      where: { userId },
      select: { status: true },
    });
    if (!creator || creator.status !== CreatorStatus.APPROVED) {
      throw new ApiError(403, 'An approved creator profile is required before activating a creator plan');
    }
  }
}

async function syncAudienceEntitlementSideEffects(
  userId: string,
  audience: PlanAudience,
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'GRACE' | 'PAST_DUE',
  expiresAt?: Date,
) {
  if (audience === PlanAudience.VENDOR) {
    const vendorSubStatus =
      status === 'ACTIVE'
        ? VendorSubscriptionStatus.ACTIVE
        : status === 'GRACE' || status === 'PAST_DUE'
          ? VendorSubscriptionStatus.GRACE
          : VendorSubscriptionStatus.EXPIRED;
    await prisma.vendor.updateMany({
      where: { userId },
      data: {
        subscriptionStatus: vendorSubStatus,
        ...(vendorSubStatus === VendorSubscriptionStatus.EXPIRED ? { showOnMap: false } : {}),
      },
    });
  } else if (audience === PlanAudience.CREATOR) {
    if (status === 'ACTIVE' && expiresAt) {
      await prisma.creatorProfile.updateMany({
        where: { userId },
        data: { membershipExpiresAt: expiresAt },
      });
    } else if (status === 'EXPIRED' || status === 'CANCELLED') {
      await prisma.creatorProfile.updateMany({
        where: { userId },
        data: { membershipExpiresAt: new Date(0), uploadLimit: null },
      });
    }
  }
}

/**
 * Server-side IAP verification for Apple StoreKit 2 & Google Play Billing.
 * Google Play / Apple credentials are mandatory — purchases are NEVER activated
 * from an unverified client token.
 */
export const iapService = {
  async verifyAndActivate(
    userId: string,
    input: {
      platform: 'android' | 'ios';
      productId: string;
      purchaseToken: string;
      transactionId?: string;
      planId: string;
      period: PlanBillingPeriod;
    },
  ) {
    const plan = await plansService.getById(input.planId);
    if (plan.status !== 'ACTIVE') {
      throw new ApiError(400, 'This plan is not available');
    }

    await assertAudienceRoleEligibility(userId, plan.audience);

    const expectedSku =
      input.period === PlanBillingPeriod.YEARLY
        ? (input.platform === 'ios' ? plan.appleProductIdYearly : plan.googleProductIdYearly)
        : (input.platform === 'ios' ? plan.appleProductIdMonthly : plan.googleProductIdMonthly);

    if (!expectedSku || expectedSku !== input.productId) {
      throw new ApiError(400, 'Product ID does not match the selected plan');
    }

    const preliminaryId =
      input.transactionId || `${input.platform}:${input.productId}:${input.purchaseToken.slice(0, 48)}`;

    const existingPreCheck = await prisma.paymentTransaction.findFirst({
      where: { providerPaymentId: preliminaryId },
    });
    if (existingPreCheck?.status === PaymentStatus.CAPTURED) {
      if (existingPreCheck.userId !== userId) {
        throw new ApiError(409, 'This purchase receipt is already registered to another PalSafar account');
      }
      const entitlements = await import('./entitlements.service').then((m) =>
        m.entitlementsService.getForUser(userId),
      );
      return { alreadyProcessed: true, entitlements };
    }

    let verifiedTxId = preliminaryId;
    let verifiedSubscriptionId = input.purchaseToken;
    let verifiedExpiresAt: Date | null = null;
    let verifiedRaw: Record<string, unknown> = {
      productId: input.productId,
      transactionId: input.transactionId,
    };

    if (input.platform === 'android') {
      const playData = await this.verifyGooglePlay(input.productId, input.purchaseToken);
      if (playData.expiryTimeMillis && Number.isFinite(Number(playData.expiryTimeMillis))) {
        verifiedExpiresAt = new Date(Number(playData.expiryTimeMillis));
      }
      if (playData.orderId) {
        verifiedTxId = String(playData.orderId);
      }
      verifiedRaw = {
        ...verifiedRaw,
        orderId: playData.orderId ?? null,
        paymentState: playData.paymentState ?? null,
        expiryTimeMillis: playData.expiryTimeMillis ?? null,
        autoRenewing: playData.autoRenewing ?? null,
      };
    } else {
      const appleClaims = await this.verifyApple(input.purchaseToken, input.transactionId, expectedSku);
      verifiedTxId = appleClaims.transactionId;
      verifiedSubscriptionId = appleClaims.originalTransactionId || appleClaims.transactionId;
      if (appleClaims.expiresDate && Number.isFinite(appleClaims.expiresDate)) {
        verifiedExpiresAt = new Date(appleClaims.expiresDate);
      }
      verifiedRaw = {
        ...verifiedRaw,
        transactionId: appleClaims.transactionId,
        originalTransactionId: appleClaims.originalTransactionId ?? null,
        bundleId: appleClaims.bundleId,
        environment: appleClaims.environment ?? null,
        expiresDate: appleClaims.expiresDate ?? null,
      };
    }

    // Re-check canonical verified transaction ID against cross-account replay.
    const existing = await prisma.paymentTransaction.findFirst({
      where: { providerPaymentId: verifiedTxId },
    });
    if (existing?.status === PaymentStatus.CAPTURED) {
      if (existing.userId !== userId) {
        throw new ApiError(409, 'This purchase receipt is already registered to another PalSafar account');
      }
      const entitlements = await import('./entitlements.service').then((m) =>
        m.entitlementsService.getForUser(userId),
      );
      return { alreadyProcessed: true, entitlements };
    }

    const price = plan.prices.find((p) => p.period === input.period);
    const provider =
      input.platform === 'android' ? PaymentProvider.GOOGLE_PLAY : PaymentProvider.APPLE_IAP;

    const { subscription, transaction } = await prisma.$transaction(async (tx) => {
      const sub = await paymentsService.activateSubscription({
        userId,
        planId: plan.id,
        audience: plan.audience,
        period: input.period,
        provider,
        providerPaymentId: verifiedTxId,
        providerSubscriptionId: verifiedSubscriptionId,
        expiresAtOverride: verifiedExpiresAt,
        amountPaise: price?.amountPaise ?? 0,
        currency: price?.currency ?? 'INR',
        tx,
      });

      const txn = await tx.paymentTransaction.create({
        data: {
          userId,
          subscriptionId: sub.id,
          provider,
          status: PaymentStatus.CAPTURED,
          amountPaise: price?.amountPaise ?? 0,
          currency: price?.currency ?? 'INR',
          description: `${plan.name} (${input.period}) via ${input.platform}`,
          providerPaymentId: verifiedTxId,
          providerOrderId: input.productId,
          paidAt: new Date(),
          rawPayload: verifiedRaw as Prisma.InputJsonValue,
        },
      });

      return { subscription: sub, transaction: txn };
    }, { timeout: 15000 });

    await paymentsService.createInvoice(userId, transaction.id);
    const { entitlementsService } = await import('./entitlements.service');
    const entitlements = await entitlementsService.getForUser(userId);

    return { alreadyProcessed: false, subscription, transaction, entitlements };
  },

  async restorePurchases(
    userId: string,
    input: {
      platform: 'android' | 'ios';
      purchases: Array<{
        productId: string;
        purchaseToken: string;
        transactionId?: string;
      }>;
    },
  ) {
    const activePlans = await prisma.subscriptionPlan.findMany({
      where: { status: 'ACTIVE' },
      include: { prices: { where: { isActive: true } } },
    });

    let restoredCount = 0;
    let skippedCount = 0;
    const errors: Array<{ productId: string; reason: string }> = [];

    for (const item of input.purchases) {
      const matched = activePlans.find((p) => {
        if (input.platform === 'ios') {
          return p.appleProductIdMonthly === item.productId || p.appleProductIdYearly === item.productId;
        }
        return p.googleProductIdMonthly === item.productId || p.googleProductIdYearly === item.productId;
      });
      if (!matched) {
        skippedCount++;
        errors.push({ productId: item.productId, reason: 'Unrecognized store product ID' });
        continue;
      }

      const period =
        input.platform === 'ios'
          ? (matched.appleProductIdYearly === item.productId ? PlanBillingPeriod.YEARLY : PlanBillingPeriod.MONTHLY)
          : (matched.googleProductIdYearly === item.productId ? PlanBillingPeriod.YEARLY : PlanBillingPeriod.MONTHLY);

      try {
        const res = await this.verifyAndActivate(userId, {
          platform: input.platform,
          productId: item.productId,
          purchaseToken: item.purchaseToken,
          transactionId: item.transactionId,
          planId: matched.id,
          period,
        });
        if (!res.alreadyProcessed) {
          restoredCount++;
        } else {
          restoredCount++;
        }
      } catch (err) {
        skippedCount++;
        errors.push({
          productId: item.productId,
          reason: err instanceof Error ? err.message : 'Verification failed',
        });
      }
    }

    const { entitlementsService } = await import('./entitlements.service');
    const entitlements = await entitlementsService.getForUser(userId);
    return { restoredCount, skippedCount, errors, entitlements };
  },

  async verifyGooglePlay(productId: string, purchaseToken: string) {
    const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.palsasafar';
    const credentialsJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    if (!credentialsJson) {
      throw new ApiError(
        503,
        'Google Play billing verification is not configured. Set GOOGLE_PLAY_SERVICE_ACCOUNT_JSON.',
      );
    }

    let credentials: object;
    try {
      credentials = JSON.parse(credentialsJson);
    } catch {
      throw new ApiError(500, 'Invalid GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { google } = require('googleapis');
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });
    const androidpublisher = google.androidpublisher({ version: 'v3', auth });
    const res = await androidpublisher.purchases.subscriptions.get({
      packageName,
      subscriptionId: productId,
      token: purchaseToken,
    });

    const data = res.data;
    if (!data) throw new ApiError(400, 'Google Play returned empty purchase data');
    // paymentState 1 = received; 2 = free trial; 0 = pending
    if (data.paymentState === 0) {
      throw new ApiError(402, 'Purchase is still pending');
    }
    if (data.expiryTimeMillis && Number(data.expiryTimeMillis) < Date.now()) {
      throw new ApiError(400, 'Subscription already expired');
    }
    return data;
  },

  async verifyApple(
    purchaseToken: string,
    transactionId?: string,
    expectedProductId?: string,
  ): Promise<AppleTransactionClaims> {
    const issuerId = process.env.APPLE_IAP_ISSUER_ID;
    const keyId = process.env.APPLE_IAP_KEY_ID;
    const privateKey = process.env.APPLE_IAP_PRIVATE_KEY;
    const bundleId = process.env.APPLE_IAP_BUNDLE_ID;

    if (!issuerId || !keyId || !privateKey || !bundleId) {
      throw new ApiError(
        503,
        'Apple IAP verification is not configured. Set APPLE_IAP_ISSUER_ID, APPLE_IAP_KEY_ID, APPLE_IAP_PRIVATE_KEY, APPLE_IAP_BUNDLE_ID.',
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jwt = require('jsonwebtoken');
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      {
        iss: issuerId,
        iat: now,
        exp: now + 3600,
        aud: 'appstoreconnect-v1',
        bid: bundleId,
      },
      privateKey.replace(/\\n/g, '\n'),
      { algorithm: 'ES256', header: { alg: 'ES256', kid: keyId, typ: 'JWT' } },
    );

    const txId = transactionId || purchaseToken;
    const configuredEnv = process.env.APPLE_IAP_ENV === 'sandbox' ? 'sandbox' : 'production';
    const base =
      configuredEnv === 'sandbox'
        ? 'https://api.storekit-sandbox.itunes.apple.com'
        : 'https://api.storekit.itunes.apple.com';

    const res = await fetch(`${base}/inApps/v1/transactions/${encodeURIComponent(txId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      const text = await res.text();
      throw new ApiError(400, `Apple IAP verification failed: ${text || res.statusText}`);
    }

    const body = (await res.json()) as { signedTransactionInfo?: string };
    if (!body?.signedTransactionInfo) {
      throw new ApiError(400, 'Apple response missing signedTransactionInfo JWS');
    }

    const claims = verifyAppleSignedJws<AppleTransactionClaims>(body.signedTransactionInfo);
    if (claims.bundleId !== bundleId) {
      throw new ApiError(403, 'Apple transaction bundleId mismatch');
    }
    if (expectedProductId && claims.productId !== expectedProductId) {
      throw new ApiError(400, 'Apple transaction productId mismatch');
    }
    if (configuredEnv === 'production' && claims.environment === 'Sandbox') {
      throw new ApiError(400, 'Sandbox Apple receipts cannot be activated in production');
    }
    if (claims.revocationDate) {
      throw new ApiError(403, 'Apple transaction has been refunded or revoked');
    }
    if (claims.expiresDate && claims.expiresDate <= Date.now()) {
      throw new ApiError(400, 'Apple subscription has already expired');
    }

    return claims;
  },

  async handleAppleNotification(signedPayload: string) {
    const bundleId = process.env.APPLE_IAP_BUNDLE_ID;
    if (!bundleId) {
      throw new ApiError(503, 'APPLE_IAP_BUNDLE_ID is not configured');
    }
    const notification = verifyAppleSignedJws<AppleNotificationPayload>(signedPayload);
    if (notification.data?.bundleId && notification.data.bundleId !== bundleId) {
      throw new ApiError(403, 'Apple notification bundleId mismatch');
    }
    if (!notification.data?.signedTransactionInfo) {
      return { ignored: true, reason: 'missing_transaction_info' };
    }

    const txClaims = verifyAppleSignedJws<AppleTransactionClaims>(notification.data.signedTransactionInfo);
    if (txClaims.bundleId !== bundleId) {
      throw new ApiError(403, 'Apple notification transaction bundleId mismatch');
    }

    const lookupIds = [txClaims.originalTransactionId, txClaims.transactionId].filter(Boolean) as string[];
    const sub = await prisma.userSubscription.findFirst({
      where: {
        provider: PaymentProvider.APPLE_IAP,
        providerSubscriptionId: { in: lookupIds },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!sub) {
      logger.warn({ notificationType: notification.notificationType, lookupIds }, 'Apple webhook subscription not found');
      return { ignored: true, reason: 'subscription_not_found' };
    }

    const type = notification.notificationType;
    if (type === 'REFUND' || type === 'REVOKE') {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.CANCELLED, cancelledAt: new Date(), autoRenew: false },
      });
      await prisma.paymentTransaction.updateMany({
        where: { subscriptionId: sub.id, status: PaymentStatus.CAPTURED },
        data: { status: PaymentStatus.REFUNDED },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'CANCELLED');
      await subscriptionAuditService.log({
        actorId: sub.userId,
        action: 'SUBSCRIPTION_REVOKED',
        entityType: 'UserSubscription',
        entityId: sub.id,
        after: { source: 'APPLE_WEBHOOK', type, transactionId: txClaims.transactionId },
      });
      return { processed: true, status: 'CANCELLED' };
    }

    if (type === 'EXPIRED' || type === 'GRACE_PERIOD_EXPIRED') {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.EXPIRED },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'EXPIRED');
      return { processed: true, status: 'EXPIRED' };
    }

    if (type === 'DID_CHANGE_RENEWAL_STATUS') {
      const autoRenew = notification.subtype !== 'AUTO_RENEW_DISABLED';
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { autoRenew },
      });
      return { processed: true, autoRenew };
    }

    if (type === 'DID_RENEW' || type === 'SUBSCRIBED' || type === 'DID_RECOVER') {
      const nextEnd = txClaims.expiresDate
        ? new Date(txClaims.expiresDate)
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: {
          status: SubscriptionStatus.ACTIVE,
          currentPeriodEnd: nextEnd,
          cancelledAt: null,
          autoRenew: true,
        },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'ACTIVE', nextEnd);
      return { processed: true, status: 'ACTIVE', expiresAt: nextEnd.toISOString() };
    }

    return { ignored: true, type };
  },

  async handleGoogleRtdn(body: { message?: { data?: string } }, providedToken?: string) {
    const expectedToken = process.env.GOOGLE_PLAY_RTDN_TOKEN;
    if (!expectedToken) {
      throw new ApiError(503, 'GOOGLE_PLAY_RTDN_TOKEN is not configured');
    }
    if (!providedToken || !timingSafeSecretEqual(expectedToken, providedToken)) {
      throw new ApiError(401, 'Invalid Google Play RTDN verification token');
    }
    if (!body?.message?.data) {
      throw new ApiError(400, 'Missing Pub/Sub message data');
    }

    let decoded: {
      packageName?: string;
      subscriptionNotification?: {
        notificationType?: number;
        purchaseToken?: string;
        subscriptionId?: string;
      };
    };
    try {
      decoded = JSON.parse(Buffer.from(body.message.data, 'base64').toString('utf8'));
    } catch {
      throw new ApiError(400, 'Invalid base64 Pub/Sub payload');
    }

    const expectedPkg = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.palsasafar';
    if (decoded.packageName && decoded.packageName !== expectedPkg) {
      throw new ApiError(403, 'Google Play packageName mismatch');
    }

    const notif = decoded.subscriptionNotification;
    if (!notif?.purchaseToken || typeof notif.notificationType !== 'number') {
      return { ignored: true, reason: 'not_a_subscription_notification' };
    }

    const sub = await prisma.userSubscription.findFirst({
      where: {
        provider: PaymentProvider.GOOGLE_PLAY,
        providerSubscriptionId: notif.purchaseToken,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!sub) {
      return { ignored: true, reason: 'subscription_not_found' };
    }

    const nType = notif.notificationType;
    // 1=RECOVERED, 2=RENEWED, 4=PURCHASED, 7=RESTARTED -> ACTIVE
    // 3=CANCELED -> autoRenew=false
    // 5=ON_HOLD -> PAST_DUE, 6=IN_GRACE_PERIOD -> GRACE
    // 12=REVOKED -> CANCELLED + REFUNDED, 13=EXPIRED -> EXPIRED
    if (nType === 12) {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.CANCELLED, cancelledAt: new Date(), autoRenew: false },
      });
      await prisma.paymentTransaction.updateMany({
        where: { subscriptionId: sub.id, status: PaymentStatus.CAPTURED },
        data: { status: PaymentStatus.REFUNDED },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'CANCELLED');
      return { processed: true, status: 'CANCELLED' };
    }

    if (nType === 13) {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.EXPIRED },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'EXPIRED');
      return { processed: true, status: 'EXPIRED' };
    }

    if (nType === 3) {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { autoRenew: false },
      });
      return { processed: true, autoRenew: false };
    }

    if (nType === 5) {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.PAST_DUE },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'PAST_DUE');
      return { processed: true, status: 'PAST_DUE' };
    }

    if (nType === 6) {
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.GRACE },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'GRACE');
      return { processed: true, status: 'GRACE' };
    }

    if ([1, 2, 4, 7].includes(nType)) {
      let nextEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      if (notif.subscriptionId && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) {
        try {
          const playData = await this.verifyGooglePlay(notif.subscriptionId, notif.purchaseToken);
          if (playData.expiryTimeMillis && Number.isFinite(Number(playData.expiryTimeMillis))) {
            nextEnd = new Date(Number(playData.expiryTimeMillis));
          }
        } catch (err) {
          logger.warn({ err, subscriptionId: sub.id }, 'Google RTDN refresh call failed; preserving fallback period');
        }
      }
      await prisma.userSubscription.update({
        where: { id: sub.id },
        data: {
          status: SubscriptionStatus.ACTIVE,
          currentPeriodEnd: nextEnd,
          cancelledAt: null,
          autoRenew: true,
        },
      });
      await syncAudienceEntitlementSideEffects(sub.userId, sub.audience, 'ACTIVE', nextEnd);
      return { processed: true, status: 'ACTIVE', expiresAt: nextEnd.toISOString() };
    }

    return { ignored: true, notificationType: nType };
  },

  async cancelSubscription(userId: string, subscriptionId: string) {
    const sub = await prisma.userSubscription.findFirst({
      where: { id: subscriptionId, userId },
    });
    if (!sub) {
      throw new ApiError(404, 'Subscription not found');
    }
    if (sub.status === SubscriptionStatus.CANCELLED || sub.status === SubscriptionStatus.EXPIRED) {
      return { subscription: sub, message: 'Subscription is already ended' };
    }

    const updated = await prisma.userSubscription.update({
      where: { id: sub.id },
      data: { autoRenew: false },
    });
    await subscriptionAuditService.log({
      actorId: userId,
      action: 'SUBSCRIPTION_CANCEL_REQUESTED',
      entityType: 'UserSubscription',
      entityId: sub.id,
      after: { provider: sub.provider, expiresAt: sub.currentPeriodEnd.toISOString() },
    });

    const storeHint =
      sub.provider === PaymentProvider.APPLE_IAP
        ? 'Auto-renewal disabled locally. To cancel store billing, manage subscriptions in iOS Settings -> Apple ID -> Subscriptions.'
        : sub.provider === PaymentProvider.GOOGLE_PLAY
          ? 'Auto-renewal disabled locally. To cancel store billing, manage subscriptions in Google Play Store -> Payments & subscriptions.'
          : 'Auto-renewal disabled. Access remains active until the end of your current period.';

    return { subscription: updated, message: storeHint };
  },
};
