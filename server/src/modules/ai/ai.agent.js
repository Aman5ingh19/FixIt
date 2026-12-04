const config = require('../../config');
const logger = require('../../config/logger');
const { buildSystemInstruction } = require('./ai.prompts');
const {
  GEMINI_TOOL_DECLARATIONS,
  getToolDeclarationsForRole,
  executeToolCall,
  matchServicesToText,
  isAffirmativeConfirmation,
} = require('./ai.tools');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';

// In-memory cooldown tracker for temporarily rate-limited or invalid keys (`provider:keyIndex` or `${provider}:${key}`)
const keyCooldowns = new Map();

function clearKeyCooldowns() {
  keyCooldowns.clear();
}

function getCooldownKey(provider, apiKey) {
  return `${provider}:${apiKey}`;
}

function markKeyCooldown(provider, apiKey, cooldownMs) {
  if (!apiKey || cooldownMs <= 0) return;
  keyCooldowns.set(getCooldownKey(provider, apiKey), Date.now() + cooldownMs);
}

function isKeyInCooldown(provider, apiKey) {
  const expiresAt = keyCooldowns.get(getCooldownKey(provider, apiKey));
  if (!expiresAt) return false;
  if (Date.now() >= expiresAt) {
    keyCooldowns.delete(getCooldownKey(provider, apiKey));
    return false;
  }
  return true;
}

/**
 * Recursively convert Gemini uppercase FunctionDeclaration parameter schemas
 * into standard lowercase JSON Schema for OpenAI-compatible providers (Groq, OpenRouter).
 */
function convertSchemaNode(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(convertSchemaNode);

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' && typeof value === 'string') {
      out.type = value.toLowerCase();
    } else if (key === 'properties' && value && typeof value === 'object') {
      const nextProps = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        nextProps[propName] = convertSchemaNode(propSchema);
      }
      out.properties = nextProps;
    } else if (key === 'items') {
      out.items = convertSchemaNode(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function toOpenAITools(declarations = GEMINI_TOOL_DECLARATIONS) {
  return declarations.map((decl) => ({
    type: 'function',
    function: {
      name: decl.name,
      description: decl.description,
      parameters: convertSchemaNode(decl.parameters || { type: 'OBJECT', properties: {} }),
    },
  }));
}

/**
 * Call Google Gemini REST generateContent endpoint with timeout and structured error handling.
 */
async function callGeminiApi({ systemInstruction, contents, tools, apiKey, model, timeoutMs }) {
  const resolvedKey = (apiKey || config.gemini?.apiKey || '').trim();
  const resolvedModel = model || config.ai?.providers?.gemini?.model || config.gemini?.model || 'gemini-3.5-flash-lite';
  const resolvedTimeout = timeoutMs || config.ai?.timeoutMs || config.gemini?.timeoutMs || 20000;

  if (!resolvedKey) {
    const err = new Error('GEMINI_API_KEY is not configured');
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(resolvedModel)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), resolvedTimeout);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': resolvedKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        contents,
        tools,
        toolConfig: {
          functionCallingConfig: {
            mode: 'AUTO',
          },
        },
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1024,
        },
      }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const apiMsg = data?.error?.message || `Gemini API returned HTTP ${response.status}`;
      const err = new Error(apiMsg);
      err.status = response.status;
      err.provider = 'gemini';
      err.code = response.status === 429 ? 'GEMINI_RATE_LIMIT' : 'GEMINI_API_ERROR';
      throw err;
    }

    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`Gemini API timed out after ${resolvedTimeout}ms`);
      timeoutErr.code = 'GEMINI_TIMEOUT';
      timeoutErr.provider = 'gemini';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call an OpenAI-compatible Chat Completions endpoint (Groq or OpenRouter) with function tools.
 */
