import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, registerUser, createIdea, IDEA, memoryMailer } from './helpers.ts';
import { computeStats } from '../src/tools/stats.ts';
import { IdentityService } from '../src/modules/identity/service.ts';
import { SurveyService, RESPONSES_PER_IP_PER_HOUR } from '../src/modules/validation/surveys.ts';
import { createMockProvider } from '../src/modules/ai/providers/mock.ts';

test('auth: register, me, login, logout, validation', async () => {
  const app = await startApp();
  try {
    const bad = await api(app, 'POST', '/api/v1/auth/register', { body: { email: 'nope', password: 'correct-horse-battery' } });
    assert.equal(bad.status, 400);
    const weak = await api(app, 'POST', '/api/v1/auth/register', { body: { email: 'a@b.co', password: 'short' } });
    assert.equal(weak.status, 400);
    const u = await registerUser(app);
    const dup = await api(app, 'POST', '/api/v1/auth/register', { body: { email: u.email, password: 'correct-horse-battery' } });
    assert.equal(dup.status, 409);
    assert.equal((await api(app, 'GET', '/api/v1/me')).status, 401);
    assert.equal((await api(app, 'GET', '/api/v1/session')).json.user, null);
    assert.equal((await api(app, 'GET', '/api/v1/session', { token: u.token })).json.user.email, u.email);
    assert.equal((await api(app, 'GET', '/api/v1/me', { token: u.token })).json.user.email, u.email);
    const wrong = await api(app, 'POST', '/api/v1/auth/login', { body: { email: u.email, password: 'wrong-password-123' } });
    assert.equal(wrong.status, 401);
    const login = await api(app, 'POST', '/api/v1/auth/login', { body: { email: u.email, password: 'correct-horse-battery' } });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie') ?? '', /HttpOnly/);
    await api(app, 'POST', '/api/v1/auth/logout', { token: login.json.token });
    assert.equal((await api(app, 'GET', '/api/v1/me', { token: login.json.token })).status, 401);
  } finally { await app.close(); }
});

test('ideas: CRUD, validation, privacy between users', async () => {
  const app = await startApp();
  try {
    const a = await registerUser(app);
    const b = await registerUser(app);
    assert.equal((await api(app, 'POST', '/api/v1/ideas', { token: a.token, body: { title: 'x' } })).status, 400);
    // one short sentence is enough (15 characters), shorter is rejected
    assert.equal((await api(app, 'POST', '/api/v1/ideas', { token: a.token, body: { title: 'Short', description: 'x'.repeat(14) } })).json.error.details.min, 15);
    const short = await api(app, 'POST', '/api/v1/ideas', { token: a.token, body: { title: 'Short', description: 'Food truck app.' } });
    assert.equal(short.status, 201);
    await api(app, 'DELETE', `/api/v1/ideas/${short.json.idea.id}`, { token: a.token });
    const idea = await createIdea(app, a.token);
    assert.equal((await api(app, 'GET', '/api/v1/ideas', { token: a.token })).json.ideas.length, 1);
    // user B cannot see, edit, delete or analyse A's idea; and does not see it in the list
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${idea.id}`, { token: b.token })).status, 404);
    assert.equal((await api(app, 'PUT', `/api/v1/ideas/${idea.id}`, { token: b.token, body: IDEA })).status, 404);
    assert.equal((await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: b.token })).status, 404);
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: b.token, body: {} })).status, 404);
    assert.equal((await api(app, 'GET', '/api/v1/ideas', { token: b.token })).json.ideas.length, 0);
    const upd = await api(app, 'PUT', `/api/v1/ideas/${idea.id}`, { token: a.token, body: { ...IDEA, title: 'Renamed idea' } });
    assert.equal(upd.json.idea.title, 'Renamed idea');
    assert.equal((await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: a.token })).status, 204);
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${idea.id}`, { token: a.token })).status, 404);
  } finally { await app.close(); }
});

test('analysis: end-to-end with the mock provider, history, usage, privacy', async () => {
  const app = await startApp();
  try {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const start = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(start.status, 202);
    await app.analysis.idle();
    const got = await api(app, 'GET', `/api/v1/analyses/${start.json.analysis.id}`, { token: a.token });
    const an = got.json.analysis;
    assert.equal(an.status, 'completed');
    assert.equal(an.provider, 'mock');
    assert.equal(an.result.scores.length, 6);
    // the mock research returns 2 placeholder sources; the mock analysis cites one in the first claim of each list
    assert.equal(an.result.research.status, 'done');
    assert.deepEqual(an.result.sources.map((s: any) => s.id), ['S1', 'S2']);
    assert.equal(an.result.evidence.sourced, 7); // first claim of each of the 7 lists
    assert.equal(an.result.evidence.verified, 0, 'nothing is ever "verified" automatically');
    assert.equal(an.result.market.competitors[0].label, 'sourced');
    assert.deepEqual(an.result.market.competitors[0].sourceIds, ['S2']);
    assert.equal(an.result.market.competitors[1].label, 'assumed');
    assert.equal(an.result.confidence, 'medium', 'half the claims are sourced: medium at most');
    assert.equal(an.ideaSnapshot.title, IDEA.title);
    // history
    const hist = await api(app, 'GET', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token });
    assert.equal(hist.json.analyses.length, 1);
    assert.equal(hist.json.analyses[0].result, null, 'history list stays light');
    // usage
    const u = await api(app, 'GET', '/api/v1/usage', { token: a.token });
    assert.deepEqual([u.json.usage.creditsUsed, u.json.usage.creditsLimit, u.json.usage.creditsRemaining], [1, 3, 2]);
    // another user cannot read it
    assert.equal((await api(app, 'GET', `/api/v1/analyses/${an.id}`, { token: b.token })).status, 404);
    // the idea listing shows analysis count
    assert.equal((await api(app, 'GET', '/api/v1/ideas', { token: a.token })).json.ideas[0].analysisCount, 1);
    // usage was recorded
    const ev = app.db.prepare('SELECT task FROM usage_events WHERE analysis_id = ? ORDER BY created_at').all(an.id) as { task: string }[];
    assert.deepEqual(ev.map((e) => e.task), ['research', 'analysis']);
  } finally { await app.close(); }
});

