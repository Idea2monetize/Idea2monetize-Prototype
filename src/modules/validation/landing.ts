import { randomBytes } from 'node:crypto';
import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { badRequest, notFound, HttpError } from '../../http/errors.ts';
import { RateLimiter } from '../../http/ratelimit.ts';
import { toLocale } from '../i18n/index.ts';

/**
 * Landing-page test: a one-page site for the idea with one button. Nexora counts visits and clicks; visitors who
 * want to hear more can leave their email after ticking a consent box (founder decision). The page tells visitors
 * that the product is still being built, so nobody is misled into thinking they bought something.
 * Results appear under the check and are read by the next evidence update.
 */
export const MAX_BENEFITS = 5;
export const MAX_SIGNUPS_PER_PAGE = 1000;
/** Sign-ups per page from one IP address per hour (shared Wi-Fi in a class or office is common). */
export const SIGNUPS_PER_IP_PER_HOUR = 10;

export interface LandingContent { headline: string; subheadline: string; benefits: string[]; cta: string; price: string }
export interface LandingSignup { email: string; createdAt: string }
export interface LandingPage {
  id: string; token: string; status: 'open' | 'closed'; language: string; content: LandingContent;
  views: number; clicks: number; signupCount: number; signups: LandingSignup[]; createdAt: string;
}
type PageRow = { id: string; check_id: string; user_id: string; token: string; language: string; content: string; status: string; views: number; clicks: number; created_at: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseContent(s: string): LandingContent {
  try {
    const v = JSON.parse(s) as Partial<LandingContent>;
    return {
      headline: String(v.headline ?? ''), subheadline: String(v.subheadline ?? ''), cta: String(v.cta ?? ''), price: String(v.price ?? ''),
      benefits: Array.isArray(v.benefits) ? v.benefits.filter((b): b is string => typeof b === 'string') : [],
    };
  } catch {
    return { headline: '', subheadline: '', benefits: [], cta: '', price: '' };
  }
}

const text = (v: unknown, field: string, min: number, max: number): string => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length < min) throw badRequest('too_short', { field, min });
  if (s.length > max) throw badRequest('too_long', { field, max });
  return s;
};
export function cleanContent(body: Record<string, unknown>): LandingContent {
  const raw = Array.isArray(body.benefits) ? body.benefits : [];
  const benefits = raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (benefits.length > MAX_BENEFITS) throw badRequest('too_long', { field: 'benefits', max: MAX_BENEFITS });
  if (benefits.some((b) => b.length > 160)) throw badRequest('too_long', { field: 'benefit', max: 160 });
  return {
    headline: text(body.headline, 'headline', 3, 120),
    subheadline: text(body.subheadline, 'subheadline', 0, 300),
    benefits,
    cta: text(body.cta, 'cta', 2, 40),
    price: text(body.price, 'price', 0, 60),
  };
}

/** The owner's view of the landing page of a check; `limit` = how many of the latest sign-ups to include. */
export function landingForCheck(db: Db, checkId: string, limit = 50): LandingPage | null {
  const r = db.prepare('SELECT * FROM landing_pages WHERE check_id = ?').get(checkId) as PageRow | undefined;
  if (!r) return null;
  const count = (db.prepare('SELECT COUNT(*) AS n FROM landing_signups WHERE page_id = ?').get(r.id) as { n: number }).n;
  const rows = db.prepare('SELECT email, created_at FROM landing_signups WHERE page_id = ? ORDER BY created_at DESC LIMIT ?').all(r.id, limit) as { email: string; created_at: string }[];
  return {
    id: r.id, token: r.token, status: r.status as LandingPage['status'], language: r.language, content: parseContent(r.content),
    views: r.views, clicks: r.clicks, signupCount: count, signups: rows.map((x) => ({ email: x.email, createdAt: x.created_at })), createdAt: r.created_at,
  };
}

export class LandingService {
  db: Db;
  private signupLimiter = new RateLimiter(3_600_000);
  /** One counted visit / click per page per address per 30 minutes, so reloading does not inflate the numbers. */
  private seen = new RateLimiter(1_800_000);
  constructor(db: Db) {
    this.db = db;
  }

  private ownCheck(userId: string, checkId: string): { id: string; status: string } {
    const r = this.db.prepare('SELECT c.id, c.status FROM checks c JOIN ideas i ON i.id = c.idea_id WHERE c.id = ? AND c.user_id = ? AND i.deleted_at IS NULL').get(checkId, userId) as { id: string; status: string } | undefined;
    if (!r) throw notFound();
    return r;
  }

