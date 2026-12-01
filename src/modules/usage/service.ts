import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { HttpError } from '../../http/errors.ts';
import type { Config, Tier } from '../../config.ts';

/**
 * Usage and cost-control foundations (PRD sections 5 and 6, provisional).
 * Enforced on the server only; the browser never sends limits or model names.
 *  - per-user monthly credits (1 credit = 1 new full analysis, 1 investor grill or 1 set of pivot ideas)
 *  - one running analysis per user
 *  - global daily token limit (kill switch for platform spend)
 *  - every AI call recorded in usage_events
 */
export function monthWindow(now: Date): { start: string; end: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}
const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();

export interface UsageSummary {
  plan: 'free';
  creditsLimit: number;
  creditsUsed: number;
  creditsRemaining: number;
  resetsAt: string;
}

export class UsageService {
  db: Db;
  cfg: Config;
  constructor(db: Db, cfg: Config) {
    this.db = db;
    this.cfg = cfg;
  }

  creditsUsed(userId: string, now = new Date()): number {
    const w = monthWindow(now);
    // analyses, investor grills and pivot sets share the same monthly credits
    const r = this.db
      .prepare(
        `SELECT (SELECT COALESCE(SUM(credit_charged), 0) FROM analyses WHERE user_id = ?1 AND created_at >= ?2 AND created_at < ?3)
              + (SELECT COALESCE(SUM(credit_charged), 0) FROM grill_sessions WHERE user_id = ?1 AND created_at >= ?2 AND created_at < ?3)
              + (SELECT COALESCE(SUM(credit_charged), 0) FROM pivot_sets WHERE user_id = ?1 AND created_at >= ?2 AND created_at < ?3) AS n`,
      )
      .get(userId, w.start, w.end) as { n: number };
    return r.n;
  }

  summary(userId: string, now = new Date()): UsageSummary {
    const used = this.creditsUsed(userId, now);
    const limit = this.cfg.limits.freeAnalysesPerMonth;
    return { plan: 'free', creditsLimit: limit, creditsUsed: used, creditsRemaining: Math.max(0, limit - used), resetsAt: monthWindow(now).end };
  }

  tokensUsedToday(now = new Date()): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS n FROM usage_events WHERE created_at >= ?')
      .get(dayStart(now)) as { n: number };
    return r.n;
  }

  /** Call inside the same transaction that inserts the analysis row, so parallel requests cannot double-spend. */
  assertCanStartAnalysis(userId: string, now = new Date(), chargesCredit = true): void {
    const running = this.db
      .prepare("SELECT COUNT(*) AS n FROM analyses WHERE user_id = ? AND status IN ('queued','running')")
      .get(userId) as { n: number };
    if (running.n >= this.cfg.limits.maxConcurrentAnalysesPerUser) throw new HttpError(409, 'analysis_in_progress');
    if (chargesCredit && this.creditsUsed(userId, now) >= this.cfg.limits.freeAnalysesPerMonth) throw new HttpError(429, 'monthly_limit_reached');
    this.assertGlobalBudget(0, now);
  }

  assertGlobalBudget(estimatedTokens: number, now = new Date()): void {
    if (this.tokensUsedToday(now) + estimatedTokens > this.cfg.limits.globalDailyTokenLimit) {
      throw new HttpError(503, 'ai_capacity_reached');
    }
  }

  /** Throws 429 when the user has no credit left this month. Call inside the transaction that inserts the charged row. */
  assertCredit(userId: string, now = new Date()): void {
    if (this.creditsUsed(userId, now) >= this.cfg.limits.freeAnalysesPerMonth) throw new HttpError(429, 'monthly_limit_reached');
    this.assertGlobalBudget(0, now);
  }

  /** Give the credit back when the failure was ours (provider down, invalid output, shutdown). */
  refundCredit(analysisId: string): void {
    this.db.prepare('UPDATE analyses SET credit_charged = 0 WHERE id = ?').run(analysisId);
  }

  /**
   * Cost uses the price of the tier the call ran on, plus the per-search price for web searches.
   * Unknown token price => null (cost unknown, never invented).
   */
  estimateCost(inputTokens: number, outputTokens: number, tier: Tier = 'standard', webSearches = 0): number | null {
    const p = this.cfg.ai.prices[tier];
    if (!p) return null;
    return (inputTokens * p.inputPerMTok + outputTokens * p.outputPerMTok) / 1_000_000 + webSearches * this.cfg.ai.pricePerWebSearch;
  }

  record(e: {
    userId: string; analysisId: string | null; task: string; provider: string; model: string;
    inputTokens: number; outputTokens: number; outcome: 'ok' | 'invalid_output' | 'provider_error' | 'blocked' | 'truncated' | 'refused';
    tier?: Tier; webSearches?: number;
  }): number | null {
    // Web searches have no column of their own (no migration, rule G2); their price is included in cost_estimate.
    const cost = this.estimateCost(e.inputTokens, e.outputTokens, e.tier, e.webSearches ?? 0);
    this.db
      .prepare(
        `INSERT INTO usage_events (id, user_id, analysis_id, task, provider, model, input_tokens, output_tokens, cost_estimate, outcome, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId(), e.userId, e.analysisId, e.task, e.provider, e.model, e.inputTokens, e.outputTokens, cost, e.outcome, nowIso());
    return cost;
  }
}