async function callOpenAICompatibleApi({
  provider,
  endpoint,
  apiKey,
  model,
  extraHeaders = {},
  systemInstruction,
  messages,
  tools,
  timeoutMs,
}) {
  const resolvedKey = (apiKey || '').trim();
  const resolvedTimeout = timeoutMs || config.ai?.timeoutMs || 20000;

  if (!resolvedKey) {
    const err = new Error(`${provider.toUpperCase()}_API_KEY is not configured`);
    err.code = `${provider.toUpperCase()}_NOT_CONFIGURED`;
    err.provider = provider;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), resolvedTimeout);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolvedKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: 0.3,
        max_tokens: 1024,
      }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const apiMsg =
        data?.error?.message ||
        data?.message ||
        `${provider} API returned HTTP ${response.status}`;
      const err = new Error(apiMsg);
      err.status = response.status;
      err.provider = provider;
      err.code =
        response.status === 429
          ? `${provider.toUpperCase()}_RATE_LIMIT`
          : `${provider.toUpperCase()}_API_ERROR`;
      throw err;
    }

    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`${provider} API timed out after ${resolvedTimeout}ms`);
      timeoutErr.code = `${provider.toUpperCase()}_TIMEOUT`;
      timeoutErr.provider = provider;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build canonical ordered list of configured { provider, apiKey, model, keyIndex } candidates.
 * Skips keys currently inside an active rate-limit/auth cooldown window.
 */
function resolveProviderCandidates() {
  const providerOrder = config.ai?.providerOrder || ['gemini', 'groq', 'openrouter'];
  const providersCfg = config.ai?.providers || {};

  const candidates = [];

  for (const rawName of providerOrder) {
    const provider = String(rawName || '').trim().toLowerCase();
    if (!['gemini', 'groq', 'openrouter'].includes(provider)) continue;

    let keys = [];
    let model = '';

    if (provider === 'gemini') {
      keys = [
        ...new Set(
          [config.gemini?.apiKey, ...(providersCfg.gemini?.apiKeys || [])]
            .map((k) => String(k || '').trim())
            .filter(Boolean)
        ),
      ];
      model = config.gemini?.model || providersCfg.gemini?.model || 'gemini-3.5-flash-lite';
    } else if (provider === 'groq') {
      keys = [
        ...new Set((providersCfg.groq?.apiKeys || []).map((k) => String(k || '').trim()).filter(Boolean)),
      ];
      model = providersCfg.groq?.model || 'openai/gpt-oss-20b';
    } else if (provider === 'openrouter') {
      keys = [
        ...new Set(
          (providersCfg.openrouter?.apiKeys || []).map((k) => String(k || '').trim()).filter(Boolean)
        ),
      ];
      model = providersCfg.openrouter?.model || 'openrouter/free';
    }

    keys.forEach((apiKey, index) => {
      candidates.push({
        provider,
        apiKey,
        model,
        keyIndex: index + 1,
        inCooldown: isKeyInCooldown(provider, apiKey),
      });
    });
  }

  return candidates;
}

function isRetryableProviderError(err) {
  if (!err) return true;
  if (
    [400, 401, 402, 403, 404, 408, 429, 500, 502, 503, 504, 529].includes(err.status)
  ) {
    return true;
  }
  const code = String(err.code || '').toUpperCase();
  if (
    code.includes('RATE_LIMIT') ||
    code.includes('TIMEOUT') ||
    code.includes('API_ERROR') ||
    code.includes('NOT_CONFIGURED') ||
    code.includes('EMPTY_RESPONSE') ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code === 'ECONNREFUSED'
  ) {
    return true;
  }
  if (err instanceof TypeError) return true;
  return false;
}

function shouldCooldownKey(err) {
  return [401, 402, 403, 429].includes(err?.status) || String(err?.code || '').includes('RATE_LIMIT');
}

function buildInitialCanonicalSteps(historyMessages, currentUserMessage, attachments = []) {
  const steps = [];

  for (const msg of historyMessages) {
    if (
      msg.role !== 'USER' &&
      msg.role !== 'ASSISTANT' &&
      msg.role !== 'user' &&
      msg.role !== 'assistant'
    ) {
      continue;
    }
    const role = msg.role === 'ASSISTANT' || msg.role === 'assistant' ? 'assistant' : 'user';
    if (msg.content && msg.content.trim()) {
      steps.push({
        type: 'message',
        role,
        text: msg.content,
      });
    }
  }

  let userText = currentUserMessage || '';
  if (attachments.length > 0) {
    const attachmentNote = `\n[User attached ${attachments.length} photo(s) ready for booking]`;
    userText = `${userText}${attachmentNote}`.trim();
  }

  steps.push({
    type: 'message',
    role: 'user',
    text: userText,
  });

  return steps;
}

