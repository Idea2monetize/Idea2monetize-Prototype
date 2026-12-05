import type { Db } from '../../db/index.ts';
import { newId, nowIso, tx } from '../../db/index.ts';
import { HttpError } from '../../http/errors.ts';
import type { IdentityService } from '../identity/service.ts';

/**
 * The user's own data as a whole: download it, or delete the account with everything in it.
 * This is the one module that reads across all tables, because these two rights cover all of them (KVKK / GDPR).
 */
export class AccountService {
  db: Db;
  identity: IdentityService;
  constructor(db: Db, identity: IdentityService) {
    this.db = db;
    this.identity = identity;
  }

  /** Everything stored about the user, as plain JSON. Password hash and session tokens are left out. */
  export(userId: string): Record<string, unknown> {
    const all = (sql: string) => this.db.prepare(sql).all(userId) as Record<string, unknown>[];
    const json = (v: unknown) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };
    const user = this.db.prepare('SELECT id, email, locale, created_at FROM users WHERE id = ?').get(userId);
    return {
      exportedAt: nowIso(),
      account: user,
      ideas: all('SELECT id, title, description, problem, target_customer, revenue_model, target_market, created_at, updated_at, deleted_at FROM ideas WHERE user_id = ? ORDER BY created_at'),
      analyses: all('SELECT id, idea_id, status, output_language, idea_snapshot, result, error_code, model, created_at, completed_at FROM analyses WHERE user_id = ? ORDER BY created_at')
        .map((a) => ({ ...a, idea_snapshot: json(a.idea_snapshot), result: json(a.result) })),
      checks: all('SELECT id, idea_id, analysis_id, position, question, method, action, script, status, outcome, created_at, updated_at, completed_at FROM checks WHERE user_id = ? ORDER BY idea_id, position')
        .map((c) => ({ ...c, script: json(c.script) })),
      evidence: all('SELECT id, check_id, note, created_at FROM evidence WHERE user_id = ? ORDER BY created_at'),
      surveys: all('SELECT id, check_id, language, intro, questions, status, created_at, closed_at FROM surveys WHERE user_id = ? ORDER BY created_at')
        .map((s) => ({ ...s, questions: json(s.questions), responses: (this.db.prepare('SELECT answers, created_at FROM survey_responses WHERE survey_id = ? ORDER BY created_at').all(s.id as string) as Record<string, unknown>[]).map((r) => ({ ...r, answers: json(r.answers) })) })),
      landingPages: all('SELECT id, check_id, language, content, status, views, clicks, created_at, closed_at FROM landing_pages WHERE user_id = ? ORDER BY created_at')
        .map((l) => ({ ...l, content: json(l.content), signups: this.db.prepare('SELECT email, consent_at, created_at FROM landing_signups WHERE page_id = ? ORDER BY created_at').all(l.id as string) })),
      marketWatch: all('SELECT idea_id, language, email, next_run_at, created_at FROM market_watches WHERE user_id = ?'),
      marketWatchReports: all('SELECT id, idea_id, status, language, result, error_code, created_at FROM watch_reports WHERE user_id = ? ORDER BY created_at')
        .map((r) => ({ ...r, result: json(r.result) })),
      customerPlans: all('SELECT id, analysis_id, status, language, result, error_code, created_at, completed_at FROM customer_plans WHERE user_id = ? ORDER BY created_at')
        .map((r) => ({ ...r, result: json(r.result) })),
      businessPlans: all('SELECT id, analysis_id, status, language, result, error_code, created_at, completed_at FROM business_plans WHERE user_id = ? ORDER BY created_at')
        .map((r) => ({ ...r, result: json(r.result) })),
      investorGrills: all('SELECT id, idea_id, analysis_id, language, status, turns, result, created_at, finished_at FROM grill_sessions WHERE user_id = ? ORDER BY created_at')
        .map((r) => ({ ...r, turns: json(r.turns), result: json(r.result) })),
      pivotIdeas: all('SELECT id, idea_id, analysis_id, language, status, result, error_code, created_at, completed_at FROM pivot_sets WHERE user_id = ? ORDER BY created_at')
        .map((r) => ({ ...r, result: json(r.result) })),
      proWaitingList: all('SELECT source, created_at FROM pro_interest WHERE user_id = ?'),
      costProfitNumbers: all('SELECT idea_id, inputs, updated_at FROM idea_numbers WHERE user_id = ?').map((r) => ({ ...r, inputs: json(r.inputs) })),
      sharedLinks: all('SELECT analysis_id, created_at, revoked_at, views, last_viewed_at FROM report_shares WHERE user_id = ? ORDER BY created_at'),
      activity: all('SELECT action, created_at FROM audit_log WHERE user_id = ? ORDER BY created_at'),
    };
  }

  /**
   * Permanently deletes the account and all its data (ideas, analyses, checks, evidence, surveys and their answers, landing pages and their sign-ups, market watch, plans, business plans, investor grills, pivot ideas, the Pro waiting list, sessions, activity).
   * AI usage rows are kept for cost accounting, but are no longer linked to the person (user_id becomes "deleted").
   */
  async delete(userId: string, password: unknown): Promise<void> {
    await this.identity.checkPassword(userId, password);
    const running = this.db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE user_id = ? AND status IN ('queued','running')").get(userId) as { n: number };
    if (running.n > 0) throw new HttpError(409, 'analysis_in_progress');
    const planRunning = this.db.prepare("SELECT (SELECT COUNT(*) FROM customer_plans WHERE user_id = ?1 AND status = 'running') + (SELECT COUNT(*) FROM pivot_sets WHERE user_id = ?1 AND status = 'running') + (SELECT COUNT(*) FROM business_plans WHERE user_id = ?1 AND status = 'running') AS n").get(userId) as { n: number };
    if (planRunning.n > 0) throw new HttpError(409, 'analysis_in_progress');
    tx(this.db, () => {
      this.db.prepare("UPDATE usage_events SET user_id = 'deleted' WHERE user_id = ?").run(userId);
      this.db.prepare('DELETE FROM audit_log WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId); // the rest goes by ON DELETE CASCADE
      this.db.prepare('INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, NULL, ?, ?)').run(newId(), 'account_deleted', nowIso());
    });
  }
}
