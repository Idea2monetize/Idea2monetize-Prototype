import type { Db } from '../../db/index.ts';
import { newId, nowIso, tx } from '../../db/index.ts';
import { notFound, badRequest } from '../../http/errors.ts';
import type { Config } from '../../config.ts';
import type { IdeasService, Idea } from '../ideas/service.ts';
import type { UsageService } from '../usage/service.ts';
import { AiGateway, GatewayError, newBudget } from '../ai/gateway.ts';
import { toLocale, type Locale } from '../i18n/index.ts';
import { buildPrompt, buildResearchPrompt, PROMPT_VERSION } from './prompt.ts';
import { validateAnalysis, ANALYSIS_JSON_SCHEMA, type AnalysisResult, type Source } from './schema.ts';
import type { ValidationService, EvidenceItem } from '../validation/service.ts';
import { monthWindow } from '../usage/service.ts';

/** Stored inside idea_snapshot (JSON) when an analysis is an update with the founder's evidence. No extra column (rule G2). */
export interface EvidenceUpdate { free: boolean; previousAnalysisId: string; evidence: EvidenceItem[] }
type Snapshot = Idea & { evidenceUpdate?: EvidenceUpdate };

const MAX_NOTES_CHARS = 12_000;

export interface AnalysisDto {
  id: string; ideaId: string; status: string; outputLanguage: string; ideaSnapshot: Idea | null;
  result: AnalysisResult | null; errorCode: string | null; creditCharged: number;
  provider: string | null; model: string | null; promptVersion: string | null;
  inputTokens: number; outputTokens: number; costEstimate: number | null; createdAt: string; completedAt: string | null;
  /** Scores of the previous completed analysis of the same idea, to show what changed. */
  previousScores?: { dimension: string; score: number }[] | null;
}
type Row = {
  id: string; idea_id: string; status: string; output_language: string; idea_snapshot: string; result: string | null;
  error_code: string | null; credit_charged: number; provider: string | null; model: string | null; prompt_version: string | null;
  input_tokens: number; output_tokens: number; cost_estimate: number | null; created_at: string; completed_at: string | null;
};
const toDto = (r: Row, withDetail: boolean): AnalysisDto => ({
  id: r.id, ideaId: r.idea_id, status: r.status, outputLanguage: r.output_language,
  ideaSnapshot: withDetail ? (JSON.parse(r.idea_snapshot) as Idea) : null,
  result: withDetail && r.result ? (JSON.parse(r.result) as AnalysisResult) : null,
  errorCode: r.error_code, creditCharged: r.credit_charged, provider: r.provider, model: r.model, promptVersion: r.prompt_version,
  inputTokens: r.input_tokens, outputTokens: r.output_tokens, costEstimate: r.cost_estimate, createdAt: r.created_at, completedAt: r.completed_at,
});

/** In-process job runner (modular monolith). The job state lives in the database, so a separate worker can take over later. */
export class AnalysisService {
  db: Db;
  cfg: Config;
  ideas: IdeasService;
  usage: UsageService;
  gateway: AiGateway;
  validation: ValidationService | null;
  inflight = new Set<Promise<void>>();
  /** Called after an analysis completes; app.ts uses it to start the GO / NO GO decision, so one click gives one verdict. */
  onCompleted: ((userId: string, ideaId: string) => Promise<void> | void) | null = null;

  constructor(db: Db, cfg: Config, ideas: IdeasService, usage: UsageService, gateway: AiGateway, validation: ValidationService | null = null) {
    this.db = db; this.cfg = cfg; this.ideas = ideas; this.usage = usage; this.gateway = gateway; this.validation = validation;
  }

  /** One free evidence update per idea per calendar month (founder decision 2026-11-30). Failed updates do not count. */
  freeUpdateUsed(userId: string, ideaId: string, now = new Date()): boolean {
    const w = monthWindow(now);
    return !!this.db.prepare(
      `SELECT 1 FROM analyses WHERE user_id = ? AND idea_id = ? AND created_at >= ? AND created_at < ? AND status != 'failed'
       AND json_extract(idea_snapshot, '$.evidenceUpdate.free') = 1 LIMIT 1`,
    ).get(userId, ideaId, w.start, w.end);
  }

