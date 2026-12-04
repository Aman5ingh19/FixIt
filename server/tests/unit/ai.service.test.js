jest.mock('../../src/config/database', () => ({
  aiConversation: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  },
  aiMessage: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  activityLog: {
    create: jest.fn().mockResolvedValue({ id: 'log-1' }),
  },
}));

jest.mock('../../src/config/redis', () => ({
  getRedisClient: jest.fn(() => null),
}));

jest.mock('../../src/modules/ai/ai.agent', () => ({
  runAgentTurn: jest.fn(),
}));

jest.mock('../../src/services/request.service', () => ({
  createRequest: jest.fn(),
  getRequestById: jest.fn(),
  cancelRequest: jest.fn(),
}));

const { Prisma } = require('@prisma/client');
const prisma = require('../../src/config/database');
const aiService = require('../../src/modules/ai/ai.service');
const { runAgentTurn } = require('../../src/modules/ai/ai.agent');
const { createAiLimiter, resetInMemoryRateLimits } = require('../../src/middleware/rateLimiter');

const CUST_1 = { id: '44444444-4444-4444-8444-444444444444', role: 'CUSTOMER', firstName: 'Rahul' };
const CUST_2 = { id: '55555555-5555-4555-8555-555555555555', role: 'CUSTOMER', firstName: 'Priya' };

describe('FixIt AI Service — Persistence, Confirmation Flow, Isolation & Rate Limiter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetInMemoryRateLimits();
  });

  test('Persists conversation, USER/ASSISTANT messages, bookingDraft and pendingAction using Prisma.DbNull safely', async () => {
    const convId = '77777777-7777-4777-8777-777777777777';
    prisma.aiConversation.findFirst.mockResolvedValueOnce(null);
    prisma.aiConversation.create.mockResolvedValueOnce({
      id: convId,
      userId: CUST_1.id,
      title: 'FixIt AI Conversation',
      bookingDraft: null,
      pendingAction: null,
      isActive: true,
    });
    prisma.aiMessage.findMany.mockResolvedValueOnce([]);
    prisma.aiMessage.create
      .mockResolvedValueOnce({ id: 'm-user' })
      .mockResolvedValueOnce({ id: 'm-assistant' });
    prisma.aiConversation.update.mockResolvedValueOnce({ id: convId });

    runAgentTurn.mockResolvedValueOnce({
      text: 'I found AC Repair (₹400). What is your address?',
      toolsExecuted: [{ name: 'search_services', status: 'SUCCESS' }],
      bookingDraft: { serviceName: 'AC Repair', basePrice: 400 },
      pendingAction: null,
      confirmationCard: null,
      executedAction: null,
      requiresAuth: false,
      usedFallback: false,
      suggestedPrompts: ['Share my address'],
    });

    const res = await aiService.handleChat({
      user: CUST_1,
      body: { message: 'My AC is not cooling' },
    });

    expect(res.conversationId).toBe(convId);
    expect(res.bookingDraft).toMatchObject({ serviceName: 'AC Repair' });
    expect(prisma.aiMessage.create).toHaveBeenCalledTimes(2);
    expect(prisma.aiConversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: convId },
        data: expect.objectContaining({
          title: 'My AC is not cooling',
          bookingDraft: { serviceName: 'AC Repair', basePrice: 400 },
          pendingAction: Prisma.DbNull,
        }),
      })
    );
  });

  test('Confirmation cancel clears pendingAction via Prisma.DbNull and preserves bookingDraft', async () => {
    const convId = '77777777-7777-4777-8777-777777777777';
    const actionId = 'act-cancel-1';
    const draft = { serviceName: 'AC Repair', basePrice: 400 };

    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: convId,
      userId: CUST_1.id,
      bookingDraft: draft,
      pendingAction: {
        actionId,
        type: 'CREATE_SERVICE_REQUEST',
        title: 'Confirm Service Booking',
        payload: {},
        summary: {},
      },
    });
    prisma.aiMessage.create
      .mockResolvedValueOnce({ id: 'm-u' })
      .mockResolvedValueOnce({ id: 'm-a' });
    prisma.aiConversation.update.mockResolvedValueOnce({ id: convId });

    const res = await aiService.handleChat({
      user: CUST_1,
      body: {
        conversationId: convId,
        confirmationAction: { actionId, decision: 'cancel' },
      },
    });

    expect(res.confirmationCard).toBeNull();
    expect(res.bookingDraft).toEqual(draft);
    expect(prisma.aiConversation.update).toHaveBeenCalledWith({
      where: { id: convId },
      data: { pendingAction: Prisma.DbNull },
    });
  });

  test('Rejects expired or invalid confirmation actionId with INVALID_CONFIRMATION_ACTION', async () => {
    const convId = '77777777-7777-4777-8777-777777777777';
    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: convId,
      userId: CUST_1.id,
      pendingAction: null,
    });

    await expect(
      aiService.handleChat({
        user: CUST_1,
        body: {
          conversationId: convId,
          confirmationAction: { actionId: 'wrong-id', decision: 'confirm' },
        },
      })
    ).rejects.toMatchObject({ errorCode: 'INVALID_CONFIRMATION_ACTION', statusCode: 400 });
  });

  test('Enforces strict customer ownership on getHistory and clearHistory', async () => {
    const convId = '77777777-7777-4777-8777-777777777777';
    prisma.aiConversation.findUnique.mockResolvedValue({
      id: convId,
      userId: CUST_1.id,
    });

    await expect(
      aiService.getHistory({ userId: CUST_2.id, conversationId: convId })
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      aiService.clearHistory({ userId: CUST_2.id, conversationId: convId })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  test('aiLimiter enforces rate limits and sets RateLimit headers', async () => {
    const limiter = createAiLimiter({ maxGuest: 2, maxCustomer: 3, windowMs: 60000 });
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
      };
    };

    const req = { user: null, ip: '10.0.0.1' };
    const next = jest.fn();

    await limiter(req, makeRes(), next);
    await limiter(req, makeRes(), next);
    expect(next).toHaveBeenCalledTimes(2);

    const blockedRes = makeRes();
    await limiter(req, blockedRes, next);
    expect(blockedRes.statusCode).toBe(429);
    expect(blockedRes.body.errorCode).toBe('RATE_LIMIT_EXCEEDED');
    expect(blockedRes.headers['RateLimit-Limit']).toBe('2');
    expect(blockedRes.headers['RateLimit-Remaining']).toBe('0');
  });
});
