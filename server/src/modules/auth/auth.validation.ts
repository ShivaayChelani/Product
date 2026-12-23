import { z } from 'zod';
import { Role } from '@prisma/client';

const emailField = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() : value),
  z.string().min(1, 'Email is required').email('Invalid email address').transform((value) => value.toLowerCase()),
);

export const registerSchema = z.object({
  email: emailField,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must not exceed 128 characters').regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/, 'Password must contain uppercase, lowercase, number, and special character'),
  name: z.string().min(1, 'Name is required').max(100),
  termsAccepted: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Terms & Conditions to create an account.' }),
  }),
  privacyAccepted: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Privacy Policy to create an account.' }),
  }),
  termsVersion: z.number({ required_error: 'Terms version is required.' }).int().positive('Terms version must be a positive integer.'),
  privacyVersion: z.number({ required_error: 'Privacy version is required.' }).int().positive('Privacy version must be a positive integer.'),
  platform: z.enum(['ios', 'android', 'web']).optional(),
}).strict();

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Password is required').max(128, 'Password must not exceed 128 characters'),
}).strict();

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
}).strict();

export const logoutSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
}).strict();

// Google login — supports two-phase flow:
//   Phase 1: { idToken } only → returns requiresLegalAcceptance:true for brand-new accounts.
//   Phase 2: { idToken, termsAccepted:true, privacyAccepted:true, termsVersion, privacyVersion }
//            → finalizes account creation with legal acceptance recorded.
export const googleLoginSchema = z.object({
  idToken: z.string().min(1, 'Google ID Token is required').max(8192, 'Google ID Token is too long'),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  termsVersion: z.number().int().positive().optional(),
  privacyVersion: z.number().int().positive().optional(),
  platform: z.enum(['ios', 'android', 'web']).optional(),
}).strict();

export const appleLoginSchema = z.object({
  identityToken: z.string().min(1, 'Apple identity token is required').max(8192, 'Apple identity token is too long'),
  nonce: z.string().min(8, 'Nonce is required').max(256, 'Nonce is too long'),
  firstName: z.string().trim().min(1).max(60).optional(),
  lastName: z.string().trim().min(1).max(60).optional(),
  // Optional mailbox for a new Apple user whose token omitted email. Never an identity key.
  email: z.string().trim().min(3).max(254).email('Invalid email address').optional(),
  emailVerificationCode: z.string().trim().regex(/^[A-Za-z0-9]{8}$/, 'Verification code must be 8 characters').optional(),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  termsVersion: z.number().int().positive().optional(),
  privacyVersion: z.number().int().positive().optional(),
  platform: z.enum(['ios', 'android', 'web']).optional(),
}).strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;
export type AppleLoginInput = z.infer<typeof appleLoginSchema>;


export const forgotPasswordSchema = z.object({
  email: emailField,
}).strict();

export const resetPasswordSchema = z.object({
  email: emailField,
  token: z.string().min(1, 'Token/Code is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must not exceed 128 characters').regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/, 'Password must contain uppercase, lowercase, number, and special character'),
}).strict();

export const verifyResetOtpSchema = z.object({
  email: emailField,
  token: z.string().min(8, 'Verification code must be 8 characters').max(8),
}).strict();

export const requestLoginOtpSchema = z.object({
  email: emailField,
}).strict();

export const loginWithOtpSchema = verifyResetOtpSchema;

export const verifyRegisterEmailSchema = z.object({
  email: emailField,
  token: z.string().min(8, 'Verification code must be 8 characters').max(8),
}).strict();

export const resendRegisterOtpSchema = z.object({
  email: emailField,
}).strict();

export const updateProfileSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100).optional(),
  bio: z.string().max(500).nullable().optional(),
  interests: z.array(z.string()).optional(),
  avatarStyle: z.number().int().min(0).max(10).optional(),
  avatar: z.string().nullable().optional(),
}).strict();

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type VerifyResetOtpInput = z.infer<typeof verifyResetOtpSchema>;
export type RequestLoginOtpInput = z.infer<typeof requestLoginOtpSchema>;
export type LoginWithOtpInput = z.infer<typeof loginWithOtpSchema>;
export type VerifyRegisterEmailInput = z.infer<typeof verifyRegisterEmailSchema>;
export type ResendRegisterOtpInput = z.infer<typeof resendRegisterOtpSchema>;
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must not exceed 128 characters').regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/, 'Password must contain uppercase, lowercase, number, and special character'),
}).strict();

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Password is required').max(128).optional(),
  confirmDeletion: z.literal(true, {
    errorMap: () => ({ message: 'confirmDeletion must be true' }),
  }),
  reason: z.string().max(500).optional(),
  otp: z.string().min(4).max(12).optional(),
}).strict().superRefine((data, ctx) => {
  if (!data.password?.trim() && !data.otp?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['password'],
      message: 'Password or email verification code is required.',
    });
  }
});

export const activeModeSchema = z.object({
  activeMode: z.nativeEnum(Role),
}).strict();

export const activeRoleAliasSchema = z.object({
  activeRole: z.nativeEnum(Role),
}).strict().transform(({ activeRole }) => ({ activeMode: activeRole }));

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type ActiveModeInput = z.infer<typeof activeModeSchema>;
