import { randomBytes } from 'node:crypto';
import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { badRequest, notFound, HttpError } from '../../http/errors.ts';
import { RateLimiter } from '../../http/ratelimit.ts';
import { toLocale } from '../i18n/index.ts';

/**
 * Shareable survey link: a check's interview questions become a public page anyone can answer without an account.
 * Answers are anonymous (no name, email or other personal data is asked) and appear under the check;
 * the next evidence update reads them. The founder can close the link at any time.
 */
export const MAX_SURVEY_QUESTIONS = 8;
export const MAX_QUESTION_CHARS = 300;
export const MAX_INTRO_CHARS = 400;
export const MAX_ANSWER_CHARS = 1000;
export const MAX_RESPONSES_PER_SURVEY = 300;
/** Answers per survey from one IP address per hour. Generous, because a class on school Wi-Fi shares one address. */
export const RESPONSES_PER_IP_PER_HOUR = 20;

export interface SurveyResponse { answers: string[]; createdAt: string }
export interface Survey {
  id: string; token: string; status: 'open' | 'closed'; language: string; intro: string; questions: string[];
  responseCount: number; responses: SurveyResponse[]; createdAt: string;
}
type SurveyRow = { id: string; check_id: string; user_id: string; token: string; language: string; intro: string; questions: string; status: string; created_at: string };

const strings = (s: string): string[] => { try { const v = JSON.parse(s); return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : []; } catch { return []; } };

/** The owner's view of a survey; `limit` = how many of the latest responses to include. */
export function surveyForCheck(db: Db, checkId: string, limit = 30): Survey | null {
  const r = db.prepare('SELECT * FROM surveys WHERE check_id = ?').get(checkId) as SurveyRow | undefined;
  if (!r) return null;
  const count = (db.prepare('SELECT COUNT(*) AS n FROM survey_responses WHERE survey_id = ?').get(r.id) as { n: number }).n;
  const rows = db.prepare('SELECT answers, created_at FROM survey_responses WHERE survey_id = ? ORDER BY created_at DESC LIMIT ?').all(r.id, limit) as { answers: string; created_at: string }[];
  return {
    id: r.id, token: r.token, status: r.status as Survey['status'], language: r.language, intro: r.intro, questions: strings(r.questions),
    responseCount: count, responses: rows.map((x) => ({ answers: strings(x.answers), createdAt: x.created_at })), createdAt: r.created_at,
  };
}

const cleanQuestions = (v: unknown): string[] => {
  if (!Array.isArray(v)) throw badRequest('invalid_field', { field: 'questions' });
  const qs = v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (qs.length === 0) throw badRequest('too_short', { field: 'questions', min: 1 });
  if (qs.length > MAX_SURVEY_QUESTIONS) throw badRequest('too_long', { field: 'questions', max: MAX_SURVEY_QUESTIONS });
  if (qs.some((q) => q.length > MAX_QUESTION_CHARS)) throw badRequest('too_long', { field: 'question', max: MAX_QUESTION_CHARS });
  return qs;
};

export class SurveyService {
  db: Db;
  private limiter = new RateLimiter(3_600_000);
  constructor(db: Db) {
    this.db = db;
  }

  /** The check, if it is the user's and its idea is not deleted. */
  private ownCheck(userId: string, checkId: string): { id: string; script: string; status: string } {
    const r = this.db.prepare('SELECT c.id, c.script, c.status FROM checks c JOIN ideas i ON i.id = c.idea_id WHERE c.id = ? AND c.user_id = ? AND i.deleted_at IS NULL').get(checkId, userId) as { id: string; script: string; status: string } | undefined;
    if (!r) throw notFound();
    return r;
  }

