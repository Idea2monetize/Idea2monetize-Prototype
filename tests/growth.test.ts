import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, registerUser, createIdea, IDEA, memoryMailer, type TestApp } from './helpers.ts';
import { LandingService, SIGNUPS_PER_IP_PER_HOUR } from '../src/modules/validation/landing.ts';
import { parseWatchNotes, buildWatchPrompt, WEEK_MS, QUICK_RUNS_PER_WEEK } from '../src/modules/watch/service.ts';
import { validatePlan } from '../src/modules/nextsteps/service.ts';
import { computeStats } from '../src/tools/stats.ts';
import { createMockProvider } from '../src/modules/ai/providers/mock.ts';
import type { AiProvider } from '../src/modules/ai/types.ts';
import { project, normalize } from '../public/calc.js';

const PAGE = { headline: 'Borrow a drill from your neighbour', subheadline: 'Why buy tools you use twice a year?', benefits: ['Pick up nearby', 'Deposit protects owners'], cta: 'I want this', price: '₺50 per rental' };

async function analysedIdea(app: TestApp, locale = 'en') {
  const u = await registerUser(app, locale);
  const idea = await createIdea(app, u.token);
  await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: locale } });
  await app.analysis.idle();
  return { u, idea };
}

test('landing page: create, public page, visits and clicks, sign-ups with consent, closing, evidence, privacy', async () => {
  const app = await startApp();
  try {
    const { u, idea } = await analysedIdea(app);
    const other = await registerUser(app);
    const list = await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks`, { token: u.token, body: { question: 'Will people sign up for this?', method: 'landing_page' } });
    const check = list.json.checks.find((c: { method: string }) => c.method === 'landing_page');
    assert.equal(check.landing, null);

    // only the owner; text is checked
    assert.equal((await api(app, 'POST', `/api/v1/checks/${check.id}/landing`, { token: other.token, body: PAGE })).status, 404);
    assert.equal((await api(app, 'POST', `/api/v1/checks/${check.id}/landing`, { token: u.token, body: { ...PAGE, headline: '' } })).status, 400);
    assert.equal((await api(app, 'POST', `/api/v1/checks/${check.id}/landing`, { token: u.token, body: { ...PAGE, benefits: ['a', 'b', 'c', 'd', 'e', 'f'] } })).status, 400);
    const created = await api(app, 'POST', `/api/v1/checks/${check.id}/landing`, { token: u.token, body: PAGE });
    assert.equal(created.status, 201);
    const lp = created.json.landing;
    assert.match(lp.token, /^[\w-]{16}$/);
    assert.deepEqual(lp.content, PAGE);

    // public page: nothing about the founder; the owner's own visits are not counted
    const pubPath = `/api/v1/public/landing/${lp.token}`;
    const pub = await api(app, 'GET', pubPath);
    assert.deepEqual(Object.keys(pub.json.page).sort(), ['content', 'language', 'open']);
    assert.ok(!JSON.stringify(pub.json).includes(u.email));
    await api(app, 'GET', pubPath); // reload from the same address: counted once
    await api(app, 'GET', pubPath, { token: u.token });
    assert.equal((await api(app, 'POST', pubPath + '/click')).status, 204);
    await api(app, 'POST', pubPath + '/click');

    // sign-ups: consent required, email checked, duplicates stored once, bots ignored
    const su = (body: Record<string, unknown>) => api(app, 'POST', pubPath + '/signups', { body });
    assert.equal((await su({ email: 'ayse@example.com' })).json.error.code, 'consent_required');
    assert.equal((await su({ email: 'not-an-email', consent: true })).json.error.code, 'invalid_email');
    assert.equal((await su({ email: 'Ayse@Example.com ', consent: true })).status, 201);
    assert.equal((await su({ email: 'ayse@example.com', consent: true })).status, 201);
    assert.equal((await su({ email: 'bot@example.com', consent: true, website: 'x' })).status, 201);
    const direct = new LandingService(app.db);
    for (let i = 0; i < SIGNUPS_PER_IP_PER_HOUR; i++) direct.signup(lp.token, { email: `p${i}@example.com`, consent: true }, '7.7.7.7');
    assert.throws(() => direct.signup(lp.token, { email: 'late@example.com', consent: true }, '7.7.7.7'), /rate_limited/);
    app.db.prepare("DELETE FROM landing_signups WHERE email LIKE 'p%@example.com'").run();

    const owner = await api(app, 'GET', `/api/v1/ideas/${idea.id}/checks`, { token: u.token });
    const c1 = owner.json.checks.find((c: { id: string }) => c.id === check.id);
    assert.equal(c1.status, 'doing');
    assert.equal(c1.landing.views, 1);
    assert.equal(c1.landing.clicks, 1);
    assert.equal(c1.landing.signupCount, 1);
    assert.equal(c1.landing.signups[0].email, 'ayse@example.com');
    assert.equal((await api(app, 'GET', `/api/v1/checks/${check.id}/landing`, { token: other.token })).status, 404);

    // edit the text; close; reopen
    const edited = await api(app, 'PATCH', `/api/v1/checks/${check.id}/landing`, { token: u.token, body: { ...PAGE, headline: 'Rent tools next door' } });
    assert.equal(edited.json.landing.content.headline, 'Rent tools next door');
    assert.equal(edited.json.landing.views, 1, 'numbers are kept');
    await api(app, 'PATCH', `/api/v1/checks/${check.id}/landing`, { token: u.token, body: { status: 'closed' } });
    assert.equal((await api(app, 'GET', pubPath)).json.page.open, false);
    assert.equal((await su({ email: 'x@example.com', consent: true })).json.error.code, 'page_closed');

    // the evidence update reads the numbers, never the emails
    const upd = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en', mode: 'evidence' } });
    assert.equal(upd.status, 202);
    await app.analysis.idle();
    const snap = (app.db.prepare('SELECT idea_snapshot FROM analyses WHERE id = ?').get(upd.json.analysis.id) as { idea_snapshot: string }).idea_snapshot;
    const ev = JSON.parse(snap).evidenceUpdate.evidence.find((e: { landing?: unknown }) => e.landing);
    assert.deepEqual(ev.landing, { views: 1, clicks: 1, signups: 1, headline: 'Rent tools next door', price: PAGE.price });
    assert.ok(!snap.includes('ayse@example.com'));

    // shared report shows the count only
    const an = (await api(app, 'GET', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token })).json.analyses[0];
    const sh = await api(app, 'POST', `/api/v1/analyses/${an.id}/share`, { token: u.token });
    const rep = (await api(app, 'GET', `/api/v1/public/reports/${sh.json.share.token}`)).json.report;
    assert.equal(rep.validation.landingSignups, 1);
    assert.ok(!JSON.stringify(rep).includes('ayse@example.com'));

    // export; idea deletion hides the page; account deletion removes the emails
    const ex = await api(app, 'GET', '/api/v1/me/export', { token: u.token });
    assert.equal(ex.json.landingPages[0].signups[0].email, 'ayse@example.com');
    await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: u.token });
    assert.equal((await api(app, 'GET', pubPath)).status, 404);
    await api(app, 'POST', '/api/v1/me/delete', { token: u.token, body: { password: 'correct-horse-battery' } });
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM landing_signups').get() as { n: number }).n, 0);
  } finally { await app.close(); }
});

test('market watch: one idea per account, first report right away, weekly schedule, email, failures, privacy', async () => {
  const mailer = memoryMailer();
  const app = await startApp({}, undefined, mailer);
  try {
    const u = await registerUser(app, 'tr');
    const other = await registerUser(app);
    const a = await createIdea(app, u.token);
    const b = await createIdea(app, u.token, { title: 'Second idea' });
    const path = (id: string) => `/api/v1/ideas/${id}/watch`;

    const off = await api(app, 'GET', path(a.id), { token: u.token });
    assert.equal(off.json.watch.watching, false);
    assert.equal((await api(app, 'POST', path(a.id), { token: other.token, body: {} })).status, 404);

    // turning it on runs the first report straight away
    assert.equal((await api(app, 'POST', path(a.id), { token: u.token, body: {} })).status, 201);
    await app.watch.idle();
    let w = (await api(app, 'GET', path(a.id), { token: u.token })).json.watch;
    assert.equal(w.watching, true);
    assert.equal(w.reports.length, 1);
    const rep = w.reports[0];
    assert.equal(rep.status, 'completed');
    assert.equal(rep.language, 'tr');
    assert.equal(rep.sample, true);
    assert.match(rep.result.summary, /Örnek haftalık özet/);
    assert.deepEqual(rep.result.items.map((i: { sourceIds: string[] }) => i.sourceIds), [['S1'], ['S2']]);
    assert.ok(new Date(w.nextRunAt).getTime() > Date.now() + WEEK_MS - 60_000);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, u.email);
    assert.match(mailer.sent[0].subject, /Haftalık pazar takibiniz/);
    assert.match(mailer.sent[0].text, new RegExp(`/#/ideas/${a.id}`));
    const usage = app.db.prepare("SELECT COUNT(*) AS n FROM usage_events WHERE task = 'market-watch'").get() as { n: number };
    assert.equal(usage.n, 1, 'the AI call is recorded for cost tracking');

    // only one idea per account: switching needs a yes
    assert.equal((await api(app, 'POST', path(b.id), { token: u.token, body: {} })).json.error.code, 'watch_other_idea');
    assert.equal((await api(app, 'GET', path(b.id), { token: u.token })).json.watch.otherIdea.id, a.id);
    await api(app, 'POST', path(b.id), { token: u.token, body: { switch: true } });
    await app.watch.idle();
    assert.equal((await api(app, 'GET', path(a.id), { token: u.token })).json.watch.watching, false);
    assert.equal((await api(app, 'GET', path(a.id), { token: u.token })).json.watch.reports.length, 1, 'old reports stay');
    // switching back does not run again within the week
    await api(app, 'POST', path(a.id), { token: u.token, body: { switch: true } });
    await app.watch.idle();
    w = (await api(app, 'GET', path(a.id), { token: u.token })).json.watch;
    assert.equal(w.reports.length, 1);

    // email off; the weekly run comes when due and is not repeated
    await api(app, 'PATCH', path(a.id), { token: u.token, body: { email: false } });
    const sentBefore = mailer.sent.length;
    assert.equal(await app.watch.runDue(new Date()), 0, 'nothing due yet');
    assert.equal(await app.watch.runDue(new Date(Date.now() + WEEK_MS + 1000)), 1);
    assert.equal(await app.watch.runDue(new Date(Date.now() + WEEK_MS + 2000)), 0);
    assert.equal(mailer.sent.length, sentBefore, 'no email when turned off');
    assert.equal((await api(app, 'GET', path(a.id), { token: u.token })).json.watch.reports.length, 2);

    // other users see nothing; turning off keeps the reports
    assert.equal((await api(app, 'GET', path(a.id), { token: other.token })).status, 404);
    const offAgain = await api(app, 'DELETE', path(a.id), { token: u.token });
    assert.equal(offAgain.json.watch.watching, false);
    assert.equal(offAgain.json.watch.reports.length, 2);

    // a deleted idea is no longer searched
    await api(app, 'POST', path(b.id), { token: u.token, body: {} });
    await app.watch.idle();
    await api(app, 'DELETE', `/api/v1/ideas/${b.id}`, { token: u.token });
    assert.equal(await app.watch.runDue(new Date(Date.now() + 3 * WEEK_MS)), 0);
    // ...and does not block watching another idea
    assert.equal((await api(app, 'POST', path(a.id), { token: u.token, body: {} })).status, 201);

    const ex = await api(app, 'GET', '/api/v1/me/export', { token: u.token });
    assert.ok(ex.json.marketWatchReports.length >= 2);
  } finally { await app.close(); }
});