function serializeForGemini(canonicalSteps) {
  const contents = [];

  for (const step of canonicalSteps) {
    if (step.type === 'message') {
      contents.push({
        role: step.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: step.text }],
      });
    } else if (step.type === 'tool_calls') {
      if (step.geminiRawContent) {
        contents.push(step.geminiRawContent);
      } else {
        contents.push({
          role: 'model',
          parts: step.calls.map((c) => ({
            functionCall: {
              name: c.name,
              args: c.args || {},
            },
          })),
        });
      }
    } else if (step.type === 'tool_results') {
      contents.push({
        role: 'user',
        parts: step.results.map((r) => ({
          functionResponse: {
            name: r.name,
            response: {
              result: r.result,
            },
          },
        })),
      });
    }
  }

  return contents;
}

function serializeForOpenAI(systemInstruction, canonicalSteps) {
  const messages = [{ role: 'system', content: systemInstruction }];

  for (const step of canonicalSteps) {
    if (step.type === 'message') {
      messages.push({
        role: step.role === 'assistant' ? 'assistant' : 'user',
        content: step.text,
      });
    } else if (step.type === 'tool_calls') {
      messages.push({
        role: 'assistant',
        content: null,
        tool_calls: step.calls.map((c) => ({
          id: c.id,
          type: 'function',
          function: {
            name: c.name,
            arguments: JSON.stringify(c.args || {}),
          },
        })),
      });
    } else if (step.type === 'tool_results') {
      for (const r of step.results) {
        messages.push({
          role: 'tool',
          tool_call_id: r.id,
          content: JSON.stringify(r.result),
        });
      }
    }
  }

  return messages;
}

function parseGeminiStepResponse(geminiResponse, providerLabel = 'gemini', model = '') {
  const candidate = geminiResponse?.candidates?.[0];
  const modelContent = candidate?.content;
  const parts = modelContent?.parts || [];

  if (!candidate || parts.length === 0) {
    const err = new Error('Gemini returned an empty response');
    err.code = 'EMPTY_RESPONSE';
    err.provider = 'gemini';
    throw err;
  }

  const functionCalls = parts
    .filter((p) => Boolean(p.functionCall))
    .map((p, idx) => ({
      id: `call_gemini_${Date.now()}_${idx}`,
      name: p.functionCall.name,
      args: p.functionCall.args || {},
    }));

  const text = parts
    .filter((p) => typeof p.text === 'string' && p.text.trim())
    .map((p) => p.text.trim())
    .join('\n')
    .trim();

  return {
    provider: providerLabel,
    model,
    text,
    toolCalls: functionCalls,
    geminiRawContent: modelContent,
  };
}

function parseOpenAIStepResponse(openAIResponse, provider, model) {
  const choice = openAIResponse?.choices?.[0];
  const message = choice?.message;

  if (!choice || !message) {
    const err = new Error(`${provider} returned an empty response`);
    err.code = 'EMPTY_RESPONSE';
    err.provider = provider;
    throw err;
  }

  const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const toolCalls = rawToolCalls.map((tc, idx) => {
    const fn = tc.function || {};
    let parsedArgs = {};
    let parseError = null;

    if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
      try {
        const parsed = JSON.parse(fn.arguments);
        parsedArgs = parsed && typeof parsed === 'object' ? parsed : {};
      } catch (e) {
        parseError = `Malformed JSON tool arguments from ${provider}: ${e.message}`;
      }
    } else if (fn.arguments && typeof fn.arguments === 'object') {
      parsedArgs = fn.arguments;
    }

    return {
      id: tc.id || `call_${provider}_${Date.now()}_${idx}`,
      name: fn.name,
      args: parsedArgs,
      parseError,
    };
  });

  const text = typeof message.content === 'string' ? message.content.trim() : '';

  return {
    provider,
    model: openAIResponse?.model || model,
    text,
    toolCalls,
    geminiRawContent: null,
  };
}

/**
 * Safe deterministic fallback when all configured AI providers are unavailable or unconfigured.
 * Never fabricates bookings or payments — performs read-only catalog search where helpful
 * and directs users transparently to existing portal actions.
 */
