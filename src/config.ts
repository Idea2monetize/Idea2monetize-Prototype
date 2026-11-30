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

export function loadConfig(overrides: Record<string, string> = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, overrides);
  try {
    return {
      port: int('PORT', 3000),
      dbPath: process.env.DB_PATH || 'data/prototype.db',
      secureCookies: process.env.SECURE_COOKIES === '1',
      ai: {
        provider: (process.env.AI_PROVIDER || 'mock').toLowerCase(),
        models: tierModels(),
        prices: tierPrices(),
        anthropicKey: process.env.ANTHROPIC_API_KEY || '',
        timeoutMs: int('AI_TIMEOUT_MS', 120_000),
      },
      limits: {
        freeAnalysesPerMonth: int('FREE_ANALYSES_PER_MONTH', 3),
        maxOutputTokensPerAnalysis: int('MAX_OUTPUT_TOKENS_PER_ANALYSIS', 4000),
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
