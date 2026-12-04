const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/config/database', () => ({
  user: {
    findUnique: jest.fn(),
  },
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
  serviceCategory: {
    findMany: jest.fn(),
  },
  service: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
  activityLog: {
    create: jest.fn().mockResolvedValue({ id: 'log-1' }),
  },
  $transaction: jest.fn(),
}));

jest.mock('../../src/modules/ai/ai.agent', () => ({
  runAgentTurn: jest.fn(),
}));

jest.mock('../../src/services/request.service', () => ({
  createRequest: jest.fn(),
  getRequestById: jest.fn(),
  cancelRequest: jest.fn(),
}));

jest.mock('../../src/services/technician.service', () => ({
  acceptRequest: jest.fn(),
  rejectRequest: jest.fn(),
  setAvailability: jest.fn(),
  updateJobStatus: jest.fn(),
  verifyTechnician: jest.fn(),
}));

const prisma = require('../../src/config/database');
const createApp = require('../../src/app');
const config = require('../../src/config');
const { runAgentTurn } = require('../../src/modules/ai/ai.agent');
const requestService = require('../../src/services/request.service');
const technicianService = require('../../src/services/technician.service');
const { resetInMemoryRateLimits, createAiLimiter } = require('../../src/middleware/rateLimiter');
const { getRedisClient } = require('../../src/config/redis');

const CUST_1 = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'customer@fixit.com',
  firstName: 'Rahul',
  lastName: 'Sharma',
  role: 'CUSTOMER',
  isActive: true,
};

const CUST_2 = {
  id: '55555555-5555-4555-8555-555555555555',
  email: 'other@fixit.com',
  firstName: 'Priya',
  lastName: 'Patel',
  role: 'CUSTOMER',
  isActive: true,
};

const TECH_USER = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'tech@fixit.com',
  firstName: 'Vikram',
  lastName: 'Singh',
  role: 'TECHNICIAN',
  isActive: true,
};

const ADMIN_USER = {
  id: '66666666-6666-4666-8666-666666666666',
  email: 'admin@fixit.com',
  firstName: 'Admin',
  lastName: 'User',
  role: 'ADMIN',
  isActive: true,
};

function signToken(user) {
  return jwt.sign({ userId: user.id, role: user.role }, config.jwt.accessSecret, {
    expiresIn: '15m',
  });
}