  /** Jobs that were queued/running when the process stopped cannot resume in the prototype: fail them and give the credit back. */
  recoverInterrupted(): number {
    const rows = this.db.prepare("SELECT id FROM analyses WHERE status IN ('queued','running')").all() as { id: string }[];
    for (const r of rows) {
      this.db.prepare("UPDATE analyses SET status='failed', error_code='interrupted', completed_at=? WHERE id=?").run(nowIso(), r.id);
      this.usage.refundCredit(r.id);
    }
    return rows.length;
  }

  /** Reservation: all checks and the insert happen in ONE write transaction, so parallel requests cannot bypass limits. */
  /**
   * mode "full": a new analysis (1 credit). mode "evidence": an update of the latest analysis with the founder's evidence;
   * the first one per idea per month is free, later ones cost a credit.
   */
  start(userId: string, ideaId: string, outputLanguage: unknown, mode: unknown = 'full'): AnalysisDto {
    const lang: Locale = toLocale(outputLanguage);
    const id = newId();
    tx(this.db, () => {
      const idea = this.ideas.get(userId, ideaId); // 404 if not the owner's
      let snapshot: Snapshot = idea;
      let charge = 1;
      if (mode === 'evidence') {
        const evidence = this.validation?.evidenceForAnalysis(userId, ideaId) ?? [];
        if (!evidence.length) throw badRequest('no_evidence');
        const prev = this.db.prepare("SELECT id FROM analyses WHERE idea_id = ? AND user_id = ? AND status = 'completed' ORDER BY created_at DESC LIMIT 1").get(ideaId, userId) as { id: string } | undefined;
        if (!prev) throw badRequest('no_analysis');
        const free = !this.freeUpdateUsed(userId, ideaId);
        charge = free ? 0 : 1;
        snapshot = { ...idea, evidenceUpdate: { free, previousAnalysisId: prev.id, evidence } };
      }
      this.usage.assertCanStartAnalysis(userId, new Date(), charge === 1);
      this.db
        .prepare(
          `INSERT INTO analyses (id, idea_id, user_id, status, output_language, idea_snapshot, credit_charged, provider, model, prompt_version, created_at)
           VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, ideaId, userId, lang, JSON.stringify(snapshot), charge, this.gateway.provider.name, this.gateway.modelFor('analysis'), PROMPT_VERSION, nowIso());
    });
    const job = this.run(id).finally(() => this.inflight.delete(job));
    this.inflight.add(job);
    return this.get(userId, id);
  }

  private async run(id: string): Promise<void> {
    const row = this.db.prepare('SELECT * FROM analyses WHERE id = ?').get(id) as Row & { user_id: string };
    const idea = JSON.parse(row.idea_snapshot) as Snapshot;
    const update = idea.evidenceUpdate;
    const lang = toLocale(row.output_language);
    this.db.prepare("UPDATE analyses SET status='running' WHERE id=?").run(id);
    const limits = this.cfg.limits;
    // An evidence update does not search the web again: it reuses the previous analysis and its sources.
    const doResearch = !update && this.cfg.research.enabled && this.gateway.canResearch;
    const budget = newBudget(row.user_id, id, limits.maxOutputTokensPerAnalysis + (doResearch ? this.cfg.research.maxOutputTokens : 0));
    try {
      // Step 1: web research. If it fails, the analysis still runs, without sources (every claim then "assumed").
      let sources: Source[] = [];
      let notes = '';
      let research: AnalysisResult['research'] = { status: 'off', searches: 0 };
      let previous: AnalysisResult | null = null;
      if (update) {
        const p = this.db.prepare('SELECT result FROM analyses WHERE id = ?').get(update.previousAnalysisId) as { result: string | null } | undefined;
        previous = p?.result ? (JSON.parse(p.result) as AnalysisResult) : null;
        sources = previous?.sources ?? [];
        research = previous?.research ?? research;
      }
      if (doResearch) {
        try {
          const p = buildResearchPrompt(idea);
          const r = await this.gateway.runResearch({ ...p, language: lang, maxOutputTokens: this.cfg.research.maxOutputTokens, maxSearches: this.cfg.research.maxSearches, budget });
          sources = r.sources.map((x, i) => ({ id: `S${i + 1}`, url: x.url, title: x.title }));
          notes = r.notes.slice(0, MAX_NOTES_CHARS);
          research = { status: 'done', searches: budget.webSearches };
        } catch (e) {
          if (e instanceof GatewayError && e.code === 'ai_capacity_reached') throw e;
          research = { status: 'failed', searches: budget.webSearches };
          console.error(JSON.stringify({ level: 'warn', msg: 'research_failed', id, code: e instanceof GatewayError ? e.code : 'internal_error' }));
        }
      }
      // Step 2: the structured analysis, constrained to the JSON schema and validated again by code.
      const evidence = update?.evidence ?? [];
      const { system, user } = buildPrompt(idea, lang, { notes, sources }, update ? { evidence, previous } : undefined);
      const result = await this.gateway.runStructured({
        task: 'analysis', system, user, language: lang, maxOutputTokens: limits.maxOutputTokensPerAnalysis, budget,
        jsonSchema: ANALYSIS_JSON_SCHEMA, validate: (raw) => validateAnalysis(raw, sources, evidence),
      });
      result.research = research;
      this.db
        .prepare("UPDATE analyses SET status='completed', result=?, input_tokens=?, output_tokens=?, cost_estimate=?, completed_at=? WHERE id=?")
        .run(JSON.stringify(result), budget.usedInput, budget.usedOutput, budget.cost, nowIso(), id);
      // awaited, so idle() (shutdown, tests) also waits for the decision; the analysis itself is already saved as completed
      try { await this.onCompleted?.(row.user_id, row.idea_id); } catch (e) {
        console.error(JSON.stringify({ level: 'warn', msg: 'after_analysis_failed', id, code: e instanceof Error ? e.message : 'unknown' }));
      }
    } catch (e) {
      const code = e instanceof GatewayError ? e.code : 'internal_error';
      if (!(e instanceof GatewayError)) console.error(JSON.stringify({ level: 'error', msg: 'analysis_failed', id }));
      this.db
        .prepare("UPDATE analyses SET status='failed', error_code=?, input_tokens=?, output_tokens=?, cost_estimate=?, completed_at=? WHERE id=?")
        .run(code, budget.usedInput, budget.usedOutput, budget.cost, nowIso(), id);
      this.usage.refundCredit(id); // every failure here is on our side
    }
  }

  get(userId: string, id: string): AnalysisDto {
    const r = this.db.prepare('SELECT * FROM analyses WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
    if (!r || !this.ideaVisible(userId, r.idea_id)) throw notFound();
    const prev = this.db.prepare("SELECT result FROM analyses WHERE idea_id = ? AND user_id = ? AND status = 'completed' AND created_at < ? ORDER BY created_at DESC LIMIT 1")
      .get(r.idea_id, userId, r.created_at) as { result: string } | undefined;
    const previousScores = prev ? ((JSON.parse(prev.result) as AnalysisResult).scores ?? []).map((s) => ({ dimension: s.dimension, score: s.score })) : null;
    return { ...toDto(r, true), previousScores };
  }

  listForIdea(userId: string, ideaId: string): AnalysisDto[] {
    this.ideas.get(userId, ideaId);
    const rows = this.db.prepare('SELECT * FROM analyses WHERE idea_id = ? AND user_id = ? ORDER BY created_at DESC').all(ideaId, userId) as Row[];
    return rows.map((r) => toDto(r, false));
  }

  private ideaVisible(userId: string, ideaId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(ideaId, userId);
  }

  async idle(): Promise<void> {
    await Promise.all([...this.inflight]);
  }
}
