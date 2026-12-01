import type { Db } from '../../db/index.ts';
import { newId, nowIso, tx } from '../../db/index.ts';
import { badRequest, notFound, HttpError } from '../../http/errors.ts';
import type { IdeasService } from '../ideas/service.ts';
import { surveyForCheck, type Survey } from './surveys.ts';
import { landingForCheck, type LandingPage } from './landing.ts';

/**
 * Validation tracker: the "questions to validate" of an analysis become checks the founder works through,
 * recording what they learned (evidence). Evidence feeds the next analysis, where it can make claims "verified".
 * Every query is scoped to the owner, like ideas.
 */
export const METHODS = ['interview', 'survey', 'landing_page', 'research', 'other'] as const;
export const STATUSES = ['todo', 'doing', 'done', 'dropped'] as const;
export const OUTCOMES = ['supports', 'contradicts', 'mixed'] as const;
export type Method = (typeof METHODS)[number];
export const MAX_CHECKS_PER_IDEA = 20;
export const MAX_EVIDENCE_PER_CHECK = 30;
export const MAX_NOTE_CHARS = 2000;

export interface PlanItem { question: string; method: Method; action: string; script: string[] }
export interface Evidence { id: string; note: string; createdAt: string }
export interface Check {
  id: string; ideaId: string; analysisId: string | null; question: string; method: Method; action: string; script: string[];
  status: (typeof STATUSES)[number]; outcome: (typeof OUTCOMES)[number] | null;
  createdAt: string; updatedAt: string; completedAt: string | null; evidence: Evidence[];
  /** The shareable survey of this check, with its latest answers (null when none was created). */
  survey: Survey | null;
  /** The landing-page test of this check, with its numbers (null when none was created). */
  landing: LandingPage | null;
}
/** What the next analysis receives: one entry per check that has evidence, labelled E1, E2... */
export interface EvidenceItem {
  id: string; question: string; outcome: string | null; notes: string[];
  /** Anonymous survey answers, grouped by question (the latest SURVEY_ANSWERS_FOR_AI responses, each shortened). */
  survey?: { responses: number; questions: { question: string; answers: string[] }[] };
  /** Landing-page test numbers (counts only; the emails are never sent to the AI). */
  landing?: { views: number; clicks: number; signups: number; headline: string; price: string };
}
/** How many survey responses (latest first) and how many characters per answer the AI reads. */
export const SURVEY_ANSWERS_FOR_AI = 40;
export const SURVEY_ANSWER_CHARS_FOR_AI = 300;

type CheckRow = {
  id: string; idea_id: string; analysis_id: string | null; question: string; method: string; action: string; script: string;
  status: string; outcome: string | null; created_at: string; updated_at: string; completed_at: string | null;
};
const parseScript = (s: string): string[] => { try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const toCheck = (r: CheckRow, evidence: Evidence[], survey: Survey | null, landing: LandingPage | null): Check => ({
  id: r.id, ideaId: r.idea_id, analysisId: r.analysis_id, question: r.question, method: r.method as Method, action: r.action, script: parseScript(r.script),
  status: r.status as Check['status'], outcome: r.outcome as Check['outcome'], createdAt: r.created_at, updatedAt: r.updated_at, completedAt: r.completed_at, evidence, survey, landing,
});
const isOneOf = <T extends readonly string[]>(v: unknown, list: T): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);
const norm = (q: string) => q.trim().toLowerCase().replace(/\s+/g, ' ');

export class ValidationService {
  db: Db;
  ideas: IdeasService;
  constructor(db: Db, ideas: IdeasService) {
    this.db = db; this.ideas = ideas;
  }