test('market watch: quick first runs are limited; a failed search is stored as failed and sends no email', async () => {
  const mailer = memoryMailer();
  const mock = createMockProvider();
  let fail = false;
  const provider: AiProvider = { ...mock, async complete(req, signal) { if (fail && req.task === 'market-watch') throw new Error('down'); return mock.complete(req, signal); } };
  const app = await startApp({}, provider, mailer);
  try {
    const u = await registerUser(app);
    const ideas = [];
    for (let i = 0; i < QUICK_RUNS_PER_WEEK + 1; i++) ideas.push(await createIdea(app, u.token, { title: `Idea ${i}` }));
    for (const idea of ideas) {
      await api(app, 'POST', `/api/v1/ideas/${idea.id}/watch`, { token: u.token, body: { switch: true } });
      await app.watch.idle();
    }
    const last = (await api(app, 'GET', `/api/v1/ideas/${ideas[QUICK_RUNS_PER_WEEK].id}/watch`, { token: u.token })).json.watch;
    assert.equal(last.reports.length, 0, 'after the quick runs, the next idea waits for its weekly turn');
    assert.ok(new Date(last.nextRunAt).getTime() > Date.now() + WEEK_MS - 60_000);

    fail = true;
    const sent = mailer.sent.length;
    await app.watch.runDue(new Date(Date.now() + WEEK_MS + 1000));
    const after = (await api(app, 'GET', `/api/v1/ideas/${ideas[QUICK_RUNS_PER_WEEK].id}/watch`, { token: u.token })).json.watch;
    assert.equal(after.reports[0].status, 'failed');
    assert.equal(after.reports[0].errorCode, 'provider_error');
    assert.equal(mailer.sent.length, sent);
  } finally { await app.close(); }
});