test('analysis: with research switched off, nothing is sourced and confidence stays low', async () => {
  const app = await startApp({ RESEARCH_ENABLED: '0' });
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const r = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis.result;
    assert.equal(r.research.status, 'off');
    assert.deepEqual(r.sources, []);
    assert.equal(r.evidence.sourced, 0);
    assert.equal(r.confidence, 'low');
    await app.businessPlan.idle();
    // one call for the analysis, one for the GO / NO GO decision that follows it
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM usage_events').get() as { n: number }).n, 2);
  } finally { await app.close(); }
});

test('analysis: a failed research step does not fail the analysis; it runs without sources', async () => {
  const mock = createMockProvider();
  const noSearch = { ...mock, name: 'nosearch', complete: async (req: any, sig: AbortSignal) => { if (req.webSearch) throw new Error('search down'); return mock.complete(req, sig); } };
  const app = await startApp({}, noSearch);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.status, 'completed');
    assert.equal(an.result.research.status, 'failed');
    assert.equal(an.result.evidence.sourced, 0);
    assert.equal(an.creditCharged, 1);
  } finally { await app.close(); }
});

test('analysis: the analysis request carries the JSON schema and the research sources', async () => {
  const mock = createMockProvider();
  const reqs: any[] = [];
  const spy = { ...mock, name: 'spy', complete: async (req: any, sig: AbortSignal) => { reqs.push(req); return mock.complete(req, sig); } };
  const app = await startApp({ RESEARCH_MAX_SEARCHES: '3' }, spy);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    await app.businessPlan.idle();
    assert.deepEqual(reqs.map((r) => r.task), ['research', 'analysis', 'business-plan']);
    assert.deepEqual(reqs[0].webSearch, { maxUses: 3 });
    assert.equal(reqs[0].jsonSchema, undefined);
    assert.equal(reqs[1].webSearch, undefined);
    assert.equal(reqs[1].jsonSchema.type, 'object');
    assert.match(reqs[1].user, /<research>[\s\S]*\[S1\] Mock source 1[\s\S]*\(https:\/\/example\.com\/mock-source-1\)/);
  } finally { await app.close(); }
});

test('refusal: a declined analysis fails as "refused", is not retried and is refunded', async () => {
  let calls = 0;
  const refusing = { name: 'refusing', model: 'x', complete: async () => { calls++; return { text: '', inputTokens: 50, outputTokens: 0, stopReason: 'refused' as const }; } };
  const app = await startApp({}, refusing);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(calls, 1);
    assert.equal(an.errorCode, 'refused');
    assert.equal(an.creditCharged, 0);
    assert.deepEqual((app.db.prepare('SELECT outcome FROM usage_events').all() as { outcome: string }[]).map((e) => e.outcome), ['refused']);
  } finally { await app.close(); }
});

test('cost estimate of an analysis includes web searches', async () => {
  const app = await startApp({ AI_PRICE_INPUT_PER_MTOK: '0', AI_PRICE_OUTPUT_PER_MTOK: '0', AI_PRICE_PER_WEB_SEARCH: '0.01' });
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.costEstimate, 0.02, 'the mock research makes 2 searches');
  } finally { await app.close(); }
});

test('analysis: Turkish output language is passed through', async () => {
  const app = await startApp();
  try {
    const a = await registerUser(app, 'tr');
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} }); // defaults to the user's locale
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.outputLanguage, 'tr');
    assert.match(an.result.summary, /örnek çıktı/);
  } finally { await app.close(); }
});