describe('FixIt AI HTTP API Routes — Security, RBAC, Persistence, Confirmation & Rate Limiting', () => {
  let app;

  beforeAll(async () => {
    app = createApp();
    const client = getRedisClient();
    if (client && client.status === 'connecting') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        client.once('ready', () => { clearTimeout(timer); resolve(); });
        client.once('error', () => { clearTimeout(timer); resolve(); });
      });
    }
  });

  afterAll(async () => {
    const client = getRedisClient();
    if (client && typeof client.quit === 'function') {
      await client.quit().catch(() => {});
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resetInMemoryRateLimits();
    prisma.user.findUnique.mockImplementation(({ where }) => {
      const map = {
        [CUST_1.id]: CUST_1,
        [CUST_2.id]: CUST_2,
        [TECH_USER.id]: TECH_USER,
        [ADMIN_USER.id]: ADMIN_USER,
      };
      return Promise.resolve(map[where.id] || null);
    });
  });

  test('Existing health route remains functional', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
  });

  test('Guest user can call POST /api/ai/chat for informational help, but cannot access /api/ai/history', async () => {
    runAgentTurn.mockResolvedValueOnce({
      text: 'We offer AC Repair, Wiring Repair, and Plumbing services.',
      toolsExecuted: [{ name: 'search_services', status: 'SUCCESS' }],
      bookingDraft: null,
      pendingAction: null,
      confirmationCard: null,
      executedAction: null,
      requiresAuth: false,
      usedFallback: false,
      suggestedPrompts: ['Book AC Repair'],
    });

    const chatRes = await request(app)
      .post('/api/ai/chat')
      .send({ message: 'What services do you offer?' });

    expect(chatRes.status).toBe(200);
    expect(chatRes.body.data.message).toContain('AC Repair');
    expect(prisma.aiConversation.create).not.toHaveBeenCalled();

    const historyRes = await request(app).get('/api/ai/history');
    expect(historyRes.status).toBe(401);
  });

  test('Invalid Bearer token is rejected with 401 instead of falling back to guest', async () => {
    const res = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .send({ message: 'Hello' });

    expect(res.status).toBe(401);
  });

  test('TECHNICIAN and ADMIN roles can access their own role-scoped AI chat and history with cross-user isolation', async () => {
    prisma.aiConversation.findFirst.mockResolvedValue(null);
    prisma.aiConversation.create
      .mockResolvedValueOnce({
        id: '99999999-9999-4999-8999-999999999991',
        userId: TECH_USER.id,
        title: 'FixIt AI Conversation',
        bookingDraft: null,
        pendingAction: null,
        isActive: true,
      })
      .mockResolvedValueOnce({
        id: '99999999-9999-4999-8999-999999999992',
        userId: ADMIN_USER.id,
        title: 'FixIt AI Conversation',
        bookingDraft: null,
        pendingAction: null,
        isActive: true,
      });
    prisma.aiMessage.findMany.mockResolvedValue([]);
    prisma.aiMessage.create.mockResolvedValue({ id: 'msg-role-1' });
    prisma.aiConversation.update.mockResolvedValue({ id: 'conv-ok' });

    runAgentTurn
      .mockResolvedValueOnce({
        text: 'You have 2 pending AC repair jobs available in Mumbai.',
        toolsExecuted: [{ name: 'get_available_jobs', status: 'SUCCESS' }],
        bookingDraft: null,
        pendingAction: null,
        confirmationCard: null,
        executedAction: null,
        requiresAuth: false,
        usedFallback: false,
        suggestedPrompts: ['Show my assigned jobs'],
      })
      .mockResolvedValueOnce({
        text: 'Platform has 42 requests and 3 technicians pending KYC.',
        toolsExecuted: [{ name: 'admin_get_platform_stats', status: 'SUCCESS' }],
        bookingDraft: null,
        pendingAction: null,
        confirmationCard: null,
        executedAction: null,
        requiresAuth: false,
        usedFallback: false,
        suggestedPrompts: ['List technicians pending KYC approval'],
      });

    const techChatRes = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${signToken(TECH_USER)}`)
      .send({ message: 'Any available jobs for me?' });
    expect(techChatRes.status).toBe(200);
    expect(techChatRes.body.data.message).toContain('AC repair jobs');

    const adminChatRes = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${signToken(ADMIN_USER)}`)
      .send({ message: 'Show platform stats' });
    expect(adminChatRes.status).toBe(200);
    expect(adminChatRes.body.data.message).toContain('pending KYC');

    // History returns empty cleanly for tech/admin own accounts, and rejects another user's conversationId
    const adminHistoryRes = await request(app)
      .get('/api/ai/history')
      .set('Authorization', `Bearer ${signToken(ADMIN_USER)}`);
    expect(adminHistoryRes.status).toBe(200);

    const custConvId = '77777777-7777-4777-8777-777777777777';
    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: custConvId,
      userId: CUST_1.id,
      isActive: true,
    });
    const crossRoleDenied = await request(app)
      .get(`/api/ai/history?conversationId=${custConvId}`)
      .set('Authorization', `Bearer ${signToken(TECH_USER)}`);
    expect(crossRoleDenied.status).toBe(403);

    // Technician confirming pending job acceptance runs under Technician JWT
    const techConvId = '99999999-9999-4999-8999-999999999991';
    const jobReqId = '22222222-2222-4222-8222-222222222222';
    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: techConvId,
      userId: TECH_USER.id,
      pendingAction: {
        actionId: 'tech-act-1',
        type: 'TECHNICIAN_JOB_RESPONSE',
        title: 'Confirm Accepting Job',
        payload: { requestId: jobReqId, decision: 'ACCEPT' },
        summary: { requestTitle: 'AC cooling issue', decision: 'ACCEPT' },
      },
    });
    technicianService.acceptRequest.mockResolvedValueOnce({
      id: jobReqId,
      title: 'AC cooling issue',
      status: 'ACCEPTED',
    });

    const techConfirmRes = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${signToken(TECH_USER)}`)
      .send({
        conversationId: techConvId,
        confirmationAction: { actionId: 'tech-act-1', decision: 'confirm' },
      });
    expect(techConfirmRes.status).toBe(200);
    expect(techConfirmRes.body.data.executedAction.ok).toBe(true);
    expect(technicianService.acceptRequest).toHaveBeenCalledWith(TECH_USER.id, jobReqId);
  });

  test('Customer data isolation prevents Customer B from reading Customer A conversationId', async () => {
    const convId = '77777777-7777-4777-8777-777777777777';
    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: convId,
      userId: CUST_1.id,
      isActive: true,
    });

    const res = await request(app)
      .get(`/api/ai/history?conversationId=${convId}`)
      .set('Authorization', `Bearer ${signToken(CUST_2)}`);

    expect(res.status).toBe(403);
  });

  test('Explicit confirmationAction executes booking deterministically via requestService with JWT customerId', async () => {
    const convId = '88888888-8888-4888-8888-888888888888';
    const actionId = 'act-123';
    const serviceId = '11111111-1111-4111-8111-111111111111';
    const createdReqId = '22222222-2222-4222-8222-222222222222';

    prisma.aiConversation.findUnique.mockResolvedValueOnce({
      id: convId,
      userId: CUST_1.id,
      bookingDraft: { serviceId, serviceName: 'AC Repair' },
      pendingAction: {
        actionId,
        type: 'CREATE_SERVICE_REQUEST',
        title: 'Confirm Service Booking',
        payload: {
          serviceId,
          title: 'AC cooling issue',
          description: 'AC is blowing hot air and dripping water',
          priority: 1,
          location: {
            address: '101 Sea View Apartments',
            city: 'Mumbai',
            state: 'Maharashtra',
            zipCode: '400001',
            country: 'India',
          },
          imageUrls: [],
        },
        summary: {
          serviceName: 'AC Repair',
          estimatedPrice: 400,
        },
      },
    });

    prisma.aiMessage.create.mockResolvedValue({ id: 'msg-1' });
    prisma.aiConversation.update.mockResolvedValue({ id: convId });
    requestService.createRequest.mockResolvedValueOnce({
      id: createdReqId,
      title: 'AC cooling issue',
      status: 'PENDING',
      priority: 1,
    });
    requestService.getRequestById.mockResolvedValueOnce({
      id: createdReqId,
      title: 'AC cooling issue',
      status: 'MATCHING',
      priority: 1,
      service: { name: 'AC Repair', basePrice: 400 },
      location: { city: 'Mumbai' },
      assignments: [{ id: 'a1' }],
      createdAt: new Date().toISOString(),
    });

    const res = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${signToken(CUST_1)}`)
      .send({
        conversationId: convId,
        confirmationAction: { actionId, decision: 'confirm' },
      });

    expect(res.status).toBe(200);
    expect(res.body.data.executedAction.ok).toBe(true);
    expect(res.body.data.executedAction.request.id).toBe(createdReqId);
    expect(res.body.data.executedAction.request.status).toBe('MATCHING');
    expect(requestService.createRequest).toHaveBeenCalledWith(
      CUST_1.id,
      expect.objectContaining({ serviceId })
    );
  });

  test('AI endpoint rate limiter enforces 429 RATE_LIMIT_EXCEEDED after limit', async () => {
    const express = require('express');
    const limitedApp = express();
    const strictLimiter = createAiLimiter({
      maxGuest: 2,
      maxCustomer: 3,
      windowMs: 60000,
      keyPrefix: `fixit:ai:test:${Date.now()}`,
    });
    limitedApp.post('/test-rl', strictLimiter, (req, res) => res.json({ ok: true }));

    await request(limitedApp).post('/test-rl').expect(200);
    await request(limitedApp).post('/test-rl').expect(200);
    const blocked = await request(limitedApp).post('/test-rl');
    expect(blocked.status).toBe(429);
    expect(blocked.body.errorCode).toBe('RATE_LIMIT_EXCEEDED');
  });
});
