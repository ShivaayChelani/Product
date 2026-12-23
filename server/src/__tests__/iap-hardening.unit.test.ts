import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, plansMock, paymentsMock, auditMock, entitlementsMock } = vi.hoisted(() => ({
  prismaMock: {
    vendor: { findUnique: vi.fn(), updateMany: vi.fn() },
    creatorProfile: { findUnique: vi.fn(), updateMany: vi.fn() },
    paymentTransaction: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    subscriptionPlan: { findMany: vi.fn() },
    userSubscription: { findFirst: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  plansMock: { getById: vi.fn() },
  paymentsMock: { activateSubscription: vi.fn(), createInvoice: vi.fn() },
  auditMock: { log: vi.fn(async () => undefined) },
  entitlementsMock: { getForUser: vi.fn(async () => ({ isPremium: true, showAds: false })) },
}));

vi.mock('../config/database', () => ({
  prisma: prismaMock,
  isDatabaseShuttingDown: vi.fn(() => false),
  checkDatabaseReadiness: vi.fn(async () => ({ ready: true, latencyMs: 2 })),
}));
vi.mock('../modules/monetization/plans.service', () => ({ plansService: plansMock }));
vi.mock('../modules/monetization/payments.service', () => ({ paymentsService: paymentsMock }));
vi.mock('../modules/monetization/subscription-audit.service', () => ({ subscriptionAuditService: auditMock }));
vi.mock('../modules/monetization/entitlements.service', () => ({ entitlementsService: entitlementsMock }));

import { iapService, verifyAppleSignedJws } from '../modules/monetization/iap.service';

// Minimal ASN.1 DER helpers to build an ephemeral EC P-256 CA + leaf X.509 certificate pair at test runtime.
function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  if (len < 0x100) return Buffer.from([0x81, len]);
  return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}
function derInt(val: number | Buffer): Buffer {
  let buf = typeof val === 'number' ? Buffer.from([val]) : val;
  if (buf[0]! >= 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTag(0x02, buf);
}
function derOid(bytes: number[]): Buffer {
  return derTag(0x06, Buffer.from(bytes));
}
function derUtf8(s: string): Buffer {
  return derTag(0x0c, Buffer.from(s, 'utf8'));
}
function derUtcTime(d: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yy = pad(d.getUTCFullYear() % 100);
  const str = `${yy}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  return derTag(0x17, Buffer.from(str, 'ascii'));
}
function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0]), buf]));
}
function makeName(cn: string): Buffer {
  // OID 2.5.4.3 (CN) = 55 04 03
  return derSeq(derSet(derSeq(derOid([0x55, 0x04, 0x03]), derUtf8(cn))));
}
function buildSignedX509Der(opts: {
  serial: number;
  issuerCn: string;
  subjectCn: string;
  subjectSpkiDer: Buffer;
  issuerPrivateKey: crypto.KeyObject;
}): Buffer {
  // ecdsa-with-SHA256 OID 1.2.840.10045.4.3.2 = 2a 86 48 ce 3d 04 03 02
  const sigAlg = derSeq(derOid([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]));
  const version = derTag(0xa0, derInt(2)); // v3
  const now = Date.now();
  const validity = derSeq(derUtcTime(new Date(now - 60_000)), derUtcTime(new Date(now + 3600_000)));
  const tbs = derSeq(
    version,
    derInt(opts.serial),
    sigAlg,
    makeName(opts.issuerCn),
    validity,
    makeName(opts.subjectCn),
    opts.subjectSpkiDer,
  );
  const sig = crypto.sign('sha256', tbs, opts.issuerPrivateKey);
  return derSeq(tbs, sigAlg, derBitString(sig));
}

function createTestCertChain() {
  const caKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const leafKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const caSpki = caKeys.publicKey.export({ format: 'der', type: 'spki' });
  const leafSpki = leafKeys.publicKey.export({ format: 'der', type: 'spki' });
  const caDer = buildSignedX509Der({
    serial: 1,
    issuerCn: 'PalSafar Test CA',
    subjectCn: 'PalSafar Test CA',
    subjectSpkiDer: caSpki,
    issuerPrivateKey: caKeys.privateKey,
  });
  const leafDer = buildSignedX509Der({
    serial: 2,
    issuerCn: 'PalSafar Test CA',
    subjectCn: 'PalSafar Test Leaf',
    subjectSpkiDer: leafSpki,
    issuerPrivateKey: caKeys.privateKey,
  });
  return { caDer, leafDer, leafPrivateKey: leafKeys.privateKey };
}

function signEs256Jws(
  payload: Record<string, unknown>,
  chain: { caDer: Buffer; leafDer: Buffer; leafPrivateKey: crypto.KeyObject },
  alg = 'ES256',
): string {
  const headerB64 = Buffer.from(
    JSON.stringify({
      alg,
      x5c: [chain.leafDer.toString('base64'), chain.caDer.toString('base64')],
    }),
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${headerB64}.${payloadB64}`), {
    key: chain.leafPrivateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${headerB64}.${payloadB64}.${sig.toString('base64url')}`;
}

describe('Task 3 & 4 IAP cryptographic verification and store lifecycle hardening', () => {
  const origEnv = { ...process.env };
  const chain = createTestCertChain();

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...origEnv,
      NODE_ENV: 'test',
      APPLE_IAP_ISSUER_ID: 'iss-test',
      APPLE_IAP_KEY_ID: 'kid-test',
      APPLE_IAP_PRIVATE_KEY: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      APPLE_IAP_BUNDLE_ID: 'com.palsasafar',
      APPLE_IAP_ENV: 'production',
      GOOGLE_PLAY_RTDN_TOKEN: 'rtdn-secret-token',
    };
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
    paymentsMock.activateSubscription.mockResolvedValue({
      id: 'sub-1',
      userId: 'u-1',
      audience: 'USER_PREMIUM',
    });
    prismaMock.paymentTransaction.create.mockResolvedValue({ id: 'txn-1' });
    paymentsMock.createInvoice.mockResolvedValue({ id: 'inv-1' });
  });

  it('verifies a valid ES256 x5c JWS chain and rejects tampered/unpinned/wrong-alg JWS', () => {
    const valid = signEs256Jws({ transactionId: 'tx-1', bundleId: 'com.palsasafar' }, chain);
    expect(verifyAppleSignedJws<{ transactionId: string }>(valid).transactionId).toBe('tx-1');

    const [h, , s] = valid.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ transactionId: 'tx-hacked' })).toString('base64url');
    expect(() => verifyAppleSignedJws(`${h}.${tamperedPayload}.${s}`)).toThrow(/signature verification failed/i);

    const wrongAlg = signEs256Jws({ transactionId: 'tx-1' }, chain, 'HS256');
    expect(() => verifyAppleSignedJws(wrongAlg)).toThrow(/Unsupported Apple JWS algorithm/i);

    expect(() => verifyAppleSignedJws(valid, { allowUnpinnedTestChain: false })).toThrow(/Apple Root CA G3/i);
  });

  it('rejects revoked, sandbox-in-prod, wrong-bundleId, and cross-user Apple IAP receipts', async () => {
    plansMock.getById.mockResolvedValue({
      id: 'plan-prem',
      name: 'Premium',
      audience: 'USER_PREMIUM',
      status: 'ACTIVE',
      appleProductIdMonthly: 'com.palsafar.premium.monthly',
      prices: [{ period: 'MONTHLY', amountPaise: 19900, currency: 'INR' }],
    });

    const originalFetch = global.fetch;
    try {
      const revokedJws = signEs256Jws(
        {
          transactionId: 'apple-tx-revoked',
          bundleId: 'com.palsafar',
          productId: 'com.palsafar.premium.monthly',
          environment: 'Production',
          revocationDate: Date.now() - 1000,
          expiresDate: Date.now() + 86400_000,
        },
        chain,
      );
      global.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ signedTransactionInfo: revokedJws }),
      })) as any;

      await expect(
        iapService.verifyAndActivate('u-1', {
          platform: 'ios',
          productId: 'com.palsafar.premium.monthly',
          purchaseToken: 'tok',
          transactionId: 'apple-tx-revoked',
          planId: 'plan-prem',
          period: 'MONTHLY',
        }),
      ).rejects.toMatchObject({ statusCode: 403 });

      const sandboxJws = signEs256Jws(
        {
          transactionId: 'apple-tx-sb',
          bundleId: 'com.palsasafar',
          productId: 'com.palsafar.premium.monthly',
          environment: 'Sandbox',
          expiresDate: Date.now() + 86400_000,
        },
        chain,
      );
      global.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ signedTransactionInfo: sandboxJws }),
      })) as any;

      await expect(
        iapService.verifyAndActivate('u-1', {
          platform: 'ios',
          productId: 'com.palsafar.premium.monthly',
          purchaseToken: 'tok',
          transactionId: 'apple-tx-sb',
          planId: 'plan-prem',
          period: 'MONTHLY',
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      const wrongBundleJws = signEs256Jws(
        {
          transactionId: 'apple-tx-badbid',
          bundleId: 'com.attacker.app',
          productId: 'com.palsafar.premium.monthly',
          environment: 'Production',
          expiresDate: Date.now() + 86400_000,
        },
        chain,
      );
      global.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ signedTransactionInfo: wrongBundleJws }),
      })) as any;

      await expect(
        iapService.verifyAndActivate('u-1', {
          platform: 'ios',
          productId: 'com.palsafar.premium.monthly',
          purchaseToken: 'tok',
          transactionId: 'apple-tx-badbid',
          planId: 'plan-prem',
          period: 'MONTHLY',
        }),
      ).rejects.toMatchObject({ statusCode: 403 });

      prismaMock.paymentTransaction.findFirst.mockResolvedValueOnce({
        id: 'existing-1',
        userId: 'other-user',
        status: 'CAPTURED',
      });
      await expect(
        iapService.verifyAndActivate('attacker-user', {
          platform: 'ios',
          productId: 'com.palsafar.premium.monthly',
          purchaseToken: 'tok',
          transactionId: 'apple-tx-owned',
          planId: 'plan-prem',
          period: 'MONTHLY',
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('activates approved VENDOR IAP with exact store expiry and blocks unapproved vendors', async () => {
    plansMock.getById.mockResolvedValue({
      id: 'plan-v',
      name: 'Vendor Starter',
      audience: 'VENDOR',
      status: 'ACTIVE',
      appleProductIdMonthly: 'com.palsafar.vendor.starter.monthly',
      prices: [{ period: 'MONTHLY', amountPaise: 49900, currency: 'INR' }],
    });

    prismaMock.vendor.findUnique.mockResolvedValueOnce({ status: 'PENDING', suspendedAt: null });
    await expect(
      iapService.verifyAndActivate('u-pending', {
        platform: 'ios',
        productId: 'com.palsafar.vendor.starter.monthly',
        purchaseToken: 'tok',
        transactionId: 'tx-v-pending',
        planId: 'plan-v',
        period: 'MONTHLY',
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    const originalFetch = global.fetch;
    try {
      const futureExpiry = Date.now() + 20 * 86400_000;
      prismaMock.vendor.findUnique.mockResolvedValueOnce({ status: 'APPROVED', suspendedAt: null });
      const validVendorJws = signEs256Jws(
        {
          transactionId: 'apple-v-1',
          originalTransactionId: 'orig-v-1',
          bundleId: 'com.palsasafar',
          productId: 'com.palsafar.vendor.starter.monthly',
          environment: 'Production',
          expiresDate: futureExpiry,
        },
        chain,
      );
      global.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ signedTransactionInfo: validVendorJws }),
      })) as any;

      const res = await iapService.verifyAndActivate('u-vendor', {
        platform: 'ios',
        productId: 'com.palsafar.vendor.starter.monthly',
        purchaseToken: 'tok',
        transactionId: 'apple-v-1',
        planId: 'plan-v',
        period: 'MONTHLY',
      });
      expect(res.alreadyProcessed).toBe(false);
      expect(paymentsMock.activateSubscription).toHaveBeenCalledWith(
        expect.objectContaining({
          audience: 'VENDOR',
          provider: 'APPLE_IAP',
          expiresAtOverride: new Date(futureExpiry),
        }),
      );
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('processes signed Apple REFUND notifications and Google RTDN revocations securely', async () => {
    const innerTxJws = signEs256Jws(
      {
        transactionId: 'tx-refund-1',
        originalTransactionId: 'orig-1',
        bundleId: 'com.palsasafar',
        productId: 'com.palsafar.premium.monthly',
      },
      chain,
    );
    const outerNotification = signEs256Jws(
      {
        notificationType: 'REFUND',
        data: {
          bundleId: 'com.palsasafar',
          signedTransactionInfo: innerTxJws,
        },
      },
      chain,
    );
    prismaMock.userSubscription.findFirst.mockResolvedValueOnce({
      id: 'sub-apple-1',
      userId: 'u-1',
      audience: 'VENDOR',
    });

    const appleRes = await iapService.handleAppleNotification(outerNotification);
    expect(appleRes).toEqual({ processed: true, status: 'CANCELLED' });
    expect(prismaMock.userSubscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'CANCELLED', autoRenew: false }),
      }),
    );
    expect(prismaMock.vendor.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subscriptionStatus: 'EXPIRED', showOnMap: false }),
      }),
    );

    const badTokenErr = iapService.handleGoogleRtdn({ message: { data: '' } }, 'wrong-token');
    await expect(badTokenErr).rejects.toMatchObject({ statusCode: 401 });

    prismaMock.userSubscription.findFirst.mockResolvedValueOnce({
      id: 'sub-g-1',
      userId: 'u-2',
      audience: 'USER_PREMIUM',
    });
    const encodedPubSub = Buffer.from(
      JSON.stringify({
        packageName: 'com.palsasafar',
        subscriptionNotification: {
          notificationType: 12,
          purchaseToken: 'play-tok-1',
          subscriptionId: 'palsafar_premium_monthly',
        },
      }),
    ).toString('base64');
    const gRes = await iapService.handleGoogleRtdn(
      { message: { data: encodedPubSub } },
      'rtdn-secret-token',
    );
    expect(gRes).toEqual({ processed: true, status: 'CANCELLED' });
  });
});