test('limits: monthly credits, one running analysis, quota enforced', async () => {
  // a provider we can hold open, so the first analysis is provably still running
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const mock = createMockProvider();
  const gated = { name: 'gated', model: 'x', complete: async (req: any, signal: AbortSignal) => { await gate; return mock.complete(req, signal); } };
  const app = await startApp({ FREE_ANALYSES_PER_MONTH: '2' }, gated);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const first = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(first.status, 202);
    const parallel = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(parallel.status, 409);
    assert.equal(parallel.json.error.code, 'analysis_in_progress');
    release();
    await app.analysis.idle();
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} })).status, 202);
    await app.analysis.idle();
    const over = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(over.status, 429);
    assert.equal(over.json.error.code, 'monthly_limit_reached');
    assert.equal((await api(app, 'GET', '/api/v1/usage', { token: a.token })).json.usage.creditsRemaining, 0);
    // another user is not affected by this user's quota
    const b = await registerUser(app);
    const ideaB = await createIdea(app, b.token);
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${ideaB.id}/analyses`, { token: b.token, body: {} })).status, 202);
  } finally { await app.close(); }
});

test('failure: provider error ends the analysis, refunds the credit and is logged', async () => {
  const failing = { name: 'broken', model: 'x', complete: async () => { throw new Error('boom'); } };
  const app = await startApp({}, failing);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.status, 'failed');
    assert.equal(an.errorCode, 'provider_error');
    assert.equal(an.creditCharged, 0);
    assert.equal((await api(app, 'GET', '/api/v1/usage', { token: a.token })).json.usage.creditsUsed, 0);
    const ev = app.db.prepare("SELECT outcome FROM usage_events").all() as { outcome: string }[];
    assert.deepEqual(ev.map((e) => e.outcome), ['provider_error']);
  } finally { await app.close(); }
});

test('failure: invalid model output is retried once, then fails and refunds', async () => {
  let calls = 0;
  const bad = { name: 'bad', model: 'x', complete: async () => { calls++; return { text: '{"nope": true}', inputTokens: 10, outputTokens: 5, stopReason: 'complete' as const }; } };
  const app = await startApp({}, bad);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(calls, 2);
    assert.equal(an.status, 'failed');
    assert.equal(an.errorCode, 'invalid_output');
    assert.equal(an.creditCharged, 0);
    assert.equal(an.inputTokens, 20, 'tokens of both attempts are accounted');
  } finally { await app.close(); }
});

test('global daily token limit blocks new analyses', async () => {
  const app = await startApp({ GLOBAL_DAILY_TOKEN_LIMIT: '1000' });
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    app.usage.record({ userId: a.user.id, analysisId: null, task: 'seed', provider: 'mock', model: 'm', inputTokens: 900, outputTokens: 200, outcome: 'ok' });
    const r = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'ai_capacity_reached');
  } finally { await app.close(); }
});

test('security: foreign Origin rejected, rate limit, JSON only, security headers, no key leakage', async () => {
  const app = await startApp({ MAX_REQUESTS_PER_MINUTE: '8' });
  try {
    const u = await registerUser(app);
    const csrf = await api(app, 'POST', '/api/v1/ideas', { token: u.token, body: IDEA, headers: { origin: 'https://evil.example' } });
    assert.equal(csrf.status, 403);
    const nullOrigin = await api(app, 'POST', '/api/v1/ideas', { token: u.token, body: IDEA, headers: { origin: 'null' } });
    assert.equal(nullOrigin.status, 403, 'an unparseable Origin is rejected, not a server error');
    const form = await fetch(app.base + '/api/v1/ideas', { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(form.status, 415);
    const res = await fetch(app.base + '/api/v1/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    let limited = false;
    for (let i = 0; i < 15; i++) if ((await api(app, 'GET', '/api/v1/health')).status === 429) limited = true;
    assert.ok(limited, 'rate limit kicks in');
  } finally { await app.close(); }
});

test('startup recovery fails interrupted analyses and refunds them', async () => {
  const app = await startApp();
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    app.db.prepare("INSERT INTO analyses (id, idea_id, user_id, status, output_language, idea_snapshot, credit_charged, created_at) VALUES ('stuck', ?, ?, 'running', 'en', '{}', 1, ?)").run(idea.id, a.user.id, new Date().toISOString());
    assert.equal(app.analysis.recoverInterrupted(), 1);
    const r = app.db.prepare("SELECT status, credit_charged, error_code FROM analyses WHERE id='stuck'").get() as any;
    assert.deepEqual({ ...r }, { status: 'failed', credit_charged: 0, error_code: 'interrupted' });
  } finally { await app.close(); }
});

test('static: UI is served, traversal blocked, catalogs have identical keys', async () => {
  const app = await startApp();
  try {
    const home = await fetch(app.base + '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<div id="app">/);
    assert.equal((await fetch(app.base + '/../package.json')).status, 404);
    assert.equal((await fetch(app.base + '/%2e%2e/package.json')).status, 404);
    assert.equal((await fetch(app.base + '/nope.txt')).status, 404);
    const en = await (await fetch(app.base + '/locales/en.json')).json();
    const tr = await (await fetch(app.base + '/locales/tr.json')).json();
    assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort());
    // every placeholder used in English is also present in the Turkish text
    for (const k of Object.keys(en)) {
      const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
      assert.equal(ph(tr[k]), ph(en[k]), `placeholders differ for ${k}`);
    }
  } finally { await app.close(); }
});

test('UI text: every translation key used by app.js exists in both languages', async () => {
  const { readFileSync } = await import('node:fs');
  const { DIMENSIONS, GRADES, IDEA_TYPES, RISK_CATEGORIES, RISK_LEVELS } = await import('../src/modules/analysis/schema.ts');
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const used = new Set<string>();
  for (const m of src.matchAll(/\bt\('([\w.]+)'/g)) if (!m[1].endsWith('.')) used.add(m[1]); // 'err.' + code style prefixes are covered by the lists below
  used.add('lang.en'); used.add('lang.tr');
  for (const m of src.matchAll(/\[\s*'((?:idea|an)\.[\w]+)'/g)) used.add(m[1]); // keys passed in lists
  for (const m of src.matchAll(/'(idea\.\w+)'/g)) used.add(m[1]);
  for (const d of DIMENSIONS) used.add('dim.' + d);
  for (const g of GRADES) used.add('grade.' + g);
  for (const x of IDEA_TYPES) used.add('type.' + x);
  for (const x of RISK_CATEGORIES) used.add('risk.cat.' + x);
  for (const x of RISK_LEVELS) used.add('risk.level.' + x);
  const { LABELS } = await import('../src/modules/analysis/schema.ts');
  for (const x of LABELS) used.add('label.' + x);
  for (const x of ['low', 'medium', 'high']) used.add('conf.' + x);
  for (const x of ['queued', 'running', 'completed', 'failed']) used.add('status.' + x);
  for (const x of ['strengths', 'weaknesses', 'opportunities', 'threats']) used.add('swot.' + x);
  for (const x of ['provider_error', 'invalid_output', 'output_truncated', 'refused', 'ai_capacity_reached', 'analysis_budget_exceeded', 'interrupted']) used.add('fail.' + x);
  for (const x of ['invalid_login', 'email_taken', 'invalid_email', 'password_length', 'monthly_limit_reached', 'analysis_in_progress', 'ai_capacity_reached', 'rate_limited', 'not_found']) used.add('err.' + x);
  const en = JSON.parse(readFileSync(new URL('../public/locales/en.json', import.meta.url), 'utf8'));
  const tr = JSON.parse(readFileSync(new URL('../public/locales/tr.json', import.meta.url), 'utf8'));
  const missing = [...used].filter((k) => !(k in en) || !(k in tr));
  assert.deepEqual(missing, []);
  assert.ok(used.size > 60);
});

test('truncated AI output: analysis fails clearly, no retry, tokens recorded, credit refunded', async () => {
  let calls = 0;
  const cut = { name: 'cut', model: 'x', complete: async () => { calls++; return { text: '{"classification": {"type": "b2b", "sec', inputTokens: 300, outputTokens: 4000, stopReason: 'truncated' as const }; } };
  const app = await startApp({}, cut);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(calls, 1, 'a cut-off answer is not retried');
    assert.equal(an.status, 'failed');
    assert.equal(an.errorCode, 'output_truncated');
    assert.equal(an.creditCharged, 0);
    assert.deepEqual([an.inputTokens, an.outputTokens], [300, 4000], 'real token usage is still accounted');
    const ev = app.db.prepare('SELECT outcome, output_tokens FROM usage_events').all() as { outcome: string; output_tokens: number }[];
    assert.deepEqual(ev.map((e) => ({ ...e })), [{ outcome: 'truncated', output_tokens: 4000 }]);
  } finally { await app.close(); }
});

test('mock provider honours the output limit: a tiny cap makes a real analysis fail as truncated', async () => {
  const app = await startApp({ MAX_OUTPUT_TOKENS_PER_ANALYSIS: '100' });
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${s.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.errorCode, 'output_truncated');
  } finally { await app.close(); }
});

test('model settings: tier models and the model stored with the analysis', async () => {
  const seen: string[] = [];
  const mock = createMockProvider();
  const spy = { name: 'spy', model: 'provider-default', complete: async (req: any, signal: AbortSignal) => { seen.push(req.model); return mock.complete(req, signal); } };
  // configured models are used (analysis runs on the "standard" tier)
  const app = await startApp({ AI_MODEL: 'base-model', AI_MODEL_STANDARD: 'standard-model', AI_MODEL_LIGHT: 'light-model' }, spy);
  try {
    const a = await registerUser(app);
    const idea = await createIdea(app, a.token);
    const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    assert.equal(s.json.analysis.model, 'standard-model');
    await app.analysis.idle();
    await app.businessPlan.idle();
    assert.deepEqual(seen, ['standard-model', 'standard-model'], 'the analysis and the decision after it');
    assert.equal(app.cfg.ai.models.strong, 'base-model', 'tiers without their own setting fall back to AI_MODEL');
  } finally { await app.close(); }
  // nothing configured: the provider's own default model is used
  seen.length = 0;
  const app2 = await startApp({}, spy);
  try {
    const a = await registerUser(app2);
    const idea = await createIdea(app2, a.token);
    await api(app2, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: {} });
    await app2.analysis.idle();
    await app2.businessPlan.idle();
    assert.deepEqual(seen, ['provider-default', 'provider-default']);
  } finally { await app2.close(); }
});

test('cost estimate uses the price of the tier; unset price means unknown, never invented', async () => {
  const app = await startApp({ AI_PRICE_INPUT_PER_MTOK: '3', AI_PRICE_OUTPUT_PER_MTOK: '15', AI_PRICE_OUTPUT_PER_MTOK_STRONG: '75', AI_PRICE_INPUT_PER_MTOK_LIGHT: '1' });
  try {
    const u = app.usage;
    assert.equal(u.estimateCost(1_000_000, 1_000_000, 'standard'), 18);
    assert.equal(u.estimateCost(1_000_000, 1_000_000, 'strong'), 78);
    assert.equal(u.estimateCost(1_000_000, 1_000_000, 'light'), 16);
  } finally { await app.close(); }
  const none = await startApp({ AI_PRICE_INPUT_PER_MTOK: '3' }); // output price missing
  try { assert.equal(none.usage.estimateCost(1000, 1000), null); } finally { await none.close(); }
});

// ---------- validation tracker ----------
async function analysed(app: any, token: string) {
  const idea = await createIdea(app, token);
  const s = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token, body: {} });
  await app.analysis.idle();
  return { idea, analysisId: s.json.analysis.id as string };
}

test('validation: checks come from the analysis, evidence and outcomes are recorded, other users see nothing', async () => {
  const app = await startApp();
  try {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const bare = await createIdea(app, a.token);
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${bare.id}/checks/from-analysis`, { token: a.token })).json.error.code, 'no_analysis');
    const { idea } = await analysed(app, a.token);
    const made = await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: a.token });
    assert.equal(made.status, 201);
    assert.equal(made.json.checks.length, 2);
    const [c1] = made.json.checks;
    assert.deepEqual([c1.method, c1.status, c1.script.length, c1.action.length > 0], ['interview', 'todo', 2, true]);
    assert.deepEqual(made.json.progress, { done: 0, total: 2 });
    assert.deepEqual(made.json.update, { evidenceChecks: 0, freeAvailable: true });
    // running it again adds no duplicates
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: a.token })).json.checks.length, 2);
    // privacy
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${idea.id}/checks`, { token: b.token })).status, 404);
    assert.equal((await api(app, 'PATCH', `/api/v1/checks/${c1.id}`, { token: b.token, body: { status: 'done' } })).status, 404);
    assert.equal((await api(app, 'POST', `/api/v1/checks/${c1.id}/evidence`, { token: b.token, body: { note: 'sneaky' } })).status, 404);
    // evidence moves a check to "doing"; an outcome marks it done
    assert.equal((await api(app, 'POST', `/api/v1/checks/${c1.id}/evidence`, { token: a.token, body: { note: 'x' } })).status, 400);
    const ev = await api(app, 'POST', `/api/v1/checks/${c1.id}/evidence`, { token: a.token, body: { note: 'Asked 8 students: 5 interested, 2 would pay.' } });
    assert.equal(ev.status, 201);
    assert.deepEqual([ev.json.check.status, ev.json.check.evidence.length], ['doing', 1]);
    assert.equal((await api(app, 'PATCH', `/api/v1/checks/${c1.id}`, { token: a.token, body: { outcome: 'amazing' } })).status, 400);
    const done = await api(app, 'PATCH', `/api/v1/checks/${c1.id}`, { token: a.token, body: { outcome: 'supports' } });
    assert.deepEqual([done.json.check.status, done.json.check.outcome, !!done.json.check.completedAt], ['done', 'supports', true]);
    // the founder's own check
    const own = await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks`, { token: a.token, body: { question: 'Will landlords list rooms for free?' } });
    assert.equal(own.json.checks.length, 3);
    assert.deepEqual(own.json.progress, { done: 1, total: 3 });
    assert.equal(own.json.update.evidenceChecks, 1);
    // removing evidence
    const removed = await api(app, 'DELETE', `/api/v1/evidence/${ev.json.check.evidence[0].id}`, { token: a.token });
    assert.equal(removed.json.check.evidence.length, 0);
    // a deleted idea hides its checks
    await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: a.token });
    assert.equal((await api(app, 'PATCH', `/api/v1/checks/${c1.id}`, { token: a.token, body: { status: 'todo' } })).status, 404);
  } finally { await app.close(); }
});

