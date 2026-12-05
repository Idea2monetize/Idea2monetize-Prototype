import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { badRequest, notFound } from '../../http/errors.ts';

export interface Idea {
  id: string;
  title: string;
  description: string;
  problem: string;
  targetCustomer: string;
  revenueModel: string;
  targetMarket: string;
  createdAt: string;
  updatedAt: string;
  analysisCount?: number;
  lastAnalysisAt?: string | null;
  checksDone?: number;
  checksTotal?: number;
  /** Short summary of the newest completed analysis (dashboard cards). */
  latest?: IdeaLatest | null;
  watching?: boolean;
}
export interface IdeaLatest {
  analysisId: string;
  grade: string;
  confidence: string;
  summary: string;
  scores: { dimension: string; score: number }[];
  average: number;
  createdAt: string;
  /** GO / GO IF / NO GO from the business plan of this analysis, once it is written */
  verdict: string | null;
  deciding: boolean;
}
export interface IdeaInput {
  title: string;
  description: string;
  problem: string;
  targetCustomer: string;
  revenueModel: string;
  targetMarket: string;
}

type Row = {
  id: string; title: string; description: string; problem: string; target_customer: string;
  revenue_model: string; target_market: string; created_at: string; updated_at: string;
  analysis_count?: number; last_analysis_at?: string | null; checks_done?: number; checks_total?: number;
  latest_id?: string | null; latest_result?: string | null; latest_at?: string | null; watching?: number; latest_verdict?: string | null; latest_plan_status?: string | null;
};

function latestFrom(r: Row): IdeaLatest | null {
  if (!r.latest_id || !r.latest_result) return null;
  try {
    const x = JSON.parse(r.latest_result) as { summary?: string; confidence?: string; assessment?: { grade?: string }; scores?: { dimension: string; score: number }[] };
    const scores = Array.isArray(x.scores) ? x.scores.map((s) => ({ dimension: String(s.dimension), score: Number(s.score) })) : [];
    const average = scores.length ? Math.round((scores.reduce((a, s) => a + s.score, 0) / scores.length) * 10) / 10 : 0;
    return { analysisId: r.latest_id, grade: String(x.assessment?.grade ?? ''), confidence: String(x.confidence ?? ''), summary: String(x.summary ?? '').slice(0, 400), scores, average, createdAt: r.latest_at ?? '',
      verdict: r.latest_verdict ?? null, deciding: r.latest_plan_status === 'running' };
  } catch {
    return null;
  }
}
const toIdea = (r: Row): Idea => ({
  id: r.id, title: r.title, description: r.description, problem: r.problem,
  targetCustomer: r.target_customer, revenueModel: r.revenue_model, targetMarket: r.target_market,
  createdAt: r.created_at, updatedAt: r.updated_at,
  ...(r.analysis_count !== undefined ? { analysisCount: r.analysis_count, lastAnalysisAt: r.last_analysis_at ?? null, checksDone: r.checks_done ?? 0, checksTotal: r.checks_total ?? 0, latest: latestFrom(r), watching: !!r.watching } : {}),
});

export function parseIdeaInput(body: Record<string, unknown>, maxDescription: number): IdeaInput {
  const text = (key: string, max: number, min = 0, required = false): string => {
    const v = body[key];
    if (v === undefined || v === null) {
      if (required) throw badRequest('missing_field', { field: key });
      return '';
    }
    if (typeof v !== 'string') throw badRequest('invalid_field', { field: key });
    const t = v.trim();
    if (t.length < min) throw badRequest('too_short', { field: key, min });
    if (t.length > max) throw badRequest('too_long', { field: key, max });
    return t;
  };
  return {
    title: text('title', 120, 3, true),
    description: text('description', maxDescription, 15, true),
    problem: text('problem', 1000),
    targetCustomer: text('targetCustomer', 500),
    revenueModel: text('revenueModel', 1000),
    targetMarket: text('targetMarket', 200),
  };
}

export class IdeasService {
  db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  create(userId: string, input: IdeaInput): Idea {
    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO ideas (id, user_id, title, description, problem, target_customer, revenue_model, target_market, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, userId, input.title, input.description, input.problem, input.targetCustomer, input.revenueModel, input.targetMarket, now, now);
    return this.get(userId, id);
  }

  /** Every query is scoped by user_id: a user can never read another user's idea (404, not 403, to avoid confirming existence). */
  get(userId: string, id: string): Idea {
    const r = this.db.prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as Row | undefined;
    if (!r) throw notFound();
    return toIdea(r);
  }

  list(userId: string): Idea[] {
    const rows = this.db
      .prepare(
        `SELECT i.*, (SELECT COUNT(*) FROM analyses a WHERE a.idea_id = i.id) AS analysis_count,
                (SELECT MAX(a.created_at) FROM analyses a WHERE a.idea_id = i.id) AS last_analysis_at,
                (SELECT COUNT(*) FROM checks c WHERE c.idea_id = i.id AND c.status = 'done') AS checks_done,
                (SELECT COUNT(*) FROM checks c WHERE c.idea_id = i.id AND c.status != 'dropped') AS checks_total,
                l.id AS latest_id, l.result AS latest_result, l.created_at AS latest_at,
                p.status AS latest_plan_status, CASE WHEN p.status = 'completed' THEN json_extract(p.result, '$.decision.verdict') END AS latest_verdict,
                EXISTS (SELECT 1 FROM market_watches w WHERE w.idea_id = i.id) AS watching
         FROM ideas i
         LEFT JOIN analyses l ON l.id = (SELECT a.id FROM analyses a WHERE a.idea_id = i.id AND a.status = 'completed' AND a.result IS NOT NULL ORDER BY a.created_at DESC LIMIT 1)
         LEFT JOIN business_plans p ON p.analysis_id = l.id WHERE i.user_id = ? AND i.deleted_at IS NULL ORDER BY i.updated_at DESC`,
      )
      .all(userId) as Row[];
    return rows.map(toIdea);
  }

  update(userId: string, id: string, input: IdeaInput): Idea {
    this.get(userId, id);
    this.db
      .prepare(
        `UPDATE ideas SET title=?, description=?, problem=?, target_customer=?, revenue_model=?, target_market=?, updated_at=? WHERE id=? AND user_id=?`,
      )
      .run(input.title, input.description, input.problem, input.targetCustomer, input.revenueModel, input.targetMarket, nowIso(), id, userId);
    return this.get(userId, id);
  }

  /** Soft delete: analysis history is kept for audit but hidden from the user. */
  remove(userId: string, id: string): void {
    this.get(userId, id);
    this.db.prepare('UPDATE ideas SET deleted_at = ? WHERE id = ? AND user_id = ?').run(nowIso(), id, userId);
  }
}