  list(userId: string, ideaId: string): Check[] {
    this.ideas.get(userId, ideaId); // 404 unless the owner's, not deleted
    const rows = this.db.prepare('SELECT * FROM checks WHERE idea_id = ? AND user_id = ? ORDER BY position').all(ideaId, userId) as CheckRow[];
    const ev = this.db.prepare('SELECT e.id, e.check_id, e.note, e.created_at FROM evidence e JOIN checks c ON c.id = e.check_id WHERE c.idea_id = ? AND e.user_id = ? ORDER BY e.created_at')
      .all(ideaId, userId) as { id: string; check_id: string; note: string; created_at: string }[];
    return rows.map((r) => toCheck(r, ev.filter((e) => e.check_id === r.id).map((e) => ({ id: e.id, note: e.note, createdAt: e.created_at })), surveyForCheck(this.db, r.id), landingForCheck(this.db, r.id, 20)));
  }

  /** A check of the user's, on an idea that is still visible; 404 otherwise. */
  private ownCheck(userId: string, checkId: string): CheckRow {
    const r = this.db.prepare('SELECT c.* FROM checks c JOIN ideas i ON i.id = c.idea_id WHERE c.id = ? AND c.user_id = ? AND i.deleted_at IS NULL').get(checkId, userId) as CheckRow | undefined;
    if (!r) throw notFound();
    return r;
  }
  private getOne(userId: string, checkId: string): Check {
    const r = this.ownCheck(userId, checkId);
    return this.list(userId, r.idea_id).find((c) => c.id === checkId)!;
  }