async function buildSafeFallbackResponse({ userMessage, user, reason }) {
  const isAuthenticated = Boolean(user?.id);
  const lower = (userMessage || '').toLowerCase();
  const isBookingOrPrivateIntent = /(book|cancel|request|payment|pay|order|status|my job)/i.test(lower);

  if (!isAuthenticated && isBookingOrPrivateIntent) {
    return {
      text: 'To book a service, inspect your active requests, cancel a ticket, or view Razorpay payment details, please sign in or create a free Customer account first.',
      requiresAuth: true,
      usedFallback: true,
      suggestedPrompts: [
        'What AC repair services do you offer?',
        'Find verified plumbers in Mumbai',
      ],
    };
  }

  let catalogNote = '';
  try {
    const matched = await matchServicesToText(userMessage || '');
    if (matched.matches.length > 0) {
      const top = matched.matches
        .slice(0, 3)
        .map((s) => `• **${s.name}** (${s.categoryName || 'Service'}) — Base price ₹${s.basePrice}`)
        .join('\n');
      catalogNote = `\n\nHere are matching services from our live catalog:\n${top}`;
    }
  } catch {
    // Ignore DB lookup errors in fallback
  }

  const reasonNote =
    reason === 'GEMINI_NOT_CONFIGURED' || reason === 'AI_NOT_CONFIGURED'
      ? 'FixIt AI is currently running in offline catalog mode because no AI provider API key (GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY) is configured on the server.'
      : 'FixIt AI could not reach the Gemini service or backup AI providers right now. Please try again in a moment.';

  let portalHint =
    'You can also use the **Book a Service** wizard (`/customer/requests/new`), **Active Requests** (`/customer/requests/active`), or **Payments** (`/customer/payments`) directly.';
  let fallbackPrompts = [
    'Show AC repair services',
    'Book a plumber for pipe leak',
    'Check my active requests',
  ];

  if (user?.role === 'TECHNICIAN') {
    portalHint =
      'You can also check **Available Requests** (`/technician/requests`), **Assigned Jobs** (`/technician/jobs`), or your **Dashboard** (`/technician/dashboard`) directly.';
    fallbackPrompts = [
      'Are there any available jobs for me?',
      'Show my assigned jobs',
      'Check my technician profile',
    ];
  } else if (user?.role === 'ADMIN') {
    portalHint =
      'You can also check **KYC Verifications** (`/admin/verifications`), **All Requests** (`/admin/requests`), or **Payments** (`/admin/payments`) directly.';
    fallbackPrompts = [
      'Show platform request & revenue stats',
      'List technicians pending KYC verification',
      'Show recent service requests',
    ];
  }

  return {
    text: `${reasonNote}${catalogNote}\n\n${portalHint}`,
    usedFallback: true,
    suggestedPrompts: fallbackPrompts,
  };
}

function deriveSuggestedPrompts({ user, confirmationCard, executedAction, requiresAuth }) {
  if (requiresAuth) {
    return ['What services does FixIt offer?', 'Find electricians in Mumbai'];
  }
  if (confirmationCard?.type === 'CREATE_SERVICE_REQUEST') {
    return ['Yes, confirm and create booking', 'Cancel this draft'];
  }
  if (confirmationCard?.type === 'CANCEL_SERVICE_REQUEST') {
    return ['Yes, confirm cancellation', 'Keep my request'];
  }
  if (
    confirmationCard?.type === 'TECHNICIAN_AVAILABILITY' ||
    confirmationCard?.type === 'TECHNICIAN_JOB_RESPONSE' ||
    confirmationCard?.type === 'TECHNICIAN_UPDATE_JOB_STATUS' ||
    confirmationCard?.type === 'ADMIN_VERIFY_TECHNICIAN' ||
    confirmationCard?.type === 'ADMIN_UPDATE_REQUEST_STATUS'
  ) {
    return ['Yes, confirm action', 'Cancel action'];
  }
  if (executedAction?.actionType === 'CREATE_SERVICE_REQUEST') {
    return ['Check my active requests', 'How do I pay for this request?'];
  }
  if (user?.role === 'TECHNICIAN') {
    return [
      'Are there any available jobs for me?',
      'Show my assigned jobs',
      'Check my technician profile & rating',
    ];
  }
  if (user?.role === 'ADMIN') {
    return [
      'Show platform request & revenue stats',
      'List technicians pending KYC approval',
      'Show active service requests',
    ];
  }
  if (user?.role === 'CUSTOMER') {
    return [
      'My AC is not cooling properly',
      'Show my active service requests',
      'Check my payment history',
    ];
  }
  return [
    'What repair services do you offer?',
    'My sink drain is clogged',
    'Find verified technicians in Mumbai',
  ];
}

