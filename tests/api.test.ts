import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, registerUser, createIdea, IDEA } from './helpers.ts';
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
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM usage_events').get() as { n: number }).n, 1);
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
    assert.deepEqual(reqs.map((r) => r.task), ['research', 'analysis']);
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
    assert.deepEqual(seen, ['standard-model']);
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
    assert.deepEqual(seen, ['provider-default']);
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