test('evidence update: verified claims, score changes, no new web search, one free update per idea per month', async () => {
  const app = await startApp({ FREE_ANALYSES_PER_MONTH: '2' });
  try {
    const a = await registerUser(app);
    const { idea, analysisId } = await analysed(app, a.token); // credit 1 of 2
    // nothing to update with yet
    assert.equal((await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } })).json.error.code, 'no_evidence');
    const checks = (await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: a.token })).json.checks;
    await api(app, 'POST', `/api/v1/checks/${checks[0].id}/evidence`, { token: a.token, body: { note: 'Asked 8 students: 5 interested, 2 would pay.' } });
    await api(app, 'PATCH', `/api/v1/checks/${checks[0].id}`, { token: a.token, body: { outcome: 'supports' } });

    const up = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } });
    assert.equal(up.status, 202);
    assert.equal(up.json.analysis.creditCharged, 0, 'the first update this month is free');
    await app.analysis.idle();
    const an = (await api(app, 'GET', `/api/v1/analyses/${up.json.analysis.id}`, { token: a.token })).json.analysis;
    assert.equal(an.status, 'completed');
    assert.equal(an.result.evidence.verified, 7, 'claims citing E1 are verified');
    assert.deepEqual(an.result.market.targetAudience[0].evidenceIds, ['E1']);
    assert.equal(an.result.market.targetAudience[1].label, 'assumed');
    assert.equal(an.ideaSnapshot.evidenceUpdate.evidence[0].notes[0], 'Asked 8 students: 5 interested, 2 would pay.');
    assert.equal(an.ideaSnapshot.evidenceUpdate.previousAnalysisId, analysisId);
    assert.deepEqual(an.result.sources.map((s: any) => s.id), ['S1', 'S2'], 'sources of the previous analysis are kept');
    // what changed
    assert.equal(an.previousScores.length, 6);
    for (const s of an.result.scores) assert.equal(s.score, an.previousScores.find((p: any) => p.dimension === s.dimension).score + 1);
    // no new research for an update
    assert.deepEqual((app.db.prepare('SELECT task FROM usage_events WHERE analysis_id = ?').all(an.id) as { task: string }[]).map((e) => e.task), ['analysis']);
    assert.equal((await api(app, 'GET', '/api/v1/usage', { token: a.token })).json.usage.creditsUsed, 1);
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${idea.id}/checks`, { token: a.token })).json.update.freeAvailable, false);

    // the second update this month costs a credit (2 of 2), the third is over the limit
    const second = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } });
    assert.equal(second.json.analysis.creditCharged, 1);
    await app.analysis.idle();
    const third = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } });
    assert.equal(third.json.error.code, 'monthly_limit_reached');
  } finally { await app.close(); }
});

test('evidence update: the free update works even when the monthly credits are used up; a failed update does not use it', async () => {
  let fail = false;
  const mock = createMockProvider();
  const flaky = { ...mock, name: 'flaky', complete: async (req: any, sig: AbortSignal) => { if (fail) throw new Error('down'); return mock.complete(req, sig); } };
  const app = await startApp({ FREE_ANALYSES_PER_MONTH: '1' }, flaky);
  try {
    const a = await registerUser(app);
    const { idea } = await analysed(app, a.token); // uses the only credit
    const checks = (await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: a.token })).json.checks;
    await api(app, 'POST', `/api/v1/checks/${checks[1].id}/evidence`, { token: a.token, body: { note: 'Most people use WhatsApp groups today.' } });
    fail = true;
    const broken = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } });
    assert.equal(broken.status, 202);
    await app.analysis.idle();
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${idea.id}/checks`, { token: a.token })).json.update.freeAvailable, true, 'a failed update does not use the free one');
    fail = false;
    const ok = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: a.token, body: { mode: 'evidence' } });
    assert.equal(ok.status, 202);
    assert.equal(ok.json.analysis.creditCharged, 0);
  } finally { await app.close(); }
});

