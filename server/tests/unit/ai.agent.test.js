jest.mock('../../src/services/service.service');
jest.mock('../../src/services/technician.service');
jest.mock('../../src/repositories/technician.repository');

const serviceService = require('../../src/services/service.service');
const technicianService = require('../../src/services/technician.service');
const technicianRepository = require('../../src/repositories/technician.repository');
const {
  runAgentTurn,
  callOpenAICompatibleApi,
  toOpenAITools,
  clearKeyCooldowns,
} = require('../../src/modules/ai/ai.agent');
const config = require('../../src/config');

const SERVICE_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_USER = { id: '44444444-4444-4444-8444-444444444444', role: 'CUSTOMER', firstName: 'Rahul' };

function withTemporaryAiConfig(overrides, fn) {
  const snapshot = {
    geminiApiKey: config.gemini.apiKey,
    geminiKeys: [...config.ai.providers.gemini.apiKeys],
    groqKeys: [...config.ai.providers.groq.apiKeys],
    groqModel: config.ai.providers.groq.model,
    openrouterKeys: [...config.ai.providers.openrouter.apiKeys],
    openrouterModel: config.ai.providers.openrouter.model,
    providerOrder: [...config.ai.providerOrder],
  };

  if (overrides.geminiApiKey !== undefined) config.gemini.apiKey = overrides.geminiApiKey;
  if (overrides.geminiKeys !== undefined) config.ai.providers.gemini.apiKeys = overrides.geminiKeys;
  if (overrides.groqKeys !== undefined) config.ai.providers.groq.apiKeys = overrides.groqKeys;
  if (overrides.groqModel !== undefined) config.ai.providers.groq.model = overrides.groqModel;
  if (overrides.openrouterKeys !== undefined) config.ai.providers.openrouter.apiKeys = overrides.openrouterKeys;
  if (overrides.openrouterModel !== undefined) config.ai.providers.openrouter.model = overrides.openrouterModel;
  if (overrides.providerOrder !== undefined) config.ai.providerOrder = overrides.providerOrder;

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      config.gemini.apiKey = snapshot.geminiApiKey;
      config.ai.providers.gemini.apiKeys = snapshot.geminiKeys;
      config.ai.providers.groq.apiKeys = snapshot.groqKeys;
      config.ai.providers.groq.model = snapshot.groqModel;
      config.ai.providers.openrouter.apiKeys = snapshot.openrouterKeys;
      config.ai.providers.openrouter.model = snapshot.openrouterModel;
      config.ai.providerOrder = snapshot.providerOrder;
      clearKeyCooldowns();
    });
}

