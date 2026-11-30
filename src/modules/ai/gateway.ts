import type { AiProvider, AiRequest, Tier } from './types.ts';
import { ProviderError } from './types.ts';
import type { UsageService } from '../usage/service.ts';
import type { Locale } from '../i18n/index.ts';
import { HttpError } from '../../http/errors.ts';

export class GatewayError extends Error {
  code: 'provider_error' | 'invalid_output' | 'output_truncated' | 'ai_capacity_reached' | 'analysis_budget_exceeded';
  constructor(code: GatewayError['code']) {
    super(code);
    this.code = code;
  }
}

/** Per-analysis accounting. Retries count against the same budget. */
export interface RunBudget {
  userId: string;
  analysisId: string;
  maxOutputTokens: number; // total output tokens this analysis may use across all calls
  usedInput: number;
  usedOutput: number;
  cost: number | null;
}
export const newBudget = (userId: string, analysisId: string, maxOutputTokens: number): RunBudget => ({
  userId, analysisId, maxOutputTokens, usedInput: 0, usedOutput: 0, cost: null,
});

/** Which model tier each task runs on. Unknown tasks use "standard". New tasks are added here, not in callers. */
export const TASK_TIERS: Record<string, Tier> = { analysis: 'standard' };

/**
 * The only door to AI. Modules ask for a named task and get validated data back; they never see a provider,
 * a model name or a key. Budget is checked BEFORE each call and usage is recorded AFTER it.
 */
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

  async runStructured<T>(args: {
    task: string; system: string; user: string; language: Locale; maxOutputTokens: number;
    budget: RunBudget; validate: (raw: unknown) => T;
  }): Promise<T> {
    let user = args.user;
    const tier = this.tierFor(args.task);
    const model = this.modelFor(args.task);
    for (let attempt = 0; attempt < 2; attempt++) {
      // 1. check before spending
      if (args.budget.usedOutput + args.maxOutputTokens > args.budget.maxOutputTokens * 2) throw new GatewayError('analysis_budget_exceeded');
      const estimate = Math.ceil((args.system.length + user.length) / 4) + args.maxOutputTokens;
      try {
        this.usage.assertGlobalBudget(estimate);
      } catch (e) {
        if (e instanceof HttpError) {
          this.usage.record({ userId: args.budget.userId, analysisId: args.budget.analysisId, task: args.task, provider: this.provider.name, model, tier, inputTokens: 0, outputTokens: 0, outcome: 'blocked' });
          throw new GatewayError('ai_capacity_reached');
        }
        throw e;
      }
      // 2. call
      const req: AiRequest = { task: args.task, model, system: args.system, user, maxOutputTokens: args.maxOutputTokens, language: args.language };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      let text: string;
      let inTok: number;
      let outTok: number;
      let stop: string;
      try {
        const r = await this.provider.complete(req, ctl.signal);
        ({ text, inputTokens: inTok, outputTokens: outTok, stopReason: stop } = r);
      } catch (e) {
        this.usage.record({ userId: args.budget.userId, analysisId: args.budget.analysisId, task: args.task, provider: this.provider.name, model, tier, inputTokens: 0, outputTokens: 0, outcome: 'provider_error' });
        console.error(JSON.stringify({ level: 'error', msg: 'provider_error', task: args.task, detail: e instanceof ProviderError ? e.message : 'unknown' }));
        throw new GatewayError('provider_error');
      } finally {
        clearTimeout(timer);
      }
      // 2b. A cut-off answer cannot be trusted or repaired. Fail clearly (never parse partial JSON) and keep the real token usage.
      if (stop === 'truncated') {
        const cost = this.usage.record({ userId: args.budget.userId, analysisId: args.budget.analysisId, task: args.task, provider: this.provider.name, model, tier, inputTokens: inTok, outputTokens: outTok, outcome: 'truncated' });
        args.budget.usedInput += inTok;
        args.budget.usedOutput += outTok;
        if (cost !== null) args.budget.cost = (args.budget.cost ?? 0) + cost;
        throw new GatewayError('output_truncated');
      }
      // 3. validate the structured answer
      let value: T | null = null;
      let problem = '';
      try {
        value = args.validate(parseJson(text));
      } catch (e) {
        problem = e instanceof Error ? e.message : 'invalid';
      }
      const cost = this.usage.record({ userId: args.budget.userId, analysisId: args.budget.analysisId, task: args.task, provider: this.provider.name, model, tier, inputTokens: inTok, outputTokens: outTok, outcome: value ? 'ok' : 'invalid_output' });
      args.budget.usedInput += inTok;
      args.budget.usedOutput += outTok;
      if (cost !== null) args.budget.cost = (args.budget.cost ?? 0) + cost;
      if (value) return value;
      // one retry that tells the model what was wrong
      user = `${args.user}\n\nYour previous answer was rejected: ${problem}. Return ONLY the corrected JSON object.`;
    }
    throw new GatewayError('invalid_output');
  }
}

export function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(t.slice(start, end + 1));
}
