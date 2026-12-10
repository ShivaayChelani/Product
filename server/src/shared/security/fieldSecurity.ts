import type { NextFunction, Request, Response } from 'express';
import {
  ZodArray,
  ZodCatch,
  ZodDefault,
  ZodDiscriminatedUnion,
  ZodEffects,
  ZodIntersection,
  ZodNullable,
  ZodObject,
  ZodOptional,
  ZodReadonly,
  ZodRecord,
  type ZodRawShape,
  type ZodTypeAny,
  ZodUnion,
} from 'zod';
import { ApiError } from '../utils/ApiError';

export type FieldSecurityLevel =
  | 'public_writable'
  | 'owner_only'
  | 'admin_only'
  | 'internal_server_only'
  | 'read_only';

export type ModelFieldSecurityMap = Record<string, FieldSecurityLevel>;

/**
 * Field-level security policy across all sensitive PalSafar Prisma models.
 * Used as the canonical allow-list & authorization reference for DTO validation
 * and explicit service-layer projections.
 */
export const PRISMA_FIELD_SECURITY_POLICY: Record<string, ModelFieldSecurityMap> = {
  User: {
    name: 'public_writable',
    bio: 'owner_only',
    interests: 'owner_only',
    avatarStyle: 'owner_only',
    avatar: 'owner_only',
    activeMode: 'owner_only',
    email: 'public_writable', // modifiable only through verified auth registration/OAuth flows
    password: 'internal_server_only', // stores bcrypt hash in schema
    role: 'admin_only',
    isActive: 'admin_only',
    emailVerified: 'internal_server_only',
    emailVerifyOtpHash: 'internal_server_only',
    emailVerifyOtpExpires: 'internal_server_only',
    resetOtpHash: 'internal_server_only',
    resetOtpExpires: 'internal_server_only',
    deleteOtpHash: 'internal_server_only',
    deleteOtpExpires: 'internal_server_only',
    deletedAt: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  UserRole: {
    userId: 'admin_only',
    role: 'admin_only',
    isActive: 'admin_only',
    grantedBy: 'internal_server_only',
    grantedAt: 'read_only',
    revokedBy: 'internal_server_only',
    revokedAt: 'internal_server_only',
    createdAt: 'read_only',
  },
  Vendor: {
    userId: 'internal_server_only',
    businessName: 'owner_only',
    businessType: 'owner_only',
    phone: 'owner_only',
    address: 'owner_only',
    city: 'owner_only',
    state: 'owner_only',
    description: 'owner_only',
    operatingHours: 'owner_only',
    linkedSpotIds: 'owner_only',
    latitude: 'owner_only',
    longitude: 'owner_only',
    website: 'owner_only',
    imageUrl: 'owner_only',
    images: 'owner_only',
    showOnMap: 'owner_only',
    showContact: 'owner_only',
    showWebsite: 'owner_only',
    showImages: 'owner_only',
    showOffers: 'owner_only',
    showReels: 'owner_only',
    showNavigation: 'owner_only',
    ownerIdType: 'owner_only',
    ownerIdNumber: 'owner_only',
    businessProofType: 'owner_only',
    businessProofNumber: 'owner_only',
    ownerProofUri: 'owner_only',
    businessProofUri: 'owner_only',
    status: 'admin_only',
    rejectionReason: 'admin_only',
    reviewedById: 'internal_server_only',
    reviewedAt: 'internal_server_only',
    rating: 'read_only',
    reviewCount: 'read_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  VendorOffer: {
    vendorId: 'internal_server_only',
    title: 'owner_only',
    description: 'owner_only',
    discountPct: 'owner_only',
    pointsCost: 'owner_only',
    category: 'owner_only',
    terms: 'owner_only',
    validFrom: 'owner_only',
    validUntil: 'owner_only',
    maxRedemptions: 'owner_only',
    isActive: 'owner_only',
    redemptionsCount: 'internal_server_only',
    status: 'admin_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  CreatorProfile: {
    userId: 'internal_server_only',
    username: 'owner_only',
    fullName: 'owner_only',
    bio: 'owner_only',
    avatar: 'owner_only',
    coverImage: 'owner_only',
    instagramUrl: 'owner_only',
    youtubeUrl: 'owner_only',
    facebookUrl: 'owner_only',
    portfolioLinks: 'owner_only',
    languages: 'owner_only',
    travelCategories: 'owner_only',
    applicationReason: 'owner_only',
    governmentIdUrl: 'owner_only',
    sampleReelUrl: 'owner_only',
    status: 'admin_only',
    verified: 'admin_only',
    verifiedAt: 'internal_server_only',
    verifiedById: 'internal_server_only',
    rejectionReason: 'admin_only',
    reviewedById: 'internal_server_only',
    reviewedAt: 'internal_server_only',
    membershipPlanId: 'internal_server_only',
    membershipExpiresAt: 'internal_server_only',
    uploadLimit: 'admin_only',
    followerCount: 'internal_server_only',
    totalViews: 'internal_server_only',
    totalReels: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  Reel: {
    creatorId: 'internal_server_only',
    title: 'owner_only',
    description: 'owner_only',
    videoUrl: 'owner_only',
    thumbnail: 'owner_only',
    durationSec: 'owner_only',
    placeId: 'owner_only',
    taggedVendorId: 'owner_only',
    locationName: 'owner_only',
    tags: 'owner_only',
    isFeatured: 'admin_only',
    status: 'admin_only',
    rejectionReason: 'admin_only',
    moderationFlags: 'internal_server_only',
    viewsCount: 'internal_server_only',
    likesCount: 'internal_server_only',
    commentsCount: 'internal_server_only',
    sharesCount: 'internal_server_only',
    savesCount: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  Wallet: {
    userId: 'internal_server_only',
    palPoints: 'internal_server_only',
    lifetimeEarned: 'internal_server_only',
    lifetimeSpent: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  WalletTransaction: {
    walletId: 'internal_server_only',
    type: 'internal_server_only',
    amount: 'internal_server_only',
    balanceAfter: 'internal_server_only',
    reason: 'internal_server_only',
    source: 'internal_server_only',
    referenceId: 'internal_server_only',
    adminUserId: 'internal_server_only',
    createdAt: 'read_only',
  },
  PointRule: {
    key: 'admin_only',
    label: 'admin_only',
    description: 'admin_only',
    points: 'admin_only',
    category: 'admin_only',
    isActive: 'admin_only',
    cooldownSec: 'admin_only',
    maxDaily: 'admin_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  PaymentTransaction: {
    userId: 'internal_server_only',
    planId: 'internal_server_only',
    amountPaidPaise: 'internal_server_only',
    currency: 'internal_server_only',
    paymentStatus: 'internal_server_only',
    providerOrderId: 'internal_server_only',
    providerPaymentId: 'internal_server_only',
    providerSignature: 'internal_server_only',
    rawPayload: 'internal_server_only',
    invoiceNumber: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  UserSubscription: {
    userId: 'internal_server_only',
    planId: 'internal_server_only',
    status: 'internal_server_only',
    startsAt: 'internal_server_only',
    endsAt: 'internal_server_only',
    autoRenew: 'owner_only',
    grantedByAdminId: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  SubscriptionPlan: {
    slug: 'admin_only',
    name: 'admin_only',
    targetRole: 'admin_only',
    description: 'admin_only',
    features: 'admin_only',
    limits: 'admin_only',
    isActive: 'admin_only',
    sortOrder: 'admin_only',
    prices: 'admin_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  PalPointsPartnerConfig: {
    id: 'internal_server_only',
    enabled: 'admin_only',
    defaultPointsRequired: 'admin_only',
    defaultMaxDiscountPct: 'admin_only',
    diamondPlanSlug: 'admin_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  VendorPalPointsPartner: {
    vendorId: 'internal_server_only',
    adminEnabled: 'admin_only',
    vendorEnabled: 'owner_only',
    points_required: 'owner_only',
    maxDiscountPct: 'owner_only',
    terms: 'owner_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
  VendorPalPointsPartnerOffer: {
    partnerId: 'internal_server_only',
    title: 'owner_only',
    description: 'owner_only',
    pointsRequired: 'owner_only',
    discountPct: 'owner_only',
    maxDiscountAmountPaise: 'owner_only',
    terms: 'owner_only',
    isActive: 'owner_only',
    redemptionsCount: 'internal_server_only',
    createdAt: 'read_only',
    updatedAt: 'read_only',
  },
};

export const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Normalized (lowercase) property names that represent authorization, entitlement,
 * balance, verification, cryptographic/secret state, or audit metadata.
 * When any of these keys appear in an endpoint payload outside the fields explicitly
 * declared by that endpoint's Zod schema, the request MUST be rejected (403).
 */
export const PRIVILEGED_FIELD_KEYS = new Set([
  'isadmin',
  'admin',
  'role',
  'roles',
  'permission',
  'permissions',
  'accesslevel',
  'accounttype',
  'isverified',
  'emailverified',
  'phoneverified',
  'isapproved',
  'approvalstatus',
  'vendorstatus',
  'kycstatus',
  'verificationstatus',
  'accountstatus',
  'subscriptionplan',
  'subscriptionstatus',
  'plan',
  'planid',
  'membershipplanid',
  'membershipexpiresat',
  'uploadlimit',
  'balance',
  'walletbalance',
  'palpoints',
  'credits',
  'rewardpoints',
  'lifetimeearned',
  'lifetimespent',
  'commission',
  'payoutstatus',
  'paymentstatus',
  'amountpaidpaise',
  'passwordhash',
  'resettoken',
  'resetotphash',
  'resetotpexpires',
  'emailverifyotphash',
  'emailverifyotpexpires',
  'deleteotphash',
  'deleteotpexpires',
  'verificationtoken',
  'internalflags',
  'reviewedbyid',
  'reviewedat',
  'rejectionreason',
  'verified',
  'verifiedat',
  'verifiedbyid',
  'adminenabled',
  'grantedby',
  'grantedbyadminid',
  'isactive',
  'isbanned',
  'bannedat',
  'deletedat',
  'status',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively detects own `__proto__`, `constructor`, or `prototype` property names
 * (including enumerable `__proto__` produced by JSON.parse).
 */
export function findPrototypePollutionPath(
  value: unknown,
  prefix = '',
  visited = new WeakSet<object>(),
): string | null {
  if (typeof value !== 'object' || value === null) return null;
  if (visited.has(value)) return null;
  visited.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findPrototypePollutionPath(value[i], `${prefix}[${i}]`, visited);
      if (hit) return hit;
    }
    return null;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      return nextPath;
    }
    const child = (value as Record<string, unknown>)[key];
    const hit = findPrototypePollutionPath(child, nextPath, visited);
    if (hit) return hit;
  }

  return null;
}

/**
 * Unwraps optional/nullable/default/effects wrappers around a Zod schema.
 */
function unwrapZodSchema(schema?: ZodTypeAny): ZodTypeAny | undefined {
  let current: ZodTypeAny | undefined = schema;
  const seen = new Set<ZodTypeAny>();
  while (current && !seen.has(current)) {
    seen.add(current);
    if (
      current instanceof ZodOptional ||
      current instanceof ZodNullable ||
      current instanceof ZodDefault ||
      current instanceof ZodCatch ||
      current instanceof ZodReadonly
    ) {
      current = current._def.innerType;
      continue;
    }
    if (current instanceof ZodEffects) {
      current = current._def.schema;
      continue;
    }
    break;
  }
  return current;
}

/**
 * Resolves the permitted property shape map for a Zod schema when available.
 */
function extractObjectShape(schema?: ZodTypeAny): ZodRawShape | null {
  const unwrapped = unwrapZodSchema(schema);
  if (!unwrapped) return null;

  if (unwrapped instanceof ZodObject) {
    return unwrapped.shape;
  }

  if (unwrapped instanceof ZodUnion || unwrapped instanceof ZodDiscriminatedUnion) {
    const merged: ZodRawShape = {};
    let hasObjectOption = false;
    const options = unwrapped.options as ZodTypeAny[];
    for (const opt of options) {
      const shape = extractObjectShape(opt);
      if (shape) {
        hasObjectOption = true;
        Object.assign(merged, shape);
      }
    }
    return hasObjectOption ? merged : null;
  }

  if (unwrapped instanceof ZodIntersection) {
    const left = extractObjectShape(unwrapped._def.left);
    const right = extractObjectShape(unwrapped._def.right);
    if (left || right) {
      return { ...(left ?? {}), ...(right ?? {}) };
    }
  }

  return null;
}

/**
 * Recursively checks request input against an endpoint's Zod schema to identify
 * unexpected privileged fields (either top-level or nested).
 * Fields explicitly declared in the Zod schema are permitted by that endpoint's
 * own validation & authorization middleware; undeclared privileged keys are flagged.
 */
export function findUnexpectedPrivilegedFields(
  value: unknown,
  schema?: ZodTypeAny,
  prefix = '',
  visited = new WeakSet<object>(),
): string[] {
  if (typeof value !== 'object' || value === null) return [];
  if (visited.has(value)) return [];
  visited.add(value);

  const unwrapped = unwrapZodSchema(schema);

  if (Array.isArray(value)) {
    const elementSchema = unwrapped instanceof ZodArray ? unwrapped.element : undefined;
    const nestedViolations: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      nestedViolations.push(
        ...findUnexpectedPrivilegedFields(value[i], elementSchema, `${prefix}[${i}]`, visited),
      );
    }
    return nestedViolations;
  }

  if (!isPlainObject(value) && typeof value !== 'object') return [];

  const shape = extractObjectShape(unwrapped);
  const violations: string[] = [];

  for (const key of Object.keys(value as Record<string, unknown>)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    const normalized = key.toLowerCase();
    const childValue = (value as Record<string, unknown>)[key];

    if (shape) {
      if (Object.prototype.hasOwnProperty.call(shape, key)) {
        violations.push(
          ...findUnexpectedPrivilegedFields(childValue, shape[key], nextPath, visited),
        );
      } else if (PRIVILEGED_FIELD_KEYS.has(normalized)) {
        violations.push(nextPath);
      } else if (typeof childValue === 'object' && childValue !== null) {
        // Scan extra nested objects even if their parent key is stripped by Zod,
        // so nested privilege-escalation attempts are caught cleanly with 403.
        violations.push(
          ...findUnexpectedPrivilegedFields(childValue, undefined, nextPath, visited),
        );
      }
    } else if (unwrapped instanceof ZodRecord) {
      if (PRIVILEGED_FIELD_KEYS.has(normalized)) {
        violations.push(nextPath);
      } else {
        violations.push(
          ...findUnexpectedPrivilegedFields(
            childValue,
            unwrapped._def.valueType,
            nextPath,
            visited,
          ),
        );
      }
    } else {
      // No schema object shape constraints available (unknown/record nested payload):
      // still reject privileged mass-assignment field names anywhere in nested payloads.
      if (PRIVILEGED_FIELD_KEYS.has(normalized)) {
        violations.push(nextPath);
      } else if (typeof childValue === 'object' && childValue !== null) {
        violations.push(
          ...findUnexpectedPrivilegedFields(childValue, undefined, nextPath, visited),
        );
      }
    }
  }

  return violations;
}

/**
 * Global middleware executed after JSON body parsing to reject prototype pollution
 * keys on all endpoints (even before route-level validation runs).
 */
export function rejectPrototypePollution(req: Request, _res: Response, next: NextFunction) {
  const sources: Array<['body' | 'query' | 'params', unknown]> = [
    ['body', req.body],
    ['query', req.query],
    ['params', req.params],
  ];

  for (const [source, payload] of sources) {
    const hit = findPrototypePollutionPath(payload);
    if (hit) {
      next(new ApiError(400, `Forbidden property "${hit}" in request ${source}.`));
      return;
    }
  }

  next();
}

/**
 * Explicit allow-list field extractor for service-layer DB writes.
 * Replaces unsafe `{ ...input }` object spreads so only declared fields
 * with defined values can ever be passed to Prisma create/update calls.
 */
export function pickAllowedFields<
  T extends object,
  K extends readonly (keyof T)[],
>(input: T, allowedKeys: K): Partial<Pick<T, K[number]>> {
  const out: Partial<Pick<T, K[number]>> = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) {
      out[key] = input[key];
    }
  }
  return out;
}