  /** Creates the survey of a check (questions default to the check's interview script). If it exists, returns it unchanged. */
  create(userId: string, checkId: string, body: Record<string, unknown>, locale: string): Survey {
    const c = this.ownCheck(userId, checkId);
    const existing = surveyForCheck(this.db, checkId);
    if (existing) return existing;
    const questions = cleanQuestions(body.questions ?? strings(c.script));
    const intro = typeof body.intro === 'string' ? body.intro.trim() : '';
    if (intro.length > MAX_INTRO_CHARS) throw badRequest('too_long', { field: 'intro', max: MAX_INTRO_CHARS });
    const language = toLocale(body.language ?? locale);
    this.db.prepare('INSERT INTO surveys (id, check_id, user_id, token, language, intro, questions, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, \'open\', ?)')
      .run(newId(), checkId, userId, randomBytes(12).toString('base64url'), language, intro, JSON.stringify(questions), nowIso());
    if (c.status === 'todo') this.db.prepare("UPDATE checks SET status = 'doing', updated_at = ? WHERE id = ?").run(nowIso(), checkId);
    return surveyForCheck(this.db, checkId)!;
  }

  /** Open or close the link. Closed links show "no longer accepting answers"; existing answers stay. */
  setStatus(userId: string, checkId: string, status: unknown): Survey {
    this.ownCheck(userId, checkId);
    if (status !== 'open' && status !== 'closed') throw badRequest('invalid_field', { field: 'status' });
    const r = this.db.prepare('UPDATE surveys SET status = ?, closed_at = ? WHERE check_id = ? AND user_id = ?').run(status, status === 'closed' ? nowIso() : null, checkId, userId);
    if (r.changes === 0) throw notFound();
    return surveyForCheck(this.db, checkId)!;
  }

  /** All responses, for the owner (the check list only carries the latest ones). */
  responses(userId: string, checkId: string): Survey {
    this.ownCheck(userId, checkId);
    const s = surveyForCheck(this.db, checkId, MAX_RESPONSES_PER_SURVEY);
    if (!s) throw notFound();
    return s;
  }

  private byToken(token: string): SurveyRow {
    const r = this.db.prepare('SELECT s.* FROM surveys s JOIN checks c ON c.id = s.check_id JOIN ideas i ON i.id = c.idea_id WHERE s.token = ? AND i.deleted_at IS NULL').get(token) as SurveyRow | undefined;
    if (!r) throw notFound();
    return r;
  }

  /** What a respondent sees. Nothing about the founder or the idea is included. */
  publicView(token: string): { language: string; intro: string; questions: string[]; open: boolean } {
    const r = this.byToken(token);
    const full = (this.db.prepare('SELECT COUNT(*) AS n FROM survey_responses WHERE survey_id = ?').get(r.id) as { n: number }).n >= MAX_RESPONSES_PER_SURVEY;
    return { language: r.language, intro: r.intro, questions: strings(r.questions), open: r.status === 'open' && !full };
  }

  /** Stores an anonymous answer. `website` is a hidden field: only bots fill it in, and they are told it worked. */
  respond(token: string, body: Record<string, unknown>, ip: string): void {
    const r = this.byToken(token);
    if (typeof body.website === 'string' && body.website !== '') return;
    if (r.status !== 'open') throw new HttpError(409, 'survey_closed');
    const questions = strings(r.questions);
    if (!Array.isArray(body.answers) || body.answers.length !== questions.length) throw badRequest('invalid_field', { field: 'answers' });
    const answers = body.answers.map((a) => (typeof a === 'string' ? a.trim() : ''));
    if (answers.every((a) => a === '')) throw badRequest('empty_answers');
    if (answers.some((a) => a.length > MAX_ANSWER_CHARS)) throw badRequest('too_long', { field: 'answer', max: MAX_ANSWER_CHARS });
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM survey_responses WHERE survey_id = ?').get(r.id) as { n: number }).n;
    if (n >= MAX_RESPONSES_PER_SURVEY) throw new HttpError(409, 'survey_closed');
    if (!this.limiter.hit(`${r.id}:${ip}`, RESPONSES_PER_IP_PER_HOUR)) throw new HttpError(429, 'rate_limited');
    this.db.prepare('INSERT INTO survey_responses (id, survey_id, answers, created_at) VALUES (?, ?, ?, ?)').run(newId(), r.id, JSON.stringify(answers), nowIso());
    // answers arriving means the check is being worked on
    // (updated_at is left alone: it measures the founder's own activity)
    this.db.prepare("UPDATE checks SET status = 'doing' WHERE id = ? AND status = 'todo'").run(r.check_id);
  }
}
