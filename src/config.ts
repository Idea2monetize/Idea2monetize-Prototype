import { randomBytes } from 'node:crypto';

// All configuration comes from environment variables. Defaults are PROVISIONAL (see docs/DECISIONS.md).
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid value for ${name}: ${raw}`);
  return n;
}
function optNum(name: string): number | null {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid value for ${name}: ${raw}`);
  return n;
}

export type Config = ReturnType<typeof loadConfig>;

export const TIERS = ['light', 'standard', 'strong'] as const;
export type Tier = (typeof TIERS)[number];
export interface Price { inputPerMTok: number; outputPerMTok: number }

/** Model name per tier: AI_MODEL_<TIER> if set, otherwise AI_MODEL, otherwise the provider's own default. */
function tierModels(): Record<Tier, string> {
  const base = process.env.AI_MODEL || '';
  const pick = (t: Tier) => process.env[`AI_MODEL_${t.toUpperCase()}`] || base;
  return { light: pick('light'), standard: pick('standard'), strong: pick('strong') };
}
/** Price per tier: AI_PRICE_{INPUT,OUTPUT}_PER_MTOK_<TIER> if set, otherwise the un-suffixed variable. Both must exist, else cost stays unknown (never invented). */
function tierPrices(): Record<Tier, Price | null> {
  const out = {} as Record<Tier, Price | null>;
  for (const t of TIERS) {
    const T = t.toUpperCase();
    const i = optNum(`AI_PRICE_INPUT_PER_MTOK_${T}`) ?? optNum('AI_PRICE_INPUT_PER_MTOK');
    const o = optNum(`AI_PRICE_OUTPUT_PER_MTOK_${T}`) ?? optNum('AI_PRICE_OUTPUT_PER_MTOK');
    out[t] = i === null || o === null ? null : { inputPerMTok: i, outputPerMTok: o };
  }
  return out;
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
function effort(): string {
  const v = process.env.AI_EFFORT ?? 'medium';
  if (v !== '' && !EFFORTS.includes(v)) throw new Error(`Invalid value for AI_EFFORT: ${v} (use ${EFFORTS.join(', ')} or leave empty)`);
  return v;
}

function appSecret(): string {
  const v = process.env.APP_SECRET || '';
  if (v && v.length < 32) throw new Error('APP_SECRET must be at least 32 characters');
  if (!v && process.env.NODE_ENV === 'production') throw new Error('APP_SECRET is required when NODE_ENV=production');
  return v || randomBytes(32).toString('hex'); // development: a new secret per start
}

export function loadConfig(overrides: Record<string, string> = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, overrides);
  try {
    return {
      port: int('PORT', 3000),
      dbPath: process.env.DB_PATH || 'data/prototype.db',
      // Cookies only over HTTPS. On by default in production (NODE_ENV=production); SECURE_COOKIES=0 turns it off.
      secureCookies: process.env.SECURE_COOKIES === '1' || (process.env.NODE_ENV === 'production' && process.env.SECURE_COOKIES !== '0'),
      production: process.env.NODE_ENV === 'production',
      // Public address of the site, used in links inside emails (no trailing slash).
      appUrl: (process.env.APP_URL || `http://localhost:${int('PORT', 3000)}`).replace(/\/+$/, ''),
      // Signs password-reset links. Must be set (long and random) in production, or links break on every restart.
      appSecret: appSecret(),
      // Behind a hosting proxy every request comes from the proxy; then the client IP is read from X-Forwarded-For.
      trustProxy: process.env.TRUST_PROXY === '1',
      mail: {
        provider: (process.env.MAIL_PROVIDER || 'log').toLowerCase(),
        from: process.env.MAIL_FROM || '',
        resendKey: process.env.RESEND_API_KEY || '',
      },
      ai: {
        provider: (process.env.AI_PROVIDER || 'mock').toLowerCase(),
        models: tierModels(),
        prices: tierPrices(),
        anthropicKey: process.env.ANTHROPIC_API_KEY || '',
        // How hard the model thinks (low|medium|high|xhigh|max). Empty = the model's own default.
        effort: effort(),
        // USD per web search (Anthropic: $10 per 1,000). Only used when token prices are set.
        pricePerWebSearch: optNum('AI_PRICE_PER_WEB_SEARCH') ?? 0.01,
        timeoutMs: int('AI_TIMEOUT_MS', 300_000),
      },
      research: {
        // Web research before the analysis, so claims can cite real sources. Needs a provider with web search.
        enabled: process.env.RESEARCH_ENABLED !== '0',
        maxSearches: int('RESEARCH_MAX_SEARCHES', 5),
        maxOutputTokens: int('MAX_OUTPUT_TOKENS_PER_RESEARCH', 8000),
      },
      limits: {
        freeAnalysesPerMonth: int('FREE_ANALYSES_PER_MONTH', 3),
        // The model's thinking counts toward this limit too, so it is much larger than the JSON itself.
        maxOutputTokensPerAnalysis: int('MAX_OUTPUT_TOKENS_PER_ANALYSIS', 16000),
        maxInputCharsPerIdea: int('MAX_INPUT_CHARS_PER_IDEA', 6000),
        globalDailyTokenLimit: int('GLOBAL_DAILY_TOKEN_LIMIT', 500_000),
        maxRequestsPerMinute: int('MAX_REQUESTS_PER_MINUTE', 120),
        maxConcurrentAnalysesPerUser: 1,
      },
    };
  } finally {
    // restore env so tests can create differently-configured apps
    for (const k of Object.keys(overrides)) {
      if (k in saved) process.env[k] = saved[k]; else delete process.env[k];
    }
  }
}
