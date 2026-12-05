import type { AiProvider, AiRequest, AiResponse, Tier, WebSource } from './types.ts';
import { ProviderError } from './types.ts';
import type { UsageService } from '../usage/service.ts';
import type { Locale } from '../i18n/index.ts';
import { HttpError } from '../../http/errors.ts';

export class GatewayError extends Error {
  code: 'provider_error' | 'invalid_output' | 'output_truncated' | 'refused' | 'ai_capacity_reached' | 'analysis_budget_exceeded';
  constructor(code: GatewayError['code']) {
    super(code);
    this.code = code;
  }
}

/** Per-analysis accounting. Retries and the research step count against the same budget. */
export interface RunBudget {
  userId: string;
  analysisId: string;
  maxOutputTokens: number; // total output tokens this analysis may use across all calls
  usedInput: number;
  usedOutput: number;
  webSearches: number;
  cost: number | null;
}
export const newBudget = (userId: string, analysisId: string, maxOutputTokens: number): RunBudget => ({
  userId, analysisId, maxOutputTokens, usedInput: 0, usedOutput: 0, webSearches: 0, cost: null,
});

/** Which model tier each task runs on. Unknown tasks use "standard". New tasks are added here, not in callers. */
export const TASK_TIERS: Record<string, Tier> = { analysis: 'standard', research: 'standard', 'market-watch': 'standard', 'customer-plan': 'standard', 'business-plan': 'standard', grill: 'standard', pivots: 'standard' };

/**
 * The only door to AI. Modules ask for a named task and get validated data back; they never see a provider,
 * a model name or a key. Budget is checked BEFORE each call and usage is recorded AFTER it.
 */
type Usage = Pick<AiResponse, 'inputTokens' | 'outputTokens' | 'webSearches'>;
type Outcome = Parameters<UsageService['record']>[0]['outcome'];

export class AiGateway {
  provider: AiProvider;
  usage: UsageService;
  timeoutMs: number;
  models: Partial<Record<Tier, string>>;
  constructor(provider: AiProvider, usage: UsageService, timeoutMs: number, models: Partial<Record<Tier, string>> = {}) {
    this.provider = provider;
    this.usage = usage;
    this.timeoutMs = timeoutMs;
    this.models = models;
  }

  tierFor(task: string): Tier {
    return TASK_TIERS[task] ?? 'standard';
  }
  /** Model name for a task: configured tier model, else the provider's default model. */
  modelFor(task: string): string {
    return this.models[this.tierFor(task)] || this.provider.model;
  }
  get canResearch(): boolean {
    return this.provider.supportsWebSearch === true;
  }

  /** One provider call with the budget check before it and usage recording after it. Throws GatewayError. */
  private async call(req: Omit<AiRequest, 'model'>, budget: RunBudget): Promise<AiResponse> {
    const model = this.modelFor(req.task);
    const rec = (r: Usage, outcome: Outcome) => this.account(req.task, budget, r, outcome);
    // 1. check before spending
    if (budget.usedOutput + req.maxOutputTokens > budget.maxOutputTokens * 2) throw new GatewayError('analysis_budget_exceeded');
    const estimate = Math.ceil((req.system.length + req.user.length) / 4) + req.maxOutputTokens;
    try {
      this.usage.assertGlobalBudget(estimate);
    } catch (e) {
      if (e instanceof HttpError) {
        rec({ inputTokens: 0, outputTokens: 0 }, 'blocked');
        throw new GatewayError('ai_capacity_reached');
      }
      throw e;
    }
    // 2. call
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let r: AiResponse;
    try {
      r = await this.provider.complete({ ...req, model }, ctl.signal);
    } catch (e) {
      rec({ inputTokens: 0, outputTokens: 0 }, 'provider_error');
      console.error(JSON.stringify({ level: 'error', msg: 'provider_error', task: req.task, detail: e instanceof ProviderError ? e.message : 'unknown' }));
      throw new GatewayError('provider_error');
    } finally {
      clearTimeout(timer);
    }
    // 3. A cut-off answer cannot be trusted or repaired, and a declined one has nothing to use. Keep the real usage.
    if (r.stopReason === 'truncated') { rec(r, 'truncated'); throw new GatewayError('output_truncated'); }
    if (r.stopReason === 'refused') { rec(r, 'refused'); throw new GatewayError('refused'); }
    return r;
  }

  async runStructured<T>(args: {
    task: string; system: string; user: string; language: Locale; maxOutputTokens: number;
    budget: RunBudget; validate: (raw: unknown) => T; jsonSchema?: Record<string, unknown>;
  }): Promise<T> {
    let user = args.user;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await this.call({ task: args.task, system: args.system, user, maxOutputTokens: args.maxOutputTokens, language: args.language, jsonSchema: args.jsonSchema }, args.budget);
      let value: T | null = null;
      let problem = '';
      try {
        value = args.validate(parseJson(r.text));
      } catch (e) {
        problem = e instanceof Error ? e.message : 'invalid';
      }
      this.account(args.task, args.budget, r, value ? 'ok' : 'invalid_output');
      if (value) return value;
      // one retry that tells the model what was wrong
      user = `${args.user}\n\nYour previous answer was rejected: ${problem}. Return ONLY the corrected JSON object.`;
    }
    throw new GatewayError('invalid_output');
  }

  /**
   * Web research: the provider searches the web and returns notes plus the pages it actually found.
   * Notes cite sources as [S1], [S2]... in the order of `sources`.
   */
  async runResearch(args: { system: string; user: string; language: Locale; maxOutputTokens: number; maxSearches: number; budget: RunBudget; task?: string }): Promise<{ notes: string; sources: WebSource[] }> {
    const task = args.task ?? 'research';
    const r = await this.call({ task, system: args.system, user: args.user, maxOutputTokens: args.maxOutputTokens, language: args.language, webSearch: { maxUses: args.maxSearches } }, args.budget);
    this.account(task, args.budget, r, 'ok');
    return { notes: r.text, sources: r.sources ?? [] };
  }

  /** Record one call in usage_events and add it to the analysis budget. */
  private account(task: string, budget: RunBudget, r: Usage, outcome: Outcome): void {
    const cost = this.usage.record({ userId: budget.userId, analysisId: budget.analysisId, task, provider: this.provider.name, model: this.modelFor(task), tier: this.tierFor(task), inputTokens: r.inputTokens, outputTokens: r.outputTokens, webSearches: r.webSearches ?? 0, outcome });
    budget.usedInput += r.inputTokens;
    budget.usedOutput += r.outputTokens;
    budget.webSearches += r.webSearches ?? 0;
    if (cost !== null) budget.cost = (budget.cost ?? 0) + cost;
  }
}

export function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(t.slice(start, end + 1));
}