async function invokeWithFailover({
  systemInstruction,
  canonicalSteps,
  geminiToolsPayload,
  openAIToolsPayload,
  customCallers = {},
}) {
  const candidates = resolveProviderCandidates();

  if (candidates.length === 0) {
    const err = new Error('No AI provider API key is configured');
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const activeCandidates = candidates.filter((c) => !c.inCooldown);
  const orderedCandidates = activeCandidates.length > 0 ? activeCandidates : candidates;

  let lastError = null;
  const cooldownMs = config.ai?.cooldownMs || 60000;
  const openrouterCfg = config.ai?.providers?.openrouter || {};
  const geminiCallerFn = customCallers.gemini || callGeminiApi;
  const openAICallerFn = customCallers.openAICompatible || callOpenAICompatibleApi;

  for (const candidate of orderedCandidates) {
    try {
      if (candidate.provider === 'gemini') {
        const raw = await geminiCallerFn({
          systemInstruction,
          contents: serializeForGemini(canonicalSteps),
          tools: geminiToolsPayload,
          apiKey: candidate.apiKey,
          model: candidate.model,
          timeoutMs: config.ai?.timeoutMs,
        });
        return parseGeminiStepResponse(raw, 'gemini', candidate.model);
      }

      const isGroq = candidate.provider === 'groq';
      const endpoint = isGroq ? GROQ_CHAT_COMPLETIONS_URL : OPENROUTER_CHAT_COMPLETIONS_URL;
      const extraHeaders = isGroq
        ? {}
        : {
            'HTTP-Referer': openrouterCfg.siteUrl || 'http://localhost:5173',
            'X-Title': openrouterCfg.appName || 'FixIt AI Assistant',
          };

      const raw = await openAICallerFn({
        provider: candidate.provider,
        endpoint,
        apiKey: candidate.apiKey,
        model: candidate.model,
        extraHeaders,
        systemInstruction,
        messages: serializeForOpenAI(systemInstruction, canonicalSteps),
        tools: openAIToolsPayload,
        timeoutMs: config.ai?.timeoutMs,
      });

      return parseOpenAIStepResponse(raw, candidate.provider, candidate.model);
    } catch (err) {
      lastError = err;

      if (shouldCooldownKey(err)) {
        markKeyCooldown(candidate.provider, candidate.apiKey, cooldownMs);
      }

      logger.warn('AI provider attempt failed — checking next key/provider', {
        provider: candidate.provider,
        keyIndex: candidate.keyIndex,
        status: err.status || null,
        code: err.code || 'UNKNOWN',
        error: err.message,
      });

      if (!isRetryableProviderError(err)) {
        throw err;
      }
    }
  }

  throw lastError || Object.assign(new Error('All AI providers failed'), { code: 'AI_ALL_FAILED' });
}

/**
 * Execute one complete Agentic AI turn with iterative multi-provider Function Calling & key failover.
 */
async function runAgentTurn({
  userMessage,
  historyMessages = [],
  user = null,
  bookingDraft = null,
  pendingAction = null,
  attachments = [],
  geminiCaller = null,
  openAICompatibleCaller = null,
}) {
  const maxIterations = config.ai?.maxToolIterations || config.gemini?.maxToolIterations || 6;

  const context = {
    user,
    bookingDraft: bookingDraft ? JSON.parse(JSON.stringify(bookingDraft)) : null,
    pendingAction: pendingAction ? JSON.parse(JSON.stringify(pendingAction)) : null,
    existingPendingAction: pendingAction ? JSON.parse(JSON.stringify(pendingAction)) : null,
    pendingActionCreatedInCurrentTurn: false,
    userExplicitlyConfirmed: isAffirmativeConfirmation(userMessage),
    attachments,
    confirmationCard: null,
    executedAction: null,
    requiresAuth: false,
  };

  const systemInstruction = buildSystemInstruction({
    user,
    bookingDraft: context.bookingDraft,
    pendingAction: context.pendingAction,
  });

  const canonicalSteps = buildInitialCanonicalSteps(historyMessages, userMessage, attachments);
  const roleToolDeclarations = getToolDeclarationsForRole(user?.role);
  const geminiToolsPayload = [{ functionDeclarations: roleToolDeclarations }];
  const openAIToolsPayload = toOpenAITools(roleToolDeclarations);
  const toolsExecuted = [];
  let providerUsed = null;
  let modelUsed = null;

  try {
    let finalText = '';

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      let stepResult;

      if (typeof geminiCaller === 'function' && !openAICompatibleCaller) {
        const raw = await geminiCaller({
          systemInstruction,
          contents: serializeForGemini(canonicalSteps),
          tools: geminiToolsPayload,
        });
        stepResult = parseGeminiStepResponse(raw, 'gemini', config.gemini?.model || 'gemini-3.5-flash-lite');
      } else {
        stepResult = await invokeWithFailover({
          systemInstruction,
          canonicalSteps,
          geminiToolsPayload,
          openAIToolsPayload,
          customCallers: {
            ...(typeof geminiCaller === 'function' ? { gemini: geminiCaller } : {}),
            ...(typeof openAICompatibleCaller === 'function'
              ? { openAICompatible: openAICompatibleCaller }
              : {}),
          },
        });
      }

      providerUsed = stepResult.provider;
      modelUsed = stepResult.model;

      if (!stepResult.toolCalls || stepResult.toolCalls.length === 0) {
        finalText = stepResult.text;
        break;
      }

      canonicalSteps.push({
        type: 'tool_calls',
        calls: stepResult.toolCalls.map((c) => ({
          id: c.id,
          name: c.name,
          args: c.args || {},
        })),
        geminiRawContent: stepResult.geminiRawContent,
      });

      const results = [];
      for (const call of stepResult.toolCalls) {
        const startedAt = Date.now();
        let result;

        if (call.parseError) {
          result = {
            ok: false,
            errorCode: 'INVALID_TOOL_ARGUMENTS_JSON',
            error: call.parseError,
          };
        } else {
          result = await executeToolCall(call.name, call.args || {}, context);
        }

        const durationMs = Date.now() - startedAt;

        toolsExecuted.push({
          name: call.name,
          status: result.ok ? result.status || 'SUCCESS' : result.errorCode || 'ERROR',
          durationMs,
        });

        results.push({
          id: call.id,
          name: call.name,
          result,
        });
      }

      canonicalSteps.push({
        type: 'tool_results',
        results,
      });
    }

    if (!finalText) {
      if (context.confirmationCard) {
        finalText =
          'I have prepared the summary below. Please review the details and confirm when you are ready to proceed.';
      } else if (context.executedAction?.request?.id) {
        finalText = `Done! Your request (${context.executedAction.request.id}) is now ${context.executedAction.request.status}.`;
      } else {
        finalText =
          'I finished checking the requested details, but could not generate a complete summary. Could you clarify what you would like to do next?';
      }
    }

    const activePendingAction = context.executedAction
      ? null
      : context.pendingAction || context.existingPendingAction || null;

    return {
      text: finalText,
      toolsExecuted,
      bookingDraft: context.bookingDraft,
      pendingAction: activePendingAction,
      confirmationCard: context.confirmationCard,
      executedAction: context.executedAction,
      requiresAuth: context.requiresAuth,
      usedFallback: false,
      providerUsed,
      modelUsed,
      suggestedPrompts: deriveSuggestedPrompts({
        user,
        confirmationCard: context.confirmationCard,
        executedAction: context.executedAction,
        requiresAuth: context.requiresAuth,
      }),
    };
  } catch (err) {
    logger.warn('AI agent turn failed across all configured providers — returning safe fallback', {
      code: err.code || 'UNKNOWN',
      error: err.message,
    });

    const fallback = await buildSafeFallbackResponse({
      userMessage,
      user,
      reason: err.code || 'GEMINI_API_ERROR',
    });

    return {
      text: fallback.text,
      toolsExecuted,
      bookingDraft: context.bookingDraft,
      pendingAction: context.pendingAction,
      confirmationCard: null,
      executedAction: null,
      requiresAuth: Boolean(fallback.requiresAuth),
      usedFallback: true,
      providerUsed: 'fallback',
      modelUsed: null,
      suggestedPrompts: fallback.suggestedPrompts,
    };
  }
}

module.exports = {
  runAgentTurn,
  callGeminiApi,
  callOpenAICompatibleApi,
  buildSafeFallbackResponse,
  toOpenAITools,
  resolveProviderCandidates,
  clearKeyCooldowns,
};
