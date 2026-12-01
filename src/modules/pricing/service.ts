import type { Db } from '../../db/index.ts';
import { nowIso } from '../../db/index.ts';
import { badRequest } from '../../http/errors.ts';

/**
 * "Get Pro" waiting list (founder decision 2026-12-01: test interest before charging anyone).
 * Pressing the button only records that this account is interested and where they pressed it. Nobody is charged.
 */
export const INTEREST_SOURCES = ['pricing', 'out_of_credits', 'dashboard', 'grill', 'pivots'] as const;

export class PricingService {
  db: Db;
  constructor(db: Db) { this.db = db; }

  status(userId: string): { interested: boolean; since: string | null } {
    const r = this.db.prepare('SELECT created_at FROM pro_interest WHERE user_id = ?').get(userId) as { created_at: string } | undefined;
    return { interested: !!r, since: r?.created_at ?? null };
  }

  /** Idempotent: the first press is kept. */
  register(userId: string, source: unknown): { interested: boolean; since: string | null } {
    const src = typeof source === 'string' && (INTEREST_SOURCES as readonly string[]).includes(source) ? source : null;
    if (!src) throw badRequest('invalid_field', { field: 'source' });
    this.db.prepare('INSERT OR IGNORE INTO pro_interest (user_id, source, created_at) VALUES (?, ?, ?)').run(userId, src, nowIso());
    return this.status(userId);
  }

  remove(userId: string): { interested: boolean; since: null } {
    this.db.prepare('DELETE FROM pro_interest WHERE user_id = ?').run(userId);
    return { interested: false, since: null };
  }
}
