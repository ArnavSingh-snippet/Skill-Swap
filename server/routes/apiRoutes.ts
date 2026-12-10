import { Router } from 'express';
import { requireAdmin, requireAuth, requireVerifiedEmail } from '../middleware/auth.ts';
import { aiRateLimiter, apiRateLimiter, mapSearchRateLimiter } from '../middleware/rateLimiter.ts';
import {
  discoverMatchesHandler,
  normalizeSkillsHandler,
  verifySingleMatchHandler,
} from '../controllers/matchingController.ts';
import {
  cancelExchangeHandler,
  confirmCompletionHandler,
  createExchangeHandler,
  respondExchangeHandler,
} from '../controllers/exchangeController.ts';
import {
  createSessionHandler,
  getJitsiAccessHandler,
  rescheduleSessionHandler,
  respondSessionHandler,
  searchPublicPlacesHandler,
  updateOfflineLocationHandler,
  updateSessionLifecycleHandler,
} from '../controllers/sessionController.ts';
import { createReportHandler, createReviewHandler } from '../controllers/reviewController.ts';
import {
  getAdminOverviewHandler,
  moderateUserHandler,
  resolveReportHandler,
} from '../controllers/adminController.ts';

const router = Router();

router.use(apiRateLimiter);

router.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'SkillSwap API', timestamp: new Date().toISOString() });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({
    uid: req.user!.uid,
    email: req.user!.email,
    emailVerified: req.user!.emailVerified,
    name: req.user!.name,
    isAdmin: req.user!.isAdmin,
  });
});

// AI & Hybrid Skill Matching
router.post('/ai/normalize-skills', requireAuth, aiRateLimiter, normalizeSkillsHandler);
router.get('/matching/discover', requireAuth, aiRateLimiter, discoverMatchesHandler);
router.post('/matching/verify', requireAuth, aiRateLimiter, verifySingleMatchHandler);

// Exchanges
router.post('/exchanges', requireAuth, requireVerifiedEmail, createExchangeHandler);
router.post('/exchanges/:id/respond', requireAuth, requireVerifiedEmail, respondExchangeHandler);
router.post('/exchanges/:id/cancel', requireAuth, requireVerifiedEmail, cancelExchangeHandler);
router.post('/exchanges/:id/confirm-completion', requireAuth, requireVerifiedEmail, confirmCompletionHandler);

// Learning Sessions, Jitsi & OpenStreetMap
router.post('/sessions', requireAuth, requireVerifiedEmail, createSessionHandler);
router.post('/sessions/:id/respond', requireAuth, requireVerifiedEmail, respondSessionHandler);
router.post('/sessions/:id/reschedule', requireAuth, requireVerifiedEmail, rescheduleSessionHandler);
router.post('/sessions/:id/lifecycle', requireAuth, requireVerifiedEmail, updateSessionLifecycleHandler);
router.post('/sessions/:id/jitsi-access', requireAuth, requireVerifiedEmail, getJitsiAccessHandler);
router.post('/sessions/:id/location', requireAuth, requireVerifiedEmail, updateOfflineLocationHandler);
router.get('/maps/search', requireAuth, mapSearchRateLimiter, searchPublicPlacesHandler);

// Reviews & Safety Reports
router.post('/reviews', requireAuth, requireVerifiedEmail, createReviewHandler);
router.post('/reports', requireAuth, requireVerifiedEmail, createReportHandler);

// Admin Operations (Server-side RBAC enforced)
router.get('/admin/overview', requireAuth, requireAdmin, getAdminOverviewHandler);
router.post('/admin/users/:uid/status', requireAuth, requireAdmin, moderateUserHandler);
router.post('/admin/reports/:id', requireAuth, requireAdmin, resolveReportHandler);

export default router;