  /** Creates the page of a check. If it exists, returns it unchanged. */
  create(userId: string, checkId: string, body: Record<string, unknown>, locale: string): LandingPage {
    const c = this.ownCheck(userId, checkId);
    const existing = landingForCheck(this.db, checkId);
    if (existing) return existing;
    const content = cleanContent(body);
    this.db.prepare('INSERT INTO landing_pages (id, check_id, user_id, token, language, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, \'open\', ?)')
      .run(newId(), checkId, userId, randomBytes(12).toString('base64url'), toLocale(body.language ?? locale), JSON.stringify(content), nowIso());
    if (c.status === 'todo') this.db.prepare("UPDATE checks SET status = 'doing', updated_at = ? WHERE id = ?").run(nowIso(), checkId);
    return landingForCheck(this.db, checkId)!;
  }

  /** Change the text and/or open or close the page. Numbers and sign-ups are kept. */
  update(userId: string, checkId: string, body: Record<string, unknown>): LandingPage {
    this.ownCheck(userId, checkId);
    const p = landingForCheck(this.db, checkId, 0);
    if (!p) throw notFound();
    if (body.status !== undefined) {
      if (body.status !== 'open' && body.status !== 'closed') throw badRequest('invalid_field', { field: 'status' });
      this.db.prepare('UPDATE landing_pages SET status = ?, closed_at = ? WHERE id = ?').run(body.status, body.status === 'closed' ? nowIso() : null, p.id);
    }
    if (body.headline !== undefined) this.db.prepare('UPDATE landing_pages SET content = ? WHERE id = ?').run(JSON.stringify(cleanContent(body)), p.id);
    return landingForCheck(this.db, checkId, MAX_SIGNUPS_PER_PAGE)!;
  }

  /** All sign-ups, for the owner. */
  signups(userId: string, checkId: string): LandingPage {
    this.ownCheck(userId, checkId);
    const p = landingForCheck(this.db, checkId, MAX_SIGNUPS_PER_PAGE);
    if (!p) throw notFound();
    return p;
  }

  private byToken(token: string): PageRow {
    const r = this.db.prepare('SELECT p.* FROM landing_pages p JOIN checks c ON c.id = p.check_id JOIN ideas i ON i.id = c.idea_id WHERE p.token = ? AND i.deleted_at IS NULL').get(token) as PageRow | undefined;
    if (!r) throw notFound();
    return r;
  }

  /** What a visitor sees. Counts a visit unless the viewer is the owner. Nothing about the founder is included. */
  publicView(token: string, viewerId: string | null, ip: string): { language: string; content: LandingContent; open: boolean } {
    const r = this.byToken(token);
    const open = r.status === 'open';
    if (open && viewerId !== r.user_id && this.seen.hit(`v:${r.id}:${ip}`, 1)) this.db.prepare('UPDATE landing_pages SET views = views + 1 WHERE id = ?').run(r.id);
    return { language: r.language, content: parseContent(r.content), open };
  }

  /** The visitor pressed the main button. */
  click(token: string, viewerId: string | null, ip: string): void {
    const r = this.byToken(token);
    if (r.status !== 'open') throw new HttpError(409, 'page_closed');
    if (viewerId !== r.user_id && this.seen.hit(`c:${r.id}:${ip}`, 1)) this.db.prepare('UPDATE landing_pages SET clicks = clicks + 1 WHERE id = ?').run(r.id);
  }

  /** Stores an email, only with consent. `website` is a hidden field only bots fill in; they are told it worked. */
  signup(token: string, body: Record<string, unknown>, ip: string): void {
    const r = this.byToken(token);
    if (typeof body.website === 'string' && body.website !== '') return;
    if (r.status !== 'open') throw new HttpError(409, 'page_closed');
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !EMAIL_RE.test(email)) throw badRequest('invalid_email');
    if (body.consent !== true) throw badRequest('consent_required');
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM landing_signups WHERE page_id = ?').get(r.id) as { n: number }).n;
    if (n >= MAX_SIGNUPS_PER_PAGE) throw new HttpError(409, 'page_closed');
    if (!this.signupLimiter.hit(`${r.id}:${ip}`, SIGNUPS_PER_IP_PER_HOUR)) throw new HttpError(429, 'rate_limited');
    const now = nowIso();
    // the same email twice is fine: it is stored once
    this.db.prepare('INSERT OR IGNORE INTO landing_signups (id, page_id, email, consent_at, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), r.id, email, now, now);
  }
}
