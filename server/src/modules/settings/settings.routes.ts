import { Router } from 'express';
import { z } from 'zod';
import { settingsController } from './settings.controller';
import { authenticate, requireAdmin } from '../../middleware/auth';
import { requirePlatformOps } from '../../middleware/adminCapabilities';
import { validate } from '../../middleware/validate';

const updateSettingSchema = z.object({
  value: z.any(),
}).strict();

const bulkUpdateSettingsSchema = z.object({
  updates: z.array(z.object({
    key: z.string().min(1).max(120),
    value: z.any(),
  }).strict()).min(1).max(100),
}).strict();

const router = Router();

router.use(authenticate, requireAdmin);

router.get('/', settingsController.list);
router.get('/categories', settingsController.getCategories);
router.get('/category/:category', settingsController.getByCategory);
router.patch('/:key', requirePlatformOps, validate(updateSettingSchema), settingsController.update);
router.post('/bulk-update', requirePlatformOps, validate(bulkUpdateSettingsSchema), settingsController.bulkUpdate);
router.post('/reset-defaults', requirePlatformOps, settingsController.resetDefaults);
router.post('/seed', requirePlatformOps, settingsController.seedDefaults);

export default router;
