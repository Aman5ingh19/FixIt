const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  db: {
    url: process.env.DATABASE_URL,
  },

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret',
    accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
    refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    upstashUrl: process.env.UPSTASH_REDIS_REST_URL,
    upstashToken: process.env.UPSTASH_REDIS_REST_TOKEN,
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },

  rabbitmq: {
    url: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  },

  kafka: {
    brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(',').map((b) => b.trim()),
    clientId: process.env.KAFKA_CLIENT_ID || 'fixit-api',
    ssl: process.env.KAFKA_SSL === 'true' || !!process.env.KAFKA_SASL_USERNAME,
    sasl: process.env.KAFKA_SASL_USERNAME ? {
      mechanism: (process.env.KAFKA_SASL_MECHANISM || 'scram-sha-256').toLowerCase(),
      username: process.env.KAFKA_SASL_USERNAME,
      password: process.env.KAFKA_SASL_PASSWORD,
    } : undefined,
  },

  n8n: {
    webhookUrl: process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook',
    apiKey: process.env.N8N_API_KEY || null,
  },

  email: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    user: process.env.SMTP_USER || process.env.EMAIL_USER || '',
    pass: process.env.SMTP_PASS || process.env.EMAIL_PASS || '',
    from: process.env.EMAIL_FROM || 'FixIt Support <appauth.support@gmail.com>',
  },

  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 10000,
  },

  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID || '',
    keySecret: process.env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  },

  cors: {
    origins: (process.env.CORS_ORIGINS || 'http://localhost:5173').split(','),
  },

  gemini: {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
    timeoutMs: parseInt(process.env.GEMINI_TIMEOUT_MS, 10) || 20000,
    maxToolIterations: parseInt(process.env.AI_MAX_TOOL_ITERATIONS, 10) || 6,
    rateLimitWindowMs: parseInt(process.env.AI_RATE_LIMIT_WINDOW_MS, 10) || 60 * 1000,
    rateLimitMaxCustomer: parseInt(process.env.AI_RATE_LIMIT_MAX_CUSTOMER, 10) || 20,
    rateLimitMaxGuest: parseInt(process.env.AI_RATE_LIMIT_MAX_GUEST, 10) || 8,
  },
};

const parseCsvList = (...values) => [
  ...new Set(
    values
      .flatMap((val) => String(val || '').split(','))
      .map((item) => item.trim())
      .filter(Boolean)
  ),
];

config.ai = {
  providerOrder: parseCsvList(process.env.AI_PROVIDER_ORDER || 'gemini,groq,openrouter').map((p) =>
    p.toLowerCase()
  ),
  timeoutMs: parseInt(process.env.AI_TIMEOUT_MS || process.env.GEMINI_TIMEOUT_MS, 10) || 20000,
  cooldownMs: parseInt(process.env.AI_KEY_COOLDOWN_MS, 10) || 60000,
  maxToolIterations: parseInt(process.env.AI_MAX_TOOL_ITERATIONS, 10) || 6,
  rateLimitWindowMs: parseInt(process.env.AI_RATE_LIMIT_WINDOW_MS, 10) || 60 * 1000,
  rateLimitMaxCustomer: parseInt(process.env.AI_RATE_LIMIT_MAX_CUSTOMER, 10) || 20,
  rateLimitMaxGuest: parseInt(process.env.AI_RATE_LIMIT_MAX_GUEST, 10) || 8,
  providers: {
    gemini: {
      apiKeys: parseCsvList(process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEYS),
      model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
    },
    groq: {
      apiKeys: parseCsvList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS),
      model: (process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim(),
    },
    openrouter: {
      apiKeys: parseCsvList(process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_API_KEYS),
      model: (process.env.OPENROUTER_MODEL || 'openrouter/free').trim(),
      siteUrl: (process.env.OPENROUTER_SITE_URL || process.env.CLIENT_URL || 'http://localhost:5173').trim(),
      appName: (process.env.OPENROUTER_APP_NAME || 'FixIt AI Assistant').trim(),
    },
  },
};

config.gemini.apiKeys = config.ai.providers.gemini.apiKeys;

module.exports = config;
