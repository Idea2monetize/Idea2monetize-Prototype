import type { DatabaseSync } from 'node:sqlite';

const DAY = 86_400_000;

export interface Stats {
  at: string;
  users: { total: number; new7d: number; new30d: number; active7d: number; active30d: number };
  funnel: { signedUp: number; createdIdea: number; analysed: number; startedChecks: number; sharedSurvey: number; gotSurveyAnswers: number; recordedEvidence: number; updatedWithEvidence: number };
  /** Of the users who signed up at least 7 (or 30) days ago: how many were active again 7 (or 30) or more days later. */
  retention: { week1: { eligible: number; returned: number }; day30: { eligible: number; returned: number } };
  analyses: { completed30d: number; failed30d: number; failureCodes30d: Record<string, number> };
  surveys: { created: number; answers: number; answers7d: number };
  sharedReports: { links: number; people: number; views: number };
  landingPages: { pages: number; visits: number; clicks: number; signups: number };
  marketWatch: { watching: number; reports30d: number; failed30d: number };
  nextSteps: { customerPlans: number; businessPlans: number; calculators: number };
  advanced: { grillsStarted: number; grillsFinished: number; grillUsers: number; pivotSets: number; proInterest: number };
  aiCostThisMonthUsd: number | null;
  cohorts: { week: string; signups: number; analysed: number; returnedAfter7d: number }[];
}

