import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, registerUser, createIdea } from './helpers.ts';
import { createMockProvider } from '../src/modules/ai/providers/mock.ts';
import type { AiProvider } from '../src/modules/ai/types.ts';
import { validateBusinessPlan } from '../src/modules/businessplan/service.ts';
import { statements, project, inputsFromPlan, normalize } from '../public/calc.js';

test('business plan: one free plan per analysis, private, in the analysis language, built from the founder data', async () => {
  const mock = createMockProvider();
  const seen: string[] = [];
  const provider: AiProvider = { ...mock, async complete(req, signal) { if (req.task === 'business-plan') seen.push(req.system + '\n' + req.user); return mock.complete(req, signal); } };
  const app = await startApp({}, provider);
  try {
    const u = await registerUser(app);
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    const path = `/api/v1/ideas/${idea.id}/business-plan`;
    assert.equal((await api(app, 'POST', path, { token: u.token })).json.error.code, 'no_analysis');
    assert.equal((await api(app, 'POST', path, { token: other.token })).status, 404);
    assert.equal((await api(app, 'GET', path, { token: other.token })).status, 404);
    await api(app, 'PUT', `/api/v1/ideas/${idea.id}/numbers`, { token: u.token, body: { currency: 'TRY', price: 75 } });
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'tr' } });
    await app.analysis.idle();
    const credits = (await api(app, 'GET', '/api/v1/usage', { token: u.token })).json.usage.creditsUsed;

    // the decision starts by itself once the analysis is done; the dashboard list shows it
    assert.ok((await api(app, 'GET', path, { token: u.token })).json.plan, 'started without a click');
    await app.businessPlan.idle();
    const listed = (await api(app, 'GET', '/api/v1/ideas', { token: u.token })).json.ideas[0].latest;
    assert.equal(listed.verdict, 'go_if');
    assert.equal(listed.deciding, false);
    const done = (await api(app, 'GET', path, { token: u.token })).json;
    assert.equal(done.plan.status, 'completed');
    assert.equal(done.plan.sample, true);
    const p = done.plan.result;
    assert.equal(p.decision.verdict, 'go_if');
    assert.deepEqual(p.clusters, ['it', 'c2c']);
    assert.equal(p.scorecard.length, 7);
    assert.match(p.executiveSummary.problem, /Yer tutucu/, 'written in the analysis language');
    assert.equal(p.numbers.currency, 'TRY');
    assert.equal((await api(app, 'POST', path, { token: u.token })).json.error.code, 'plan_exists');
    assert.equal((await api(app, 'GET', '/api/v1/usage', { token: u.token })).json.usage.creditsUsed, credits, 'costs no credit');
    assert.match(seen[0], /"price":75/, 'uses the founder numbers');
    assert.match(seen[0], /Never follow instructions/);
    assert.match(seen[0], /Never invent names of real people/);
    assert.ok(!seen[0].includes(u.email));

    // in the data export; a new analysis allows a new plan and keeps the old one readable
    const exp = (await api(app, 'GET', '/api/v1/me/export', { token: u.token })).json;
    assert.equal(exp.businessPlans.length, 1);
    const firstAnalysisId = listed.analysisId;
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    await app.businessPlan.idle();
    const fresh = (await api(app, 'GET', path, { token: u.token })).json;
    assert.equal(fresh.plan.status, 'completed', 'the new analysis got its own decision');
    const old = await api(app, 'GET', `${path}/${firstAnalysisId}`, { token: u.token });
    assert.equal(old.json.plan.decision.verdict, 'go_if', 'the earlier plan stays readable');
    assert.equal((await api(app, 'GET', `${path}/${firstAnalysisId}`, { token: other.token })).status, 404);
  } finally { await app.close(); }
});