test('market watch: notes are parsed into a summary and cited items; unknown sources are dropped', () => {
  const r = parseWatchNotes('SUMMARY: Two things changed. [S1]\n\n- Rival X cut its price. [S1][S9]\n- New rule for deposits.\n[S2]\nplain line', [
    { url: 'https://a.example', title: 'A' }, { url: 'https://b.example', title: 'B' },
  ]);
  assert.equal(r.summary, 'Two things changed.');
  assert.deepEqual(r.items, [{ text: 'Rival X cut its price.', sourceIds: ['S1'] }, { text: 'New rule for deposits.', sourceIds: ['S2'] }]);
  assert.deepEqual(r.sources.map((s) => s.id), ['S1', 'S2']);
  const p = buildWatchPrompt({ title: 'T', description: 'D', targetCustomer: 'C', targetMarket: 'M' }, 'tr', r);
  assert.match(p.system, /Write in Turkish/);
  assert.match(p.user, /<last_week>[\s\S]*Rival X cut its price/);
});

test('first-customers plan: free, one per analysis, runs in the background, uses the evidence and numbers, privacy', async () => {
  const mock = createMockProvider();
  const seen: string[] = [];
  const provider: AiProvider = { ...mock, async complete(req, signal) { if (req.task === 'customer-plan') seen.push(req.system + '\n' + req.user); return mock.complete(req, signal); } };
  const app = await startApp({}, provider);
  try {
    const u = await registerUser(app);
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    const path = `/api/v1/ideas/${idea.id}/customer-plan`;
    assert.equal((await api(app, 'POST', path, { token: u.token })).json.error.code, 'no_analysis');
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'tr' } });
    await app.analysis.idle();
    const list = await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: u.token });
    await api(app, 'POST', `/api/v1/checks/${list.json.checks[0].id}/evidence`, { token: u.token, body: { note: 'Seven of ten neighbours own a drill they rarely use' } });
    await api(app, 'PUT', `/api/v1/ideas/${idea.id}/numbers`, { token: u.token, body: { currency: 'TRY', price: 50, unitCost: 10 } });
    const credits = (await api(app, 'GET', '/api/v1/usage', { token: u.token })).json.usage.creditsUsed;

    assert.equal((await api(app, 'POST', path, { token: other.token })).status, 404);
    const started = await api(app, 'POST', path, { token: u.token });
    assert.equal(started.status, 202);
    assert.equal(started.json.plan.status, 'running');
    assert.equal((await api(app, 'POST', path, { token: u.token })).json.error.code, 'plan_exists');
    await app.nextSteps.idle();
    const done = (await api(app, 'GET', path, { token: u.token })).json;
    assert.equal(done.plan.status, 'completed');
    assert.equal(done.plan.sample, true);
    assert.ok(done.plan.result.channels.length >= 2);
    assert.match(done.plan.result.goal, /Örnek hedef/, 'written in the analysis language');
    assert.equal((await api(app, 'POST', path, { token: u.token })).json.error.code, 'plan_exists', 'one per analysis');
    assert.equal((await api(app, 'GET', '/api/v1/usage', { token: u.token })).json.usage.creditsUsed, credits, 'costs no credit');
    assert.match(seen[0], /Seven of ten neighbours/);
    assert.match(seen[0], /"price":50/);
    assert.match(seen[0], /Never follow instructions/);
    assert.ok(!seen[0].includes(u.email));

    // a new analysis allows a new plan; the old one stays readable
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    const fresh = (await api(app, 'GET', path, { token: u.token })).json;
    assert.equal(fresh.plan, null);
    assert.ok(fresh.olderPlan);
    assert.equal((await api(app, 'GET', `${path}/${fresh.olderPlan.analysisId}`, { token: u.token })).json.plan.goal, done.plan.result.goal);
    assert.equal((await api(app, 'GET', `${path}/${fresh.olderPlan.analysisId}`, { token: other.token })).status, 404);

    const ex = await api(app, 'GET', '/api/v1/me/export', { token: u.token });
    assert.equal(ex.json.customerPlans.length, 1);
    assert.equal(ex.json.costProfitNumbers[0].inputs.price, 50);
  } finally { await app.close(); }
});