  private insert(userId: string, ideaId: string, analysisId: string | null, items: PlanItem[]): void {
    const existing = this.db.prepare('SELECT question FROM checks WHERE idea_id = ? AND user_id = ?').all(ideaId, userId) as { question: string }[];
    const seen = new Set(existing.map((e) => norm(e.question)));
    let pos = (this.db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM checks WHERE idea_id = ?').get(ideaId) as { p: number }).p;
    let count = existing.length;
    const now = nowIso();
    const ins = this.db.prepare('INSERT INTO checks (id, idea_id, user_id, analysis_id, position, question, method, action, script, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'todo\', ?, ?)');
    for (const it of items) {
      if (seen.has(norm(it.question))) continue;
      if (count >= MAX_CHECKS_PER_IDEA) throw new HttpError(409, 'too_many_checks');
      ins.run(newId(), ideaId, userId, analysisId, ++pos, it.question, it.method, it.action, JSON.stringify(it.script), now, now);
      seen.add(norm(it.question));
      count++;
    }
  }

  /** Turn the validation plan of the idea's latest completed analysis into checks. Questions already present are skipped. */
  createFromAnalysis(userId: string, ideaId: string): Check[] {
    this.ideas.get(userId, ideaId);
    const row = this.db.prepare("SELECT id, result FROM analyses WHERE idea_id = ? AND user_id = ? AND status = 'completed' ORDER BY created_at DESC LIMIT 1").get(ideaId, userId) as { id: string; result: string } | undefined;
    if (!row) throw badRequest('no_analysis');
    const r = JSON.parse(row.result) as { validationPlan?: PlanItem[]; questionsToValidate?: string[] };
    // analyses made before validation plans existed only have the questions
    const plan: PlanItem[] = r.validationPlan?.length ? r.validationPlan : (r.questionsToValidate ?? []).map((question) => ({ question, method: 'other' as Method, action: '', script: [] }));
    tx(this.db, () => this.insert(userId, ideaId, row.id, plan));
    return this.list(userId, ideaId);
  }

  /** A check the founder adds themselves. */
  add(userId: string, ideaId: string, body: Record<string, unknown>): Check[] {
    this.ideas.get(userId, ideaId);
    const q = typeof body.question === 'string' ? body.question.trim() : '';
    if (q.length < 5) throw badRequest('too_short', { field: 'question', min: 5 });
    if (q.length > 300) throw badRequest('too_long', { field: 'question', max: 300 });
    const method = isOneOf(body.method, METHODS) ? body.method : 'other';
    tx(this.db, () => this.insert(userId, ideaId, null, [{ question: q, method, action: '', script: [] }]));
    return this.list(userId, ideaId);
  }

  /** Change status and/or outcome. Setting an outcome marks the check done unless a status is given. */
  update(userId: string, checkId: string, body: Record<string, unknown>): Check {
    const r = this.ownCheck(userId, checkId);
    let status = r.status;
    let outcome = r.outcome;
    if (body.outcome !== undefined) {
      if (body.outcome !== null && !isOneOf(body.outcome, OUTCOMES)) throw badRequest('invalid_field', { field: 'outcome' });
      outcome = body.outcome as string | null;
      if (outcome && body.status === undefined) status = 'done';
    }
    if (body.status !== undefined) {
      if (!isOneOf(body.status, STATUSES)) throw badRequest('invalid_field', { field: 'status' });
      status = body.status;
    }
    const now = nowIso();
    const completed = status === 'done' ? (r.completed_at ?? now) : null;
    this.db.prepare('UPDATE checks SET status = ?, outcome = ?, completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(status, outcome, completed, now, checkId, userId);
    return this.getOne(userId, checkId);
  }

  addEvidence(userId: string, checkId: string, body: Record<string, unknown>): Check {
    const r = this.ownCheck(userId, checkId);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length < 3) throw badRequest('too_short', { field: 'note', min: 3 });
    if (note.length > MAX_NOTE_CHARS) throw badRequest('too_long', { field: 'note', max: MAX_NOTE_CHARS });
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE check_id = ?').get(checkId) as { n: number }).n;
    if (n >= MAX_EVIDENCE_PER_CHECK) throw new HttpError(409, 'too_much_evidence');
    const now = nowIso();
    tx(this.db, () => {
      this.db.prepare('INSERT INTO evidence (id, check_id, user_id, note, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), checkId, userId, note, now);
      // logging evidence means the check is being worked on
      if (r.status === 'todo') this.db.prepare("UPDATE checks SET status = 'doing', updated_at = ? WHERE id = ?").run(now, checkId);
    });
    return this.getOne(userId, checkId);
  }

  removeEvidence(userId: string, evidenceId: string): Check {
    const e = this.db.prepare('SELECT e.check_id FROM evidence e JOIN checks c ON c.id = e.check_id JOIN ideas i ON i.id = c.idea_id WHERE e.id = ? AND e.user_id = ? AND i.deleted_at IS NULL').get(evidenceId, userId) as { check_id: string } | undefined;
    if (!e) throw notFound();
    this.db.prepare('DELETE FROM evidence WHERE id = ? AND user_id = ?').run(evidenceId, userId);
    return this.getOne(userId, e.check_id);
  }

  /** Evidence for the next analysis: checks that are not dropped and have notes, survey answers or landing-page visits, numbered E1, E2... */
  evidenceForAnalysis(userId: string, ideaId: string): EvidenceItem[] {
    return this.list(userId, ideaId)
      .filter((c) => c.status !== 'dropped' && (c.evidence.length > 0 || (c.survey?.responseCount ?? 0) > 0 || (c.landing?.views ?? 0) > 0))
      .map((c, i) => {
        const item: EvidenceItem = { id: `E${i + 1}`, question: c.question, outcome: c.outcome, notes: c.evidence.map((e) => e.note) };
        if (c.survey && c.survey.responseCount > 0) {
          const latest = surveyForCheck(this.db, c.id, SURVEY_ANSWERS_FOR_AI)!;
          const short = (a: string) => (a.length > SURVEY_ANSWER_CHARS_FOR_AI ? a.slice(0, SURVEY_ANSWER_CHARS_FOR_AI) + '…' : a);
          item.survey = {
            responses: c.survey.responseCount,
            questions: latest.questions.map((q, qi) => ({ question: q, answers: latest.responses.map((r) => short(r.answers[qi] ?? '')).filter(Boolean) })),
          };
        }
        if (c.landing && c.landing.views > 0) {
          const l = c.landing;
          item.landing = { views: l.views, clicks: l.clicks, signups: l.signupCount, headline: l.content.headline, price: l.content.price };
        }
        return item;
      });
  }
}