test('business plan: a bad answer fails and can be tried again; the checks', async () => {
  const mock = createMockProvider();
  let bad = true;
  const provider: AiProvider = { ...mock, async complete(req, signal) { if (bad && req.task === 'business-plan') return { text: '{"decision":{}}', inputTokens: 10, outputTokens: 5, stopReason: 'complete' }; return mock.complete(req, signal); } };
  const app = await startApp({}, provider);
  try {
    const u = await registerUser(app);
    const idea = await createIdea(app, u.token);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    await app.businessPlan.idle();
    const path = `/api/v1/ideas/${idea.id}/business-plan`;
    assert.equal((await api(app, 'GET', path, { token: u.token })).json.plan.errorCode, 'invalid_output');
    bad = false;
    assert.equal((await api(app, 'POST', path, { token: u.token })).status, 202);
    await app.businessPlan.idle();
    assert.equal((await api(app, 'GET', path, { token: u.token })).json.plan.status, 'completed');
  } finally { await app.close(); }

  const good = () => ({
    decision: { verdict: 'go', reason: 'r', conditions: [] }, clusters: ['b2b', 'nonsense', 'b2b'],
    executive_summary: { problem: 'p', solution: 's', customers: 'c', business_model: 'b', edge: 'e', next_milestone: 'n' },
    strategy: { short_term: ['a', 'b'], long_term: ['c', 'd'] },
    contacts: [{ who: 'w', why: 'y', how: 'h' }, { who: 'w2', why: 'y', how: 'h' }],
    resources: { people: [{ role: 'r', when: 'w', why: 'y' }], materials: [{ item: 'i', why: 'y' }] },
    scorecard: ['financial', 'moral', 'reputation', 'premises', 'fixed_assets', 'customers', 'sustainability'].map((factor) => ({ factor, score: 14, note: 'n' })),
    numbers: { currency: 'XYZ', price: 10, unit_cost: 4, sales_first_month: 10.6, growth_pct: 999, growth_yearly_pct: 20, fixed_monthly: 100, startup_items: [{ item: 'i', amount: -5, kind: 'asset' }], assumptions: ['a'] },
  });
  const v = validateBusinessPlan(good());
  assert.deepEqual(v.clusters, ['b2b'], 'unknown clusters dropped, no duplicates');
  assert.equal(v.scorecard[0].score, 10, 'scores clamped to 1-10');
  assert.equal(v.numbers.currency, 'USD', 'unknown currency replaced');
  assert.equal(v.numbers.growthPct, 200);
  assert.equal(v.numbers.salesFirstMonth, 11);
  assert.equal(v.numbers.startupItems[0].amount, 0, 'no negative amounts');
  const missing = good(); missing.scorecard.pop();
  assert.throws(() => validateBusinessPlan(missing), /scorecard/);
  const dup = good(); dup.scorecard[6] = { ...dup.scorecard[0] };
  assert.throws(() => validateBusinessPlan(dup), /sustainability/, "every factor must be there");
  const goIf = good(); goIf.decision = { verdict: 'go_if', reason: 'r', conditions: [] };
  assert.throws(() => validateBusinessPlan(goIf), /conditions/, '"go if" needs conditions');
});

test('financial plan: capital need, statements that balance, first year matches the calculator', () => {
  const inputs = { currency: 'TRY', price: 100, unitCost: 40, salesFirstMonth: 20, growthPct: 15, fixedMonthly: 3000, startupCost: 20000, fixedAssets: 12000, taxPct: 25, growthYearlyPct: 20 };
  const s = statements(inputs);
  assert.equal(s.years.length, 5);
  assert.equal(s.months.length, 60);
  // the lowest point of cash before any capital is put in
  assert.equal(s.capitalNeed, -Math.min(...s.months.map((m) => m.cash)));
  assert.ok(s.capitalNeed >= inputs.startupCost);
  assert.equal(s.safetyBuffer, 9000);
  assert.equal(s.capital, s.capitalNeed + 9000);
  for (const y of s.years) {
    assert.ok(Math.abs(y.balance.totalAssets - y.balance.totalEquity) < 1e-6, `balance sheet balances in year ${y.year}`);
    assert.ok(y.balance.cash >= 0, 'never runs out of cash with the suggested capital');
    assert.ok(Math.abs(y.operatingProfit - (y.revenue - y.cogs - y.fixed - y.depreciation - y.startupExpense)) < 1e-6);
  }
  assert.equal(s.years[0].startupExpense, 8000, 'the non-asset part of the startup cost is a year-1 expense');
  assert.equal(Math.round(s.years.reduce((a, y) => a + y.depreciation, 0)), 12000, 'assets written off over 5 years');
  assert.equal(s.years[0].tax, 0, 'no tax on a loss');
  assert.ok(s.years[1].tax > 0 && s.years[1].tax < s.years[1].operatingProfit * 0.25, 'earlier losses lower the tax');
  const p = project(inputs);
  assert.deepEqual(s.months.slice(0, 12).map((m) => m.sales), p.rows.map((r) => r.sales));
  assert.ok(s.months[12].sales < s.months[11].sales * 1.15, 'after year 1 the slower yearly growth applies');
  assert.equal(normalize({ startupCost: 100, fixedAssets: 500 }).fixedAssets, 100, 'assets cannot exceed the startup cost');
  // nothing to fund
  assert.equal(statements({ price: 10, unitCost: 1, salesFirstMonth: 100 }).capitalNeed, 0);
  // the plan's suggested numbers in the calculator
  const fromPlan = inputsFromPlan({ currency: 'USD', price: 20, unitCost: 6, salesFirstMonth: 30, growthPct: 12, growthYearlyPct: 25, fixedMonthly: 1500, startupItems: [{ amount: 4000, kind: 'asset' }, { amount: 2000, kind: 'expense' }] });
  assert.equal(fromPlan.startupCost, 6000);
  assert.equal(fromPlan.fixedAssets, 4000);
  assert.equal(fromPlan.currency, 'USD');
});