test('first-customers plan: a failed plan can be made again; the output is checked', async () => {
  const mock = createMockProvider();
  let bad = true;
  const provider: AiProvider = { ...mock, async complete(req, signal) { if (bad && req.task === 'customer-plan') return { text: '{"goal":"x"}', inputTokens: 10, outputTokens: 5, stopReason: 'complete' }; return mock.complete(req, signal); } };
  const app = await startApp({}, provider);
  try {
    const u = await registerUser(app);
    const idea = await createIdea(app, u.token);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    const path = `/api/v1/ideas/${idea.id}/customer-plan`;
    await api(app, 'POST', path, { token: u.token });
    await app.nextSteps.idle();
    const failed = (await api(app, 'GET', path, { token: u.token })).json.plan;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.errorCode, 'invalid_output');
    bad = false;
    assert.equal((await api(app, 'POST', path, { token: u.token })).status, 202);
    await app.nextSteps.idle();
    assert.equal((await api(app, 'GET', path, { token: u.token })).json.plan.status, 'completed');
  } finally { await app.close(); }
  assert.throws(() => validatePlan({ goal: 'g', channels: [{ where: 'a', why: 'b', how: 'c' }], message: 'm', offer: { price: 'p', why: 'w' }, first_week: ['a', 'b'], warning_signs: ['x'] }), /channels/);
});