test('database: migrations 2 to 7 (validation, surveys, shared reports, landing pages / watch / next steps, grill / pivots / Pro list, business plans) are applied', async () => {
  const app = await startApp();
  try {
    const v = app.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number };
    assert.equal(v.v, 7);
    const tables = (app.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of ['checks', 'evidence', 'surveys', 'survey_responses', 'report_shares', 'landing_pages', 'landing_signups', 'market_watches', 'watch_reports', 'customer_plans', 'idea_numbers', 'grill_sessions', 'pivot_sets', 'pro_interest', 'business_plans']) assert.ok(tables.includes(t), t);
  } finally { await app.close(); }
});

const linkToken = (text: string) => decodeURIComponent(/#\/reset\?token=([^\s]+)/.exec(text)![1]);

test('password reset: same answer for unknown emails, one-time link, all sessions signed out, per-email limit', async () => {
  const mailer = memoryMailer();
  const app = await startApp({ APP_URL: 'https://nexora.example' }, undefined, mailer);
  try {
    const u = await registerUser(app);
    const unknown = await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: 'nobody@example.com' } });
    assert.equal(unknown.status, 204);
    assert.equal(mailer.sent.length, 0);
    assert.equal((await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: 'not-an-email' } })).status, 400);

    const r = await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: u.email.toUpperCase() } });
    assert.equal(r.status, 204);
    await new Promise((res) => setImmediate(res));
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, u.email);
    assert.match(mailer.sent[0].text, /^[\s\S]*https:\/\/nexora\.example\/#\/reset\?token=/);
    const token = linkToken(mailer.sent[0].text);

    // a changed signature or an expired time is refused
    const [id, exp, sig] = token.split('.');
    for (const bad of [`${id}.${exp}.${sig.slice(0, -2)}xx`, `${id}.${Number(exp) + 1000}.${sig}`, `${id}.1.${sig}`, 'garbage']) {
      assert.equal((await api(app, 'POST', '/api/v1/auth/reset', { body: { token: bad, password: 'a-brand-new-password' } })).json.error.code, 'invalid_reset_link');
    }
    assert.equal((await api(app, 'POST', '/api/v1/auth/reset', { body: { token, password: 'short' } })).json.error.code, 'password_length');

    const ok = await api(app, 'POST', '/api/v1/auth/reset', { body: { token, password: 'a-brand-new-password' } });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.token);
    assert.equal((await api(app, 'GET', '/api/v1/me', { token: u.token })).status, 401, 'old session signed out');
    assert.equal((await api(app, 'GET', '/api/v1/me', { token: ok.json.token })).status, 200);
    assert.equal((await api(app, 'POST', '/api/v1/auth/login', { body: { email: u.email, password: 'correct-horse-battery' } })).status, 401);
    assert.equal((await api(app, 'POST', '/api/v1/auth/login', { body: { email: u.email, password: 'a-brand-new-password' } })).status, 200);
    // the link works once: the password changed, so its signature no longer matches
    assert.equal((await api(app, 'POST', '/api/v1/auth/reset', { body: { token, password: 'yet-another-password' } })).json.error.code, 'invalid_reset_link');

    // at most 5 requests per minute per IP address
    for (let i = 0; i < 2; i++) assert.equal((await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: 'nobody@example.com' } })).status, 204);
    assert.equal((await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: 'nobody@example.com' } })).status, 429);

    // at most 3 emails per address per hour, from any IP (the caller is not told)
    const direct = memoryMailer();
    const identity = new IdentityService(app.db, { mailer: direct });
    for (let i = 0; i < 4; i++) await identity.requestPasswordReset(u.email);
    await new Promise((res) => setImmediate(res));
    assert.equal(direct.sent.length, 3);
  } finally { await app.close(); }
});

