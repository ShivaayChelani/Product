import { Router } from 'express';
import multer from 'multer';
import { riddlesController } from './riddles.controller';
import { authenticate, requireAdmin } from '../../middleware/auth';
import { requireContentOps } from '../../middleware/adminCapabilities';
import { validate } from '../../middleware/validate';
import { submitAnswerSchema, locationQuerySchema, importIdParamsSchema } from './riddles.validation';
import path from 'path';
import { huntAnswerLimiter, spreadsheetImportLimiter } from '../../config/rateLimit';
import { ApiError } from '../../shared/utils/ApiError';

const ALLOWED_SPREADSHEET_EXTS = new Set(['.xlsx', '.xls', '.csv']);
const ALLOWED_SPREADSHEET_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
  'application/octet-stream',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_SPREADSHEET_EXTS.has(ext) || !ALLOWED_SPREADSHEET_MIMES.has(file.mimetype)) {
      return cb(new ApiError(400, 'Invalid spreadsheet file type. Only .xlsx, .xls, and .csv are allowed.'));
    }
    cb(null, true);
  },
});

// ──────────────── User Router (mounted at /riddles) ────────────────
const router = Router();

// Get the current hunt available in the user's GPS city
router.get('/active/current-location', authenticate, validate(locationQuerySchema, 'query'), riddlesController.getCurrentCityHunt);

// Get my progress
router.get('/my-progress', authenticate, riddlesController.getMyHuntProgress);

// Get hunt details
router.get('/hunt/:id', authenticate, validate(locationQuerySchema, 'query'), riddlesController.getHuntDetails);

// Get eligible riddle for today (daily lock / progression logic)
router.get('/hunt/:id/eligible-riddle', authenticate, validate(locationQuerySchema, 'query'), riddlesController.getEligibleRiddle);

// Get riddle details
router.get('/hunt/:huntId/riddle/:riddleId', authenticate, validate(locationQuerySchema, 'query'), riddlesController.getRiddle);

// Submit an answer
router.post(
  '/hunt/:huntId/riddle/:riddleId/answer',
  authenticate,
  huntAnswerLimiter,
  validate(locationQuerySchema, 'query'),
  validate(submitAnswerSchema),
  riddlesController.submitAnswer
);

export default router;

// ──────────────── Admin Router (mounted at /admin/riddles) ────────────────
export const adminRouter = Router();
adminRouter.use(authenticate, requireAdmin);

// Excel Bulk Import
adminRouter.post('/bulk-import/validate', requireContentOps, spreadsheetImportLimiter, upload.single('file'), riddlesController.bulkImportValidate);
adminRouter.post('/bulk-import/confirm', requireContentOps, spreadsheetImportLimiter, riddlesController.bulkImportConfirm);

// Dashboard
adminRouter.get('/overview', riddlesController.getOverview);
adminRouter.get('/cities', riddlesController.getCities);
adminRouter.get('/import-history', riddlesController.listImportHistory);
// Import-scoped deletion (delete/archive ONLY the content created by this import)
adminRouter.delete(
  '/imports/:importId',
  requireContentOps,
  validate(importIdParamsSchema, 'params'),
  riddlesController.deleteImport
);

// Hunts & Riddles listing
adminRouter.get('/hunts', riddlesController.listAllHunts);
adminRouter.get('/riddles', riddlesController.listAllRiddles);

// Delete hunt
adminRouter.delete('/hunts/:id', requireContentOps, riddlesController.deleteHunt);