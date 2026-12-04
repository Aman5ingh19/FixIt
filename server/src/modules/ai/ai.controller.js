const aiService = require('./ai.service');
const { successResponse } = require('../../utils/response');

const aiController = {
  /**
   * POST /api/ai/chat
   */
  async chat(req, res, next) {
    try {
      const result = await aiService.handleChat({
        user: req.user || null,
        body: req.body,
      });
      successResponse(res, result, 'AI response generated');
    } catch (error) {
      next(error);
    }
  },

  /**
   * GET /api/ai/history
   */
  async getHistory(req, res, next) {
    try {
      const history = await aiService.getHistory({
        userId: req.user.id,
        conversationId: req.query.conversationId,
      });
      successResponse(res, history, 'AI conversation history retrieved');
    } catch (error) {
      next(error);
    }
  },

  /**
   * DELETE /api/ai/history
   */
  async clearHistory(req, res, next) {
    try {
      const result = await aiService.clearHistory({
        userId: req.user.id,
        conversationId: req.query.conversationId,
      });
      successResponse(res, result, 'AI conversation history cleared');
    } catch (error) {
      next(error);
    }
  },
};

module.exports = aiController;
