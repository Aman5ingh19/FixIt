import api from './api';

const aiApi = {
  /**
   * Send a chat message or confirmation action to FixIt AI.
   */
  async sendMessage(payload) {
    const response = await api.post('/ai/chat', payload);
    return response.data;
  },

  /**
   * Load persisted AI conversation history for the authenticated customer.
   */
  async getHistory(conversationId) {
    const response = await api.get('/ai/history', {
      params: conversationId ? { conversationId } : undefined,
    });
    return response.data;
  },

  /**
   * Clear persisted AI conversation history for the authenticated customer.
   */
  async clearHistory(conversationId) {
    const response = await api.delete('/ai/history', {
      params: conversationId ? { conversationId } : undefined,
    });
    return response.data;
  },
};

export default aiApi;