describe('FixIt AI Agent — Multi-step Function Calling & Failure Fallbacks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearKeyCooldowns();
  });

  test('Executes sequential multi-step tool calls (recommend -> find_technicians -> check_availability -> collect_booking_details)', async () => {
    serviceService.getAllCategories.mockResolvedValue([{ id: 'cat-1', name: 'HVAC' }]);
    serviceService.getAllServices.mockResolvedValue({
      data: [
        {
          id: SERVICE_ID,
          name: 'AC Repair',
          slug: 'ac-repair',
          description: 'Split and window AC servicing and repair',
          basePrice: 400,
          category: { id: 'cat-1', name: 'HVAC' },
        },
      ],
    });
    serviceService.getServiceById.mockResolvedValue({
      id: SERVICE_ID,
      name: 'AC Repair',
      slug: 'ac-repair',
      basePrice: 400,
      isActive: true,
      category: { id: 'cat-1', name: 'HVAC' },
    });
    technicianService.getAllTechnicians.mockResolvedValue({
      totalItems: 1,
      data: [
        {
          id: 'tp-1',
          userId: 'tu-1',
          bio: 'HVAC specialist',
          experienceYears: 8,
          availability: 'ONLINE',
          verificationStatus: 'APPROVED',
          averageRating: 4.9,
          totalReviews: 28,
          totalJobsCompleted: 142,
          user: { id: 'tu-1', firstName: 'Vikram', lastName: 'Singh' },
          technicianServices: [{ service: { name: 'AC Repair' } }],
          serviceAreas: [{ city: 'Mumbai', state: 'Maharashtra' }],
        },
      ],
    });
    technicianRepository.findSuitableTechnicians.mockResolvedValue([
      {
        id: 'tp-1',
        userId: 'tu-1',
        availability: 'ONLINE',
        verificationStatus: 'APPROVED',
        averageRating: 4.9,
        user: { id: 'tu-1', firstName: 'Vikram', lastName: 'Singh' },
      },
    ]);

    const mockGemini = jest
      .fn()
      // Iteration 1: recommend service + check availability
      .mockResolvedValueOnce({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'recommend_service',
                    args: { problemDescription: 'AC not cooling properly' },
                  },
                },
                {
                  functionCall: {
                    name: 'check_technician_availability',
                    args: { serviceName: 'AC Repair', city: 'Mumbai' },
                  },
                },
              ],
            },
          },
        ],
      })
      // Iteration 2: collect partial draft
      .mockResolvedValueOnce({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'collect_booking_details',
                    args: {
                      serviceId: SERVICE_ID,
                      title: 'AC not cooling properly',
                      description: 'AC blowing warm air in bedroom',
                      city: 'Mumbai',
                    },
                  },
                },
              ],
            },
          },
        ],
      })
      // Iteration 3: final assistant response
      .mockResolvedValueOnce({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  text: 'I found **AC Repair** (₹400 base price) and verified technicians are online in Mumbai. Please share your street address, state, and PIN code to complete your booking summary.',
                },
              ],
            },
          },
        ],
      });

    const result = await runAgentTurn({
      userMessage: 'My AC is not cooling properly in Mumbai',
      user: CUSTOMER_USER,
      geminiCaller: mockGemini,
    });

    expect(mockGemini).toHaveBeenCalledTimes(3);
    expect(result.usedFallback).toBe(false);
    expect(result.toolsExecuted.map((t) => t.name)).toEqual([
      'recommend_service',
      'check_technician_availability',
      'collect_booking_details',
    ]);
    expect(result.bookingDraft).toMatchObject({
      serviceId: SERVICE_ID,
      serviceName: 'AC Repair',
      basePrice: 400,
    });
    expect(result.text).toContain('AC Repair');
  });

  test('Handles Gemini API failure/timeout gracefully with honest fallback', async () => {
    serviceService.getAllCategories.mockResolvedValue([]);
    serviceService.getAllServices.mockResolvedValue({ data: [] });

    const failingGemini = jest.fn().mockRejectedValue(
      Object.assign(new Error('Gemini API timed out after 20000ms'), { code: 'GEMINI_TIMEOUT' })
    );

    const result = await runAgentTurn({
      userMessage: 'Show me repair services',
      user: CUSTOMER_USER,
      geminiCaller: failingGemini,
    });

    expect(result.usedFallback).toBe(true);
    expect(result.executedAction).toBeNull();
    expect(result.text).toContain('could not reach the Gemini service');
  });

  test('Handles missing API keys gracefully without crashing', async () => {
    serviceService.getAllCategories.mockResolvedValue([]);
    serviceService.getAllServices.mockResolvedValue({ data: [] });

    await withTemporaryAiConfig(
      {
        geminiApiKey: '',
        geminiKeys: [],
        groqKeys: [],
        openrouterKeys: [],
      },
      async () => {
        const result = await runAgentTurn({
          userMessage: 'Help me book AC repair',
          user: null,
        });

        expect(result.usedFallback).toBe(true);
        expect(result.requiresAuth).toBe(true);
        expect(result.providerUsed).toBe('fallback');
        expect(result.text).toContain('sign in');
      }
    );
  });

  test('Rotates to secondary Gemini API key when primary Gemini key hits 429 rate limit', async () => {
    serviceService.getAllCategories.mockResolvedValue([{ id: 'cat-1', name: 'HVAC' }]);
    serviceService.getAllServices.mockResolvedValue({
      data: [
        {
          id: SERVICE_ID,
          name: 'AC Repair',
          slug: 'ac-repair',
          description: 'AC gas refill and cooling repair',
          basePrice: 400,
          category: { id: 'cat-1', name: 'HVAC' },
        },
      ],
    });

    const mockGemini = jest.fn(({ apiKey }) => {
      if (apiKey === 'gem-key-1') {
        const err = new Error('Resource exhausted');
        err.status = 429;
        err.code = 'GEMINI_RATE_LIMIT';
        return Promise.reject(err);
      }
      if (apiKey === 'gem-key-2') {
        return Promise.resolve({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Gemini key 2 handled your AC repair question!' }],
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected key: ${apiKey}`);
    });

    const mockOpenAI = jest.fn();

    await withTemporaryAiConfig(
      {
        geminiApiKey: 'gem-key-1',
        geminiKeys: ['gem-key-1', 'gem-key-2'],
        groqKeys: ['groq-key-1'],
        openrouterKeys: [],
        providerOrder: ['gemini', 'groq', 'openrouter'],
      },
      async () => {
        const result = await runAgentTurn({
          userMessage: 'Can you help with AC servicing?',
          user: CUSTOMER_USER,
          geminiCaller: mockGemini,
          openAICompatibleCaller: mockOpenAI,
        });

        expect(mockGemini).toHaveBeenCalledTimes(2);
        expect(mockOpenAI).not.toHaveBeenCalled();
        expect(result.usedFallback).toBe(false);
        expect(result.providerUsed).toBe('gemini');
        expect(result.text).toContain('Gemini key 2 handled your AC repair question');
      }
    );
  });

  test('Fails over automatically from Gemini (429) to Groq and executes tool calls cleanly', async () => {
    serviceService.getAllCategories.mockResolvedValue([{ id: 'cat-1', name: 'HVAC' }]);
    serviceService.getAllServices.mockResolvedValue({
      data: [
        {
          id: SERVICE_ID,
          name: 'AC Repair',
          slug: 'ac-repair',
          description: 'Split AC cooling repair',
          basePrice: 400,
          category: { id: 'cat-1', name: 'HVAC' },
        },
      ],
    });

    const mockGemini = jest.fn().mockRejectedValue(
      Object.assign(new Error('Gemini daily quota exceeded'), {
        status: 429,
        code: 'GEMINI_RATE_LIMIT',
      })
    );

    const mockOpenAI = jest
      .fn()
      // Groq step 1 returns tool_call (with JSON arguments)
      .mockResolvedValueOnce({
        model: 'openai/gpt-oss-20b',
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call_groq_1',
                  type: 'function',
                  function: {
                    name: 'recommend_service',
                    arguments: JSON.stringify({ problemDescription: 'AC not cooling' }),
                  },
                },
              ],
            },
          },
        ],
      })
      // Groq step 2 receives tool result and gives final text
      .mockResolvedValueOnce({
        model: 'openai/gpt-oss-20b',
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'I recommend **AC Repair** (₹400 base price) via Groq backup.',
            },
          },
        ],
      });

    await withTemporaryAiConfig(
      {
        geminiApiKey: 'gem-key-1',
        geminiKeys: ['gem-key-1'],
        groqKeys: ['groq-key-1'],
        openrouterKeys: ['or-key-1'],
        providerOrder: ['gemini', 'groq', 'openrouter'],
      },
      async () => {
        const result = await runAgentTurn({
          userMessage: 'My AC is not cooling',
          user: CUSTOMER_USER,
          geminiCaller: mockGemini,
          openAICompatibleCaller: mockOpenAI,
        });

        expect(mockGemini).toHaveBeenCalledTimes(1);
        // Since gem-key-1 entered cooldown after first failure, iteration 2 goes straight to Groq!
        expect(mockOpenAI).toHaveBeenCalledTimes(2);
        expect(mockOpenAI.mock.calls[0][0].provider).toBe('groq');
        expect(mockOpenAI.mock.calls[0][0].tools[0].function.parameters.type).toBe('object');
        expect(mockOpenAI.mock.calls[1][0].messages.some((m) => m.role === 'tool')).toBe(true);
        expect(result.usedFallback).toBe(false);
        expect(result.providerUsed).toBe('groq');
        expect(result.toolsExecuted.map((t) => t.name)).toEqual(['recommend_service']);
        expect(result.text).toContain('AC Repair');
      }
    );
  });

  test('Fails over through Gemini -> Groq -> OpenRouter (openrouter/free) and recovers from malformed tool JSON', async () => {
    const mockGemini = jest.fn().mockRejectedValue(
      Object.assign(new Error('Gemini timeout'), { code: 'GEMINI_TIMEOUT' })
    );

    const mockOpenAI = jest
      .fn()
      // Attempt 1: Groq fails with 503
      .mockImplementationOnce(({ provider }) => {
        expect(provider).toBe('groq');
        return Promise.reject(
          Object.assign(new Error('Groq overloaded'), { status: 503, code: 'GROQ_API_ERROR' })
        );
      })
      // Attempt 2: OpenRouter receives call and returns malformed JSON tool args
      .mockImplementationOnce(({ provider, extraHeaders, model }) => {
        expect(provider).toBe('openrouter');
        expect(model).toBe('openrouter/free');
        expect(extraHeaders['X-Title']).toBeTruthy();
        return Promise.resolve({
          model: 'openrouter/free',
          choices: [
            {
              message: {
                role: 'assistant',
                tool_calls: [
                  {
                    id: 'call_or_bad',
                    type: 'function',
                    function: {
                      name: 'search_services',
                      arguments: '{bad json',
                    },
                  },
                ],
              },
            },
          ],
        });
      })
      // Iteration 2 on healthy path -> falls straight to OpenRouter after Gemini timeout? Wait: Gemini timeout doesn't blacklist key, so let Gemini fail again then Groq fail then OR succeed:
      .mockImplementationOnce(({ provider }) => {
        expect(provider).toBe('groq');
        return Promise.reject(
          Object.assign(new Error('Groq overloaded'), { status: 503, code: 'GROQ_API_ERROR' })
        );
      })
      .mockImplementationOnce(({ provider, messages }) => {
        expect(provider).toBe('openrouter');
        const toolErrMsg = messages.find((m) => m.role === 'tool');
        expect(toolErrMsg.content).toContain('INVALID_TOOL_ARGUMENTS_JSON');
        return Promise.resolve({
          model: 'openrouter/free',
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Recovered via OpenRouter free router!',
              },
            },
          ],
        });
      });

    await withTemporaryAiConfig(
      {
        geminiApiKey: 'gem-key-1',
        geminiKeys: ['gem-key-1'],
        groqKeys: ['groq-key-1'],
        openrouterKeys: ['or-key-1'],
        openrouterModel: 'openrouter/free',
        providerOrder: ['gemini', 'groq', 'openrouter'],
      },
      async () => {
        const result = await runAgentTurn({
          userMessage: 'Search plumbing services',
          user: CUSTOMER_USER,
          geminiCaller: mockGemini,
          openAICompatibleCaller: mockOpenAI,
        });

        expect(result.usedFallback).toBe(false);
        expect(result.providerUsed).toBe('openrouter');
        expect(result.toolsExecuted[0]).toMatchObject({
          name: 'search_services',
          status: 'INVALID_TOOL_ARGUMENTS_JSON',
        });
        expect(result.text).toContain('OpenRouter free router');
      }
    );
  });

  test('Falls back cleanly to offline catalog mode when ALL configured providers fail', async () => {
    serviceService.getAllCategories.mockResolvedValue([]);
    serviceService.getAllServices.mockResolvedValue({ data: [] });

    const mockGemini = jest.fn().mockRejectedValue(
      Object.assign(new Error('429'), { status: 429, code: 'GEMINI_RATE_LIMIT' })
    );
    const mockOpenAI = jest.fn().mockRejectedValue(
      Object.assign(new Error('429'), { status: 429, code: 'GROQ_RATE_LIMIT' })
    );

    await withTemporaryAiConfig(
      {
        geminiApiKey: 'gem-key-1',
        geminiKeys: ['gem-key-1'],
        groqKeys: ['groq-key-1'],
        openrouterKeys: ['or-key-1'],
        providerOrder: ['gemini', 'groq', 'openrouter'],
      },
      async () => {
        const result = await runAgentTurn({
          userMessage: 'Show AC services',
          user: CUSTOMER_USER,
          geminiCaller: mockGemini,
          openAICompatibleCaller: mockOpenAI,
        });

        expect(mockGemini).toHaveBeenCalledTimes(1);
        expect(mockOpenAI).toHaveBeenCalledTimes(2); // groq + openrouter
        expect(result.usedFallback).toBe(true);
        expect(result.providerUsed).toBe('fallback');
        expect(result.text).toContain('could not reach the Gemini service');
      }
    );
  });

  test('Converts Gemini uppercase schemas to OpenAI JSON Schema and formats Bearer headers correctly', async () => {
    const tools = toOpenAITools();
    const searchTool = tools.find((t) => t.function.name === 'search_services');
    expect(searchTool.type).toBe('function');
    expect(searchTool.function.parameters.type).toBe('object');
    expect(searchTool.function.parameters.properties.query.type).toBe('string');

    const prevFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        model: 'openrouter/free',
        choices: [{ message: { role: 'assistant', content: 'OK' } }],
      }),
    });

    try {
      const data = await callOpenAICompatibleApi({
        provider: 'openrouter',
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: 'or-secret-test',
        model: 'openrouter/free',
        extraHeaders: { 'HTTP-Referer': 'http://localhost:5173', 'X-Title': 'FixIt AI' },
        systemInstruction: 'Test system prompt',
        messages: [{ role: 'user', content: 'Hi' }],
        tools,
        timeoutMs: 5000,
      });

      expect(data.choices[0].message.content).toBe('OK');
      expect(global.fetch).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/chat/completions',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer or-secret-test',
            'HTTP-Referer': 'http://localhost:5173',
          }),
        })
      );
    } finally {
      global.fetch = prevFetch;
    }
  });
});
