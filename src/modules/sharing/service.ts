import { randomBytes } from 'node:crypto';
import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { HttpError, notFound } from '../../http/errors.ts';
import type { AnalysisResult } from '../analysis/schema.ts';

/**
 * Share a finished analysis as a read-only link. The public view carries the idea and the analysis,
 * plus validation progress as counts only: never the founder's email, notes, survey answers or other ideas.
 * The owner can turn a link off; a turned-off link never works again (sharing again makes a new link).
 */
export interface Share { token: string; createdAt: string; views: number; lastViewedAt: string | null }
export interface PublicReport {
  idea: { title: string; description: string; problem: string; targetCustomer: string; revenueModel: string; targetMarket: string };
  outputLanguage: string;
  completedAt: string;
  /** Made by the offline stand-in AI: the page must say the content is sample text. */
  sample: boolean;
  /** How many evidence items the analysis was updated with (0 = first analysis). */
  evidenceUsed: number;
  result: AnalysisResult;
  validation: { checksDone: number; checksTotal: number; surveyAnswers: number; notes: number; landingSignups: number };
}

type ShareRow = { id: string; analysis_id: string; user_id: string; token: string; created_at: string; views: number; last_viewed_at: string | null };
const toShare = (r: ShareRow): Share => ({ token: r.token, createdAt: r.created_at, views: r.views, lastViewedAt: r.last_viewed_at });

export class SharingService {
  db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  /** The owner's completed analysis on a visible idea; 404 otherwise. */
  private ownAnalysis(userId: string, analysisId: string): { id: string; status: string } {
    const r = this.db.prepare('SELECT a.id, a.status FROM analyses a JOIN ideas i ON i.id = a.idea_id WHERE a.id = ? AND a.user_id = ? AND i.deleted_at IS NULL').get(analysisId, userId) as { id: string; status: string } | undefined;
    if (!r) throw notFound();
    return r;
  }

  private active(analysisId: string): ShareRow | undefined {
    return this.db.prepare('SELECT * FROM report_shares WHERE analysis_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get(analysisId) as ShareRow | undefined;
  }

  get(userId: string, analysisId: string): Share | null {
    this.ownAnalysis(userId, analysisId);
    const r = this.active(analysisId);
    return r ? toShare(r) : null;
  }

  /** Returns the active link, or makes one. Only finished analyses can be shared. */
  create(userId: string, analysisId: string): Share {
    const a = this.ownAnalysis(userId, analysisId);
    if (a.status !== 'completed') throw new HttpError(409, 'analysis_not_ready');
    const existing = this.active(analysisId);
    if (existing) return toShare(existing);
    this.db.prepare('INSERT INTO report_shares (id, analysis_id, user_id, token, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId(), analysisId, userId, randomBytes(12).toString('base64url'), nowIso());
    return toShare(this.active(analysisId)!);
  }

  /** Turns the link off for good. */
  revoke(userId: string, analysisId: string): void {
    this.ownAnalysis(userId, analysisId);
    this.db.prepare('UPDATE report_shares SET revoked_at = ? WHERE analysis_id = ? AND user_id = ? AND revoked_at IS NULL').run(nowIso(), analysisId, userId);
  }

  /** The public view. Counts a view unless the viewer is the owner. */
  view(token: string, viewerId: string | null): PublicReport {
    const r = this.db.prepare(`
      SELECT s.id AS share_id, s.user_id, a.idea_id, a.idea_snapshot, a.result, a.output_language, a.provider, a.completed_at
      FROM report_shares s JOIN analyses a ON a.id = s.analysis_id JOIN ideas i ON i.id = a.idea_id
      WHERE s.token = ? AND s.revoked_at IS NULL AND a.status = 'completed' AND i.deleted_at IS NULL`).get(token) as
      | { share_id: string; user_id: string; idea_id: string; idea_snapshot: string; result: string; output_language: string; provider: string | null; completed_at: string } | undefined;
    if (!r) throw notFound();
    if (viewerId !== r.user_id) this.db.prepare('UPDATE report_shares SET views = views + 1, last_viewed_at = ? WHERE id = ?').run(nowIso(), r.share_id);
    const snap = JSON.parse(r.idea_snapshot) as Record<string, unknown> & { evidenceUpdate?: { evidence?: unknown[] } };
    const str = (k: string) => (typeof snap[k] === 'string' ? (snap[k] as string) : '');
    const n = (sql: string) => (this.db.prepare(sql).get(r.idea_id) as { n: number }).n;
    return {
      // Only these idea fields are copied; the snapshot's evidence (notes, survey answers) is left out on purpose.
      idea: { title: str('title'), description: str('description'), problem: str('problem'), targetCustomer: str('targetCustomer'), revenueModel: str('revenueModel'), targetMarket: str('targetMarket') },
      outputLanguage: r.output_language,
      completedAt: r.completed_at,
      sample: r.provider === 'mock',
      evidenceUsed: snap.evidenceUpdate?.evidence?.length ?? 0,
      result: JSON.parse(r.result) as AnalysisResult,
      validation: {
        checksDone: n("SELECT COUNT(*) AS n FROM checks WHERE idea_id = ? AND status = 'done'"),
        checksTotal: n("SELECT COUNT(*) AS n FROM checks WHERE idea_id = ? AND status != 'dropped'"),
        surveyAnswers: n('SELECT COUNT(*) AS n FROM survey_responses r JOIN surveys s ON s.id = r.survey_id JOIN checks c ON c.id = s.check_id WHERE c.idea_id = ?'),
        notes: n('SELECT COUNT(*) AS n FROM evidence e JOIN checks c ON c.id = e.check_id WHERE c.idea_id = ?'),
        landingSignups: n('SELECT COUNT(*) AS n FROM landing_signups s JOIN landing_pages p ON p.id = s.page_id JOIN checks c ON c.id = p.check_id WHERE c.idea_id = ?'),
      },
    };
  }
}