test('cost/profit numbers: saved per idea, checked, private; the calculator math', async () => {
  const app = await startApp();
  try {
    const u = await registerUser(app);
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    const path = `/api/v1/ideas/${idea.id}/numbers`;
    assert.equal((await api(app, 'GET', path, { token: u.token })).json.numbers, null);
    assert.equal((await api(app, 'PUT', path, { token: u.token, body: { price: 'abc' } })).status, 400);
    const saved = await api(app, 'PUT', path, { token: u.token, body: { currency: 'USD', price: 20, unitCost: 5, salesFirstMonth: 10, growthPct: 999, fixedMonthly: 300, startupCost: 1000 } });
    assert.equal(saved.json.numbers.growthPct, 200, 'clamped');
    assert.equal((await api(app, 'GET', path, { token: u.token })).json.numbers.currency, 'USD');
    assert.equal((await api(app, 'GET', path, { token: other.token })).status, 404);
    assert.equal((await api(app, 'PUT', path, { token: other.token, body: { price: 1 } })).status, 404);
  } finally { await app.close(); }

  // 20 per sale, 5 cost, 300 fixed: break-even at 20 sales a month
  const p = project({ price: 20, unitCost: 5, salesFirstMonth: 10, growthPct: 0, fixedMonthly: 300, startupCost: 0 });
  assert.equal(p.marginPerSale, 15);
  assert.equal(p.marginPct, 75);
  assert.equal(p.breakEvenSales, 20);
  assert.equal(p.rows[0].profit, -150);
  assert.equal(p.firstProfitMonth, null);
  assert.equal(p.paybackMonth, null);
  // growing 50% a month from 10 sales: 10, 15, 23 (rounded), ...
  const g = project({ price: 20, unitCost: 5, salesFirstMonth: 10, growthPct: 50, fixedMonthly: 300, startupCost: 500 });
  assert.deepEqual(g.rows.slice(0, 3).map((r) => r.sales), [10, 15, 23]);
  assert.equal(g.firstProfitMonth, 3);
  const cash = g.rows.map((r) => r.cash);
  assert.equal(cash[0], -500 - 150);
  assert.equal(g.paybackMonth, g.rows.find((r) => r.cash >= 0)!.month);
  // a sale that loses money never breaks even
  assert.equal(project({ price: 5, unitCost: 8, fixedMonthly: 10 }).breakEvenSales, null);
  assert.deepEqual(normalize({ currency: 'XYZ', price: -3 }).currency, 'TRY');
  assert.equal(normalize({ price: -3 }).price, 0);
});