test('reset email is written in the user\'s language', async () => {
  const mailer = memoryMailer();
  const app = await startApp({}, undefined, mailer);
  try {
    const u = await registerUser(app, 'tr');
    await api(app, 'POST', '/api/v1/auth/forgot', { body: { email: u.email } });
    await new Promise((res) => setImmediate(res));
    assert.match(mailer.sent[0].subject, /şifrenizi/);
  } finally { await app.close(); }
});

test('account: change password, download data, delete account with everything in it', async () => {
  const app = await startApp();
  try {
    const u = await registerUser(app);
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    const otherIdea = await createIdea(app, other.token);
    const a = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: u.token });

    // change password
    assert.equal((await api(app, 'POST', '/api/v1/me/password', { token: u.token, body: { current: 'wrong-password-1', password: 'a-new-password-123' } })).json.error.code, 'wrong_password');
    const ch = await api(app, 'POST', '/api/v1/me/password', { token: u.token, body: { current: 'correct-horse-battery', password: 'a-new-password-123' } });
    assert.equal(ch.status, 200);
    assert.equal((await api(app, 'GET', '/api/v1/me', { token: u.token })).status, 401, 'other sessions signed out');
    const token = ch.json.token as string;

    // export
    const ex = await api(app, 'GET', '/api/v1/me/export', { token });
    assert.equal(ex.status, 200);
    assert.match(ex.headers.get('content-disposition') ?? '', /attachment; filename="nexora-data-/);
    assert.equal(ex.json.account.email, u.email);
    assert.equal(ex.json.ideas.length, 1);
    assert.equal(ex.json.analyses[0].id, a.json.analysis.id);
    assert.equal(typeof ex.json.analyses[0].result, 'object');
    assert.equal(ex.json.checks.length, 2);
    assert.ok(Array.isArray(ex.json.checks[0].script));
    const raw = JSON.stringify(ex.json);
    assert.ok(!raw.includes('scrypt$'), 'no password hash');
    assert.ok(!raw.includes(otherIdea.id), 'nothing from other users');
    assert.equal((await api(app, 'GET', '/api/v1/me/export')).status, 401);

    // delete
    assert.equal((await api(app, 'POST', '/api/v1/me/delete', { token, body: { password: 'wrong-password-1' } })).json.error.code, 'wrong_password');
    const del = await api(app, 'POST', '/api/v1/me/delete', { token, body: { password: 'a-new-password-123' } });
    assert.equal(del.status, 204);
    assert.match(del.headers.get('set-cookie') ?? '', /Max-Age=0/);
    assert.equal((await api(app, 'GET', '/api/v1/me', { token })).status, 401);
    assert.equal((await api(app, 'POST', '/api/v1/auth/login', { body: { email: u.email, password: 'a-new-password-123' } })).status, 401);
    const count = (sql: string) => (app.db.prepare(sql).get(u.user.id) as { n: number }).n;
    for (const tbl of ['ideas', 'analyses', 'checks', 'evidence', 'sessions', 'audit_log', 'usage_events']) assert.equal(count(`SELECT COUNT(*) AS n FROM ${tbl} WHERE user_id = ?`), 0, tbl);
    assert.ok((app.db.prepare("SELECT COUNT(*) AS n FROM usage_events WHERE user_id = 'deleted'").get() as { n: number }).n >= 1, 'AI usage kept, unlinked');
    // the email can be used again; the other user is untouched
    assert.equal((await api(app, 'POST', '/api/v1/auth/register', { body: { email: u.email, password: 'correct-horse-battery' } })).status, 201);
    assert.equal((await api(app, 'GET', `/api/v1/ideas/${otherIdea.id}`, { token: other.token })).status, 200);
  } finally { await app.close(); }
});

test('account: cannot be deleted while an analysis is running', async () => {
  const app = await startApp({}, createMockProvider({ delayMs: 300 }));
  try {
    const u = await registerUser(app);
    const idea = await createIdea(app, u.token);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    assert.equal((await api(app, 'POST', '/api/v1/me/delete', { token: u.token, body: { password: 'correct-horse-battery' } })).json.error.code, 'analysis_in_progress');
    await app.analysis.idle();
    assert.equal((await api(app, 'POST', '/api/v1/me/delete', { token: u.token, body: { password: 'correct-horse-battery' } })).status, 204);
  } finally { await app.close(); }
});

