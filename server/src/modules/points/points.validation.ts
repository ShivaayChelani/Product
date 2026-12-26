import { z } from 'zod';
import { cuidSchema } from '../../shared/utils/cuidSchema';
import { MAX_ADMIN_WALLET_ADJUSTMENT } from '../wallet/wallet.validation';

export const earnPointsSchema = z.object({
  userId: cuidSchema.describe('Target userId is a cuid'),
  amount: z
    .number()
    .int()
    .positive()
    .max(MAX_ADMIN_WALLET_ADJUSTMENT, `amount cannot exceed ${MAX_ADMIN_WALLET_ADJUSTMENT} points`),
  reason: z.string().min(1).max(500),
  referenceId: z.string().optional(),
  referenceType: z.string().optional(),
});

export type EarnPointsInput = z.infer<typeof earnPointsSchema>;