/** Counts from the existing tables. "Active" = any recorded action: sign-in, a day with a request, an idea, an analysis, a check or a note. */
export function computeStats(db: DatabaseSync, now: Date): Stats {
  const n = (sql: string, ...p: (string | number)[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const iso = (ms: number) => new Date(ms).toISOString();
  const t = now.getTime();
  const activity = `
    SELECT user_id, created_at FROM audit_log WHERE user_id IS NOT NULL
    UNION ALL SELECT user_id, created_at FROM ideas
    UNION ALL SELECT user_id, created_at FROM analyses
    UNION ALL SELECT user_id, updated_at FROM checks
    UNION ALL SELECT user_id, created_at FROM evidence`;
  const activeSince = (ms: number) => n(`SELECT COUNT(DISTINCT user_id) AS n FROM (${activity}) WHERE created_at >= ?`, iso(ms));
  const returned = (days: number) => {
    const eligible = n('SELECT COUNT(*) AS n FROM users WHERE created_at <= ?', iso(t - days * DAY));
    const back = n(`SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN (${activity}) a ON a.user_id = u.id
      WHERE u.created_at <= ? AND julianday(a.created_at) - julianday(u.created_at) >= ?`, iso(t - days * DAY), days);
    return { eligible, returned: back };
  };
  const codes: Record<string, number> = {};
  for (const r of db.prepare("SELECT COALESCE(error_code,'unknown') AS c, COUNT(*) AS n FROM analyses WHERE status='failed' AND created_at >= ? GROUP BY c").all(iso(t - 30 * DAY)) as { c: string; n: number }[]) codes[r.c] = r.n;
  const month = now.toISOString().slice(0, 7);
  const cost = db.prepare('SELECT COUNT(*) AS n, COUNT(cost_estimate) AS known, SUM(cost_estimate) AS sum FROM usage_events WHERE created_at >= ?').get(month + '-01') as { n: number; known: number; sum: number | null };
  // weekly cohorts (weeks start on Monday, UTC), the last 8 weeks
  const cohorts = (db.prepare(`
    SELECT date(u.created_at, 'weekday 0', '-6 days') AS week, COUNT(*) AS signups,
      SUM(EXISTS (SELECT 1 FROM analyses a WHERE a.user_id = u.id AND a.status = 'completed')) AS analysed,
      SUM(EXISTS (SELECT 1 FROM (${activity}) x WHERE x.user_id = u.id AND julianday(x.created_at) - julianday(u.created_at) >= 7)) AS returnedAfter7d
    FROM users u WHERE u.created_at >= ? GROUP BY week ORDER BY week`).all(iso(t - 56 * DAY)) as { week: string; signups: number; analysed: number; returnedAfter7d: number }[])
    .map((r) => ({ week: r.week, signups: r.signups, analysed: r.analysed, returnedAfter7d: r.returnedAfter7d }));
  return {
    at: now.toISOString(),
    users: {
      total: n('SELECT COUNT(*) AS n FROM users'),
      new7d: n('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', iso(t - 7 * DAY)),
      new30d: n('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', iso(t - 30 * DAY)),
      active7d: activeSince(t - 7 * DAY),
      active30d: activeSince(t - 30 * DAY),
    },
    funnel: {
      signedUp: n('SELECT COUNT(*) AS n FROM users'),
      createdIdea: n('SELECT COUNT(DISTINCT user_id) AS n FROM ideas'),
      analysed: n("SELECT COUNT(DISTINCT user_id) AS n FROM analyses WHERE status = 'completed'"),
      startedChecks: n('SELECT COUNT(DISTINCT user_id) AS n FROM checks'),
      sharedSurvey: n('SELECT COUNT(DISTINCT user_id) AS n FROM surveys'),
      gotSurveyAnswers: n('SELECT COUNT(DISTINCT s.user_id) AS n FROM surveys s WHERE EXISTS (SELECT 1 FROM survey_responses r WHERE r.survey_id = s.id)'),
      recordedEvidence: n('SELECT COUNT(DISTINCT user_id) AS n FROM evidence'),
      updatedWithEvidence: n("SELECT COUNT(DISTINCT user_id) AS n FROM analyses WHERE status = 'completed' AND json_extract(idea_snapshot, '$.evidenceUpdate') IS NOT NULL"),
    },
    retention: { week1: returned(7), day30: returned(30) },
    analyses: {
      completed30d: n("SELECT COUNT(*) AS n FROM analyses WHERE status = 'completed' AND created_at >= ?", iso(t - 30 * DAY)),
      failed30d: n("SELECT COUNT(*) AS n FROM analyses WHERE status = 'failed' AND created_at >= ?", iso(t - 30 * DAY)),
      failureCodes30d: codes,
    },
    sharedReports: {
      links: n('SELECT COUNT(*) AS n FROM report_shares'),
      people: n('SELECT COUNT(DISTINCT user_id) AS n FROM report_shares'),
      views: n('SELECT COALESCE(SUM(views), 0) AS n FROM report_shares'),
    },
    landingPages: {
      pages: n('SELECT COUNT(*) AS n FROM landing_pages'),
      visits: n('SELECT COALESCE(SUM(views), 0) AS n FROM landing_pages'),
      clicks: n('SELECT COALESCE(SUM(clicks), 0) AS n FROM landing_pages'),
      signups: n('SELECT COUNT(*) AS n FROM landing_signups'),
    },
    marketWatch: {
      watching: n('SELECT COUNT(*) AS n FROM market_watches'),
      reports30d: n("SELECT COUNT(*) AS n FROM watch_reports WHERE status = 'completed' AND created_at >= ?", iso(t - 30 * DAY)),
      failed30d: n("SELECT COUNT(*) AS n FROM watch_reports WHERE status = 'failed' AND created_at >= ?", iso(t - 30 * DAY)),
    },
    nextSteps: {
      customerPlans: n("SELECT COUNT(*) AS n FROM customer_plans WHERE status = 'completed'"),
      businessPlans: n("SELECT COUNT(*) AS n FROM business_plans WHERE status = 'completed'"),
      calculators: n('SELECT COUNT(*) AS n FROM idea_numbers'),
    },
    advanced: {
      grillsStarted: n("SELECT COUNT(*) AS n FROM grill_sessions WHERE status != 'failed'"),
      grillsFinished: n("SELECT COUNT(*) AS n FROM grill_sessions WHERE status = 'finished'"),
      grillUsers: n("SELECT COUNT(DISTINCT user_id) AS n FROM grill_sessions WHERE status != 'failed'"),
      pivotSets: n("SELECT COUNT(*) AS n FROM pivot_sets WHERE status = 'completed'"),
      proInterest: n('SELECT COUNT(*) AS n FROM pro_interest'),
    },
    surveys: {
      created: n('SELECT COUNT(*) AS n FROM surveys'),
      answers: n('SELECT COUNT(*) AS n FROM survey_responses'),
      answers7d: n('SELECT COUNT(*) AS n FROM survey_responses WHERE created_at >= ?', iso(t - 7 * DAY)),
    },
    // Unknown (null) when no AI call had a price, so nothing is invented.
    aiCostThisMonthUsd: cost.known ? Math.round((cost.sum ?? 0) * 100) / 100 : cost.n ? null : 0,
    cohorts,
  };
}

export function formatStats(s: Stats): string {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  const f = s.funnel;
  const step = (label: string, v: number) => `  ${label.padEnd(30)} ${String(v).padStart(5)}  ${pct(v, f.signedUp).padStart(4)}`;
  const r = s.retention;
  return [
    `Nexora usage on ${s.at.slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `Users: ${s.users.total} total, ${s.users.new7d} new in 7 days, ${s.users.new30d} new in 30 days`,
    `Active: ${s.users.active7d} in the last 7 days, ${s.users.active30d} in the last 30 days`,
    '',
    'Funnel (people, share of all sign-ups)',
    step('Signed up', f.signedUp),
    step('Wrote an idea', f.createdIdea),
    step('Got an analysis', f.analysed),
    step('Started testing (checks)', f.startedChecks),
    step('Shared a survey link', f.sharedSurvey),
    step('Got survey answers', f.gotSurveyAnswers),
    step('Recorded what they learned', f.recordedEvidence),
    step('Updated the analysis', f.updatedWithEvidence),
    '',
    'Coming back',
    `  Active again 7+ days after sign-up:  ${r.week1.returned} of ${r.week1.eligible} (${pct(r.week1.returned, r.week1.eligible)})`,
    `  Active again 30+ days after sign-up: ${r.day30.returned} of ${r.day30.eligible} (${pct(r.day30.returned, r.day30.eligible)})`,
    '',
    `Analyses in 30 days: ${s.analyses.completed30d} completed, ${s.analyses.failed30d} failed` +
      (Object.keys(s.analyses.failureCodes30d).length ? ` (${Object.entries(s.analyses.failureCodes30d).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''),
    `Survey links: ${s.surveys.created}, answers ${s.surveys.answers} (${s.surveys.answers7d} in the last 7 days). Each answer is a visit from someone who may not know Nexora yet.`,
    `Shared reports: ${s.sharedReports.links} links by ${s.sharedReports.people} people, opened ${s.sharedReports.views} times.`,
    `Landing pages: ${s.landingPages.pages}, ${s.landingPages.visits} visits, ${s.landingPages.clicks} button presses, ${s.landingPages.signups} emails left.`,
    `Market watch: ${s.marketWatch.watching} ideas watched; ${s.marketWatch.reports30d} weekly reports in 30 days (${s.marketWatch.failed30d} failed).`,
    `Next steps: ${s.nextSteps.customerPlans} first-customers plans, ${s.nextSteps.businessPlans} business plans, ${s.nextSteps.calculators} ideas with cost/profit numbers.`,
    `Investor grill: ${s.advanced.grillsStarted} started, ${s.advanced.grillsFinished} finished, by ${s.advanced.grillUsers} people. Pivot sets: ${s.advanced.pivotSets}.`,
    `Pro waiting list: ${s.advanced.proInterest} accounts pressed "Get Pro" (nobody was charged).`,
    `AI cost this month: ${s.aiCostThisMonthUsd === null ? 'unknown (set the AI_PRICE_* variables)' : '$' + s.aiCostThisMonthUsd.toFixed(2)}`,
    '',
    'Weekly sign-up groups (week starting)   signed up   analysed   came back after 7 days',
    ...(s.cohorts.length ? s.cohorts.map((c) => `  ${c.week}                          ${String(c.signups).padStart(5)}   ${String(c.analysed).padStart(8)}   ${String(c.returnedAfter7d).padStart(8)}`) : ['  (no sign-ups in the last 8 weeks)']),
  ].join('\n');
}
