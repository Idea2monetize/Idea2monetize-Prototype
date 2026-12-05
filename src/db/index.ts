import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

// Plain, portable SQL. When we move to PostgreSQL, only this folder and the modules' queries change.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    locale TEXT NOT NULL DEFAULT 'en',
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE ideas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    problem TEXT NOT NULL DEFAULT '',
    target_customer TEXT NOT NULL DEFAULT '',
    revenue_model TEXT NOT NULL DEFAULT '',
    target_market TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX idx_ideas_user ON ideas(user_id, deleted_at);
  CREATE TABLE analyses (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                 -- queued | running | completed | failed
    output_language TEXT NOT NULL,
    idea_snapshot TEXT NOT NULL,          -- JSON: the idea exactly as analysed
    result TEXT,                          -- JSON: validated structured result
    error_code TEXT,
    credit_charged INTEGER NOT NULL DEFAULT 1,
    provider TEXT,
    model TEXT,
    prompt_version TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_estimate REAL,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX idx_analyses_idea ON analyses(idea_id, created_at);
  CREATE INDEX idx_analyses_user_month ON analyses(user_id, created_at);
  CREATE TABLE usage_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    analysis_id TEXT,
    task TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cost_estimate REAL,
    outcome TEXT NOT NULL,                -- ok | invalid_output | provider_error | blocked
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_usage_day ON usage_events(created_at);
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    action TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // 2 (2026-11-30, approved by the founder): validation tracker. New tables only; existing tables are unchanged.
  `
  CREATE TABLE checks (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    analysis_id TEXT REFERENCES analyses(id) ON DELETE SET NULL, -- the analysis the check came from (NULL = added by the user)
    position INTEGER NOT NULL,
    question TEXT NOT NULL,
    method TEXT NOT NULL DEFAULT 'other',   -- interview | survey | landing_page | research | other
    action TEXT NOT NULL DEFAULT '',        -- the concrete step: who, how many, how
    script TEXT NOT NULL DEFAULT '[]',      -- JSON array of questions to ask
    status TEXT NOT NULL DEFAULT 'todo',    -- todo | doing | done | dropped
    outcome TEXT,                           -- supports | contradicts | mixed
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX idx_checks_idea ON checks(idea_id, position);
  CREATE TABLE evidence (
    id TEXT PRIMARY KEY,
    check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    note TEXT NOT NULL,                     -- what the founder learned, in their words
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_evidence_check ON evidence(check_id, created_at);
  `,
  // 3 (2026-12-01, approved by the founder): shareable survey link. New tables only. Respondents are anonymous (founder decision).
  `
  CREATE TABLE surveys (
    id TEXT PRIMARY KEY,
    check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE, -- one survey per check
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,             -- the secret part of the public link
    language TEXT NOT NULL DEFAULT 'en',    -- language of the public page
    intro TEXT NOT NULL DEFAULT '',         -- optional text from the founder shown above the questions
    questions TEXT NOT NULL,                -- JSON array of strings
    status TEXT NOT NULL DEFAULT 'open',    -- open | closed
    created_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE TABLE survey_responses (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    answers TEXT NOT NULL,                  -- JSON array of strings, same order as the questions; no personal data asked
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_responses_survey ON survey_responses(survey_id, created_at);
  `,
  // 4 (2026-12-01, approved by the founder): share a report as a read-only link. New table only.
  `
  CREATE TABLE report_shares (
    id TEXT PRIMARY KEY,
    analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,             -- the secret part of the public link
    created_at TEXT NOT NULL,
    revoked_at TEXT,                        -- set when the owner turns the link off; a turned-off link never works again
    views INTEGER NOT NULL DEFAULT 0,       -- opened by someone other than the owner
    last_viewed_at TEXT
  );
  CREATE INDEX idx_shares_analysis ON report_shares(analysis_id, revoked_at);
  `,
  // 5 (2026-12-01, approved by the founder): landing-page test, weekly market watch, first-customers plan, cost/profit numbers.
  // New tables only. Landing-page visitors leave an email only after ticking a consent box (founder decision).
  `
  CREATE TABLE landing_pages (
    id TEXT PRIMARY KEY,
    check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE, -- one page per check
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,             -- the secret part of the public link
    language TEXT NOT NULL DEFAULT 'en',
    content TEXT NOT NULL,                  -- JSON {headline, subheadline, benefits[], cta, price}
    status TEXT NOT NULL DEFAULT 'open',    -- open | closed
    views INTEGER NOT NULL DEFAULT 0,       -- visits by people other than the owner
    clicks INTEGER NOT NULL DEFAULT 0,      -- visitors who pressed the main button
    created_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE TABLE landing_signups (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES landing_pages(id) ON DELETE CASCADE,
    email TEXT NOT NULL,                    -- given with consent; only the page owner sees it
    consent_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (page_id, email)
  );
  CREATE TABLE market_watches (
    idea_id TEXT PRIMARY KEY REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL DEFAULT 'en',
    email INTEGER NOT NULL DEFAULT 1,       -- 1 = also send the weekly summary by email
    next_run_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_watches_user ON market_watches(user_id);
  CREATE INDEX idx_watches_due ON market_watches(next_run_at);
  CREATE TABLE watch_reports (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                   -- completed | failed
    language TEXT NOT NULL,
    result TEXT,                            -- JSON {summary, items[{text, sourceIds}], sources[{id,url,title}]}
    error_code TEXT,
    provider TEXT,
    cost_estimate REAL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_watch_reports_idea ON watch_reports(idea_id, created_at);
  CREATE TABLE customer_plans (
    id TEXT PRIMARY KEY,
    analysis_id TEXT NOT NULL UNIQUE REFERENCES analyses(id) ON DELETE CASCADE, -- one free plan per analysis
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                   -- running | completed | failed
    language TEXT NOT NULL,
    result TEXT,
    error_code TEXT,
    provider TEXT,
    cost_estimate REAL,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE TABLE idea_numbers (
    idea_id TEXT PRIMARY KEY REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    inputs TEXT NOT NULL,                   -- JSON: the founder's own assumptions for the cost/profit calculator
    updated_at TEXT NOT NULL
  );
  `,
  // 6 (2026-12-01, approved by the founder): investor grill, pivot explorer, "Get Pro" waiting list.
  // New tables only. A grill session or a pivot set uses one monthly credit (founder decision), counted with analyses.
  `
  CREATE TABLE grill_sessions (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    analysis_id TEXT REFERENCES analyses(id) ON DELETE SET NULL, -- the analysis the questions were based on, if any
    language TEXT NOT NULL,
    status TEXT NOT NULL,                   -- active | finished | failed | abandoned
    turns TEXT NOT NULL DEFAULT '[]',       -- JSON [{question, answer, reaction, rating}]
    result TEXT,                            -- JSON final scorecard
    credit_charged INTEGER NOT NULL DEFAULT 1,
    provider TEXT,
    cost_estimate REAL,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX idx_grill_user ON grill_sessions(user_id, created_at);
  CREATE INDEX idx_grill_idea ON grill_sessions(idea_id, created_at);
  CREATE TABLE pivot_sets (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    status TEXT NOT NULL,                   -- running | completed | failed
    result TEXT,                            -- JSON {pivots: [...]}
    credit_charged INTEGER NOT NULL DEFAULT 1,
    provider TEXT,
    cost_estimate REAL,
    error_code TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX idx_pivots_user ON pivot_sets(user_id, created_at);
  CREATE INDEX idx_pivots_idea ON pivot_sets(idea_id, created_at);
  CREATE TABLE pro_interest (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, -- pressed "Get Pro"; nobody is charged
    source TEXT NOT NULL,                   -- where they pressed it (pricing page, out of credits...)
    created_at TEXT NOT NULL
  );
  `,
  // 7 (2026-12-05, approved by the founder): business plan (GO/NO-GO, executive summary, strategy, contacts, resources, scorecard, starting numbers).
  // New table only. Free, one per finished analysis, like the first-customers plan.
  `
  CREATE TABLE business_plans (
    id TEXT PRIMARY KEY,
    analysis_id TEXT NOT NULL UNIQUE REFERENCES analyses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                   -- running | completed | failed
    language TEXT NOT NULL,
    result TEXT,                            -- JSON BusinessPlan
    error_code TEXT,
    provider TEXT,
    cost_estimate REAL,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX idx_business_plans_user ON business_plans(user_id, created_at);
  `,
];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
  for (let i = row.v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(i + 1, new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function newId(): string {
  return crypto.randomUUID();
}
export const nowIso = (): string => new Date().toISOString();

/** Run fn inside an immediate (write-locking) transaction. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
