const { Router } = require('express');
const aiController = require('./ai.controller');
const { authenticate, optionalAuthStrict } = require('../../middleware/auth');
const { authorize } = require('../../middleware/rbac');
const { validate } = require('../../middleware/validate');
const { aiLimiter } = require('../../middleware/rateLimiter');
const { chatRequestSchema, historyQuerySchema } = require('./ai.validation');

const router = Router();

/**
 * POST /api/ai/chat — Guest (service/technician discovery) + CUSTOMER, TECHNICIAN, ADMIN roles.
 */
router.post(
  '/chat',
  optionalAuthStrict,
  aiLimiter,
  validate(chatRequestSchema),
  aiController.chat
);

router.get(
  '/history',
  authenticate,
  authorize('CUSTOMER', 'TECHNICIAN', 'ADMIN'),
  validate(historyQuerySchema, 'query'),
  aiController.getHistory
);

router.delete(
  '/history',
  authenticate,
  authorize('CUSTOMER', 'TECHNICIAN', 'ADMIN'),
  validate(historyQuerySchema, 'query'),
  aiController.clearHistory
);

module.exports = router;