test('usage numbers: activity is recorded once a day; stats count the funnel and returning users', async () => {
  const app = await startApp();
  try {
    const u = await registerUser(app);
    const idea = await createIdea(app, u.token);
    for (let i = 0; i < 3; i++) await api(app, 'GET', '/api/v1/ideas', { token: u.token });
    const active = (app.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ? AND action = 'active'").get(u.user.id) as { n: number }).n;
    assert.equal(active, 1);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    await registerUser(app); // signs up, does nothing else

    // pretend the first user signed up 10 days ago and came back today
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
    app.db.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(tenDaysAgo, u.user.id);
    const s = computeStats(app.db, new Date());
    assert.equal(s.users.total, 2);
    assert.deepEqual([s.funnel.signedUp, s.funnel.createdIdea, s.funnel.analysed, s.funnel.startedChecks, s.funnel.sharedSurvey], [2, 1, 1, 0, 0]);
    assert.deepEqual(s.surveys, { created: 0, answers: 0, answers7d: 0 });
    assert.deepEqual(s.retention.week1, { eligible: 1, returned: 1 });
    assert.equal(s.analyses.completed30d, 1);
    assert.equal(s.cohorts.reduce((x, c) => x + c.signups, 0), 2);
    assert.ok(!JSON.stringify(s).includes(u.email), 'no emails in the numbers');
  } finally { await app.close(); }
});

test('survey link: public page, anonymous answers, limits, closing, evidence for the update, privacy', async () => {
  const app = await startApp();
  try {
    const u = await registerUser(app, 'tr');
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    await app.analysis.idle();
    const list = await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: u.token });
    const check = list.json.checks[0];
    assert.equal(check.survey, null);

    // only the owner can create it; questions default to the interview script; language follows the user
    assert.equal((await api(app, 'POST', `/api/v1/checks/${check.id}/survey`, { token: other.token, body: {} })).status, 404);
    assert.equal((await api(app, 'POST', `/api/v1/checks/${check.id}/survey`, { token: u.token, body: { questions: [] } })).status, 400);
    const created = await api(app, 'POST', `/api/v1/checks/${check.id}/survey`, { token: u.token, body: { intro: 'Hi from a student project' } });
    assert.equal(created.status, 201);
    const s = created.json.survey;
    assert.deepEqual(s.questions, check.script);
    assert.equal(s.language, 'tr');
    assert.match(s.token, /^[\w-]{16}$/);
    const again = await api(app, 'POST', `/api/v1/checks/${check.id}/survey`, { token: u.token, body: { questions: ['different'] } });
    assert.equal(again.json.survey.token, s.token, 'creating twice returns the same survey');

    // public view: no account, nothing about the founder or the idea
    const pub = await api(app, 'GET', `/api/v1/public/surveys/${s.token}`);
    assert.equal(pub.status, 200);
    assert.deepEqual(Object.keys(pub.json.survey).sort(), ['intro', 'language', 'open', 'questions']);
    assert.ok(!JSON.stringify(pub.json).includes(IDEA.title));
    assert.equal((await api(app, 'GET', '/api/v1/public/surveys/nope')).status, 404);

    // answering
    const path = `/api/v1/public/surveys/${s.token}/responses`;
    const two = (a: string, b: string) => ({ body: { answers: [a, b], website: '' } });
    assert.equal((await api(app, 'POST', path, two('', '  '))).json.error.code, 'empty_answers');
    assert.equal((await api(app, 'POST', path, { body: { answers: ['only one'] } })).status, 400);
    assert.equal((await api(app, 'POST', path, two('x'.repeat(1001), ''))).status, 400);
    assert.equal((await api(app, 'POST', path, two('I write it down in a notebook', 'Every week'))).status, 201);
    assert.equal((await api(app, 'POST', path, two('I use a spreadsheet', ''))).status, 201);
    // a bot filling the hidden field is told it worked, but nothing is stored
    assert.equal((await api(app, 'POST', path, { body: { answers: ['spam', 'spam'], website: 'http://spam.example' } })).status, 201);
    for (let i = 0; i < 3; i++) await api(app, 'POST', path, two(`answer ${i}`, ''));
    // at most RESPONSES_PER_IP_PER_HOUR answers per survey from one address
    const direct = new SurveyService(app.db);
    for (let i = 0; i < RESPONSES_PER_IP_PER_HOUR; i++) direct.respond(s.token, { answers: ['same place', ''] }, '9.9.9.9');
    assert.throws(() => direct.respond(s.token, { answers: ['one too many', ''] }, '9.9.9.9'), /rate_limited/);
    direct.respond(s.token, { answers: ['another address', ''] }, '8.8.8.8');
    app.db.prepare("DELETE FROM survey_responses WHERE answers LIKE '%same place%' OR answers LIKE '%another address%'").run();

    const owner = await api(app, 'GET', `/api/v1/ideas/${idea.id}/checks`, { token: u.token });
    const c1 = owner.json.checks.find((c: { id: string }) => c.id === check.id);
    assert.equal(c1.survey.responseCount, 5);
    assert.equal(c1.status, 'doing');
    assert.ok(!JSON.stringify(c1.survey.responses).includes('spam'));
    assert.equal(owner.json.update.evidenceChecks, 1, 'survey answers count as evidence');
    assert.equal((await api(app, 'GET', `/api/v1/checks/${check.id}/survey`, { token: other.token })).status, 404);
    assert.equal((await api(app, 'GET', `/api/v1/checks/${check.id}/survey`, { token: u.token })).json.survey.responses.length, 5);

    // closing
    assert.equal((await api(app, 'PATCH', `/api/v1/checks/${check.id}/survey`, { token: u.token, body: { status: 'closed' } })).json.survey.status, 'closed');
    assert.equal((await api(app, 'GET', `/api/v1/public/surveys/${s.token}`)).json.survey.open, false);
    assert.equal((await api(app, 'POST', path, two('late', ''))).json.error.code, 'survey_closed');

    // the evidence update reads the answers
    const upd = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en', mode: 'evidence' } });
    assert.equal(upd.status, 202);
    await app.analysis.idle();
    const snap = JSON.parse((app.db.prepare('SELECT idea_snapshot FROM analyses WHERE id = ?').get(upd.json.analysis.id) as { idea_snapshot: string }).idea_snapshot);
    assert.equal(snap.evidenceUpdate.evidence[0].survey.responses, 5);
    assert.ok(snap.evidenceUpdate.evidence[0].survey.questions[0].answers.includes('I use a spreadsheet'));

    // export includes surveys; deleting the idea hides the public page
    const ex = await api(app, 'GET', '/api/v1/me/export', { token: u.token });
    assert.equal(ex.json.surveys[0].responses.length, 5);
    await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: u.token });
    assert.equal((await api(app, 'GET', `/api/v1/public/surveys/${s.token}`)).status, 404);
    // deleting the account removes the answers too
    await api(app, 'POST', '/api/v1/me/delete', { token: u.token, body: { password: 'correct-horse-battery' } });
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM survey_responses').get() as { n: number }).n, 0);
  } finally { await app.close(); }
});