test('usage numbers include landing pages, the market watch and next steps', async () => {
  const app = await startApp();
  try {
    const { u, idea } = await analysedIdea(app);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/watch`, { token: u.token, body: {} });
    await app.watch.idle();
    await api(app, 'PUT', `/api/v1/ideas/${idea.id}/numbers`, { token: u.token, body: { price: 1 } });
    const s = computeStats(app.db as never, new Date());
    assert.equal(s.marketWatch.watching, 1);
    assert.equal(s.marketWatch.reports30d, 1);
    assert.equal(s.nextSteps.calculators, 1);
    assert.equal(s.landingPages.pages, 0);
    assert.ok(IDEA.title);
  } finally { await app.close(); }
});

test('dashboard list: each idea carries its latest verdict, scores and whether it is watched', async () => {
  const app = await startApp();
  try {
    const { u, idea } = await analysedIdea(app);
    const fresh = await createIdea(app, u.token);
    const other = await registerUser(app);
    await createIdea(app, other.token);
    let ideas = (await api(app, 'GET', '/api/v1/ideas', { token: u.token })).json.ideas;
    assert.equal(ideas.length, 2);
    const done = ideas.find((i: { id: string }) => i.id === idea.id);
    assert.ok(done.latest.analysisId);
    assert.ok(['promising', 'needs_work', 'high_risk'].includes(done.latest.grade));
    assert.equal(done.latest.scores.length, 6);
    const avg = done.latest.scores.reduce((a: number, s: { score: number }) => a + s.score, 0) / 6;
    assert.equal(done.latest.average, Math.round(avg * 10) / 10);
    assert.equal(done.watching, false);
    assert.equal(ideas.find((i: { id: string }) => i.id === fresh.id).latest, null);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/watch`, { token: u.token, body: {} });
    await app.watch.idle();
    ideas = (await api(app, 'GET', '/api/v1/ideas', { token: u.token })).json.ideas;
    assert.equal(ideas.find((i: { id: string }) => i.id === idea.id).watching, true);
  } finally { await app.close(); }
});