test('shared report: read-only link, no private data, view count, turn off, follows deletion', async () => {
  const app = await startApp({}, createMockProvider({ delayMs: 50 }));
  try {
    const u = await registerUser(app);
    const other = await registerUser(app);
    const idea = await createIdea(app, u.token);
    const a = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en' } });
    const id = a.json.analysis.id;
    assert.equal((await api(app, 'POST', `/api/v1/analyses/${id}/share`, { token: u.token })).json.error.code, 'analysis_not_ready');
    await app.analysis.idle();

    // only the owner
    assert.equal((await api(app, 'POST', `/api/v1/analyses/${id}/share`, { token: other.token })).status, 404);
    assert.equal((await api(app, 'GET', `/api/v1/analyses/${id}/share`, { token: u.token })).json.share, null);
    const sh = await api(app, 'POST', `/api/v1/analyses/${id}/share`, { token: u.token });
    assert.equal(sh.status, 201);
    const token = sh.json.share.token;
    assert.match(token, /^[\w-]{16}$/);
    assert.equal((await api(app, 'POST', `/api/v1/analyses/${id}/share`, { token: u.token })).json.share.token, token, 'sharing twice keeps one link');

    // validation progress with private notes and survey answers
    const checks = (await api(app, 'POST', `/api/v1/ideas/${idea.id}/checks/from-analysis`, { token: u.token })).json.checks;
    await api(app, 'POST', `/api/v1/checks/${checks[0].id}/evidence`, { token: u.token, body: { note: 'SECRET-NOTE from a call' } });
    await api(app, 'PATCH', `/api/v1/checks/${checks[0].id}`, { token: u.token, body: { outcome: 'supports' } });
    const s = (await api(app, 'POST', `/api/v1/checks/${checks[1].id}/survey`, { token: u.token, body: {} })).json.survey;
    await api(app, 'POST', `/api/v1/public/surveys/${s.token}/responses`, { body: { answers: ['SECRET-ANSWER', ''] } });

    // public view, no account
    const pub = await api(app, 'GET', `/api/v1/public/reports/${token}`);
    assert.equal(pub.status, 200);
    const rep = pub.json.report;
    assert.equal(rep.idea.title, IDEA.title);
    assert.equal(rep.sample, true);
    assert.ok(rep.result.scores.length === 6);
    assert.deepEqual(rep.validation, { checksDone: 1, checksTotal: 2, surveyAnswers: 1, notes: 1, landingSignups: 0 });
    const raw = JSON.stringify(pub.json);
    for (const secret of [u.email, u.user.id, 'SECRET-NOTE', 'SECRET-ANSWER', 'scrypt$']) assert.ok(!raw.includes(secret), secret);
    assert.equal((await api(app, 'GET', '/api/v1/public/reports/nope')).status, 404);

    // views: strangers count, the owner does not
    await api(app, 'GET', `/api/v1/public/reports/${token}`, { token: u.token });
    await api(app, 'GET', `/api/v1/public/reports/${token}`, { token: other.token });
    assert.equal((await api(app, 'GET', `/api/v1/analyses/${id}/share`, { token: u.token })).json.share.views, 2);

    // an update with evidence: its report says so, and never contains the evidence
    const upd = await api(app, 'POST', `/api/v1/ideas/${idea.id}/analyses`, { token: u.token, body: { outputLanguage: 'en', mode: 'evidence' } });
    await app.analysis.idle();
    const t2 = (await api(app, 'POST', `/api/v1/analyses/${upd.json.analysis.id}/share`, { token: u.token })).json.share.token;
    const rep2 = await api(app, 'GET', `/api/v1/public/reports/${t2}`);
    assert.equal(rep2.json.report.evidenceUsed, 2);
    assert.ok(!JSON.stringify(rep2.json).includes('SECRET'));

    // turn off: gone for good; sharing again makes a new link
    assert.equal((await api(app, 'DELETE', `/api/v1/analyses/${id}/share`, { token: other.token })).status, 404);
    assert.equal((await api(app, 'DELETE', `/api/v1/analyses/${id}/share`, { token: u.token })).status, 204);
    assert.equal((await api(app, 'GET', `/api/v1/public/reports/${token}`)).status, 404);
    const again = (await api(app, 'POST', `/api/v1/analyses/${id}/share`, { token: u.token })).json.share.token;
    assert.notEqual(again, token);
    assert.equal((await api(app, 'GET', `/api/v1/public/reports/${token}`)).status, 404);

    // deleting the idea hides it; deleting the account removes the links
    await api(app, 'DELETE', `/api/v1/ideas/${idea.id}`, { token: u.token });
    assert.equal((await api(app, 'GET', `/api/v1/public/reports/${again}`)).status, 404);
    await api(app, 'POST', '/api/v1/me/delete', { token: u.token, body: { password: 'correct-horse-battery' } });
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM report_shares').get() as { n: number }).n, 0);
  } finally { await app.close(); }
});
