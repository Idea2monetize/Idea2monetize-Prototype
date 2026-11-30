// Web UI for the prototype. Talks to the same /api/v1 JSON API a future mobile app will use.
// Safety rule: user and AI text is only ever inserted with textContent (via h()), never as HTML.

const LOCALES = ['en', 'tr'];
const state = { user: null, locale: 'en', catalogs: {}, usage: null, pollTimer: null };

// ---------- tiny helpers ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
function t(key, vars = {}) {
  const cat = state.catalogs[state.locale] || {};
  const raw = cat[key] ?? state.catalogs.en?.[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
}
const fmtDate = (iso) => new Intl.DateTimeFormat(state.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
const fmtDay = (iso) => new Intl.DateTimeFormat(state.locale, { dateStyle: 'long' }).format(new Date(iso));

async function api(method, path, body) {
  let res;
  try {
    res = await fetch('/api/v1' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw { code: 'network', status: 0 };
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw { code: data?.error?.code || 'generic', status: res.status };
  return data;
}
const errText = (e) => {
  const cat = state.catalogs[state.locale] || {};
  return cat['err.' + e.code] ? t('err.' + e.code) : t('err.generic');
};

function setLocale(loc, persist = true) {
  if (!LOCALES.includes(loc)) loc = 'en';
  state.locale = loc;
  localStorage.setItem('locale', loc);
  document.documentElement.lang = loc;
  document.title = t('app.name');
  if (persist && state.user) api('PATCH', '/me', { locale: loc }).catch(() => {});
}

// ---------- shell ----------
function langSelect() {
  return h('select', { class: 'inline', 'aria-label': t('common.language'), onchange: (e) => { setLocale(e.target.value); render(); } },
    LOCALES.map((l) => h('option', { value: l, selected: l === state.locale }, t('lang.' + l))));
}
function shell(content, active) {
  const root = document.getElementById('app');
  root.replaceChildren();
  if (!state.user) {
    root.append(h('div', { class: 'topbar' }, h('div', { class: 'topbar-inner' }, brand(), h('span', { class: 'spacer' }), langSelect())), h('main', null, content));
    return;
  }
  const link = (href, label, key) => h('a', { href, 'aria-current': active === key ? 'page' : null }, label);
  root.append(
    h('div', { class: 'topbar' }, h('div', { class: 'topbar-inner' },
      brand(),
      h('nav', { class: 'nav' }, link('#/', t('nav.dashboard'), 'dash'), link('#/ideas/new', t('nav.newIdea'), 'new')),
      langSelect(),
      h('button', { onclick: async () => { await api('POST', '/auth/logout').catch(() => {}); state.user = null; location.hash = '#/login'; render(); } }, t('nav.logout')))),
    h('main', null, content));
}
const brand = () => h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand-mark' }), t('app.name'));
const loading = () => h('p', { class: 'muted', role: 'status' }, t('common.loading'));
const alertBox = (kind, text) => h('div', { class: 'alert ' + kind, role: kind === 'error' ? 'alert' : 'note' }, text);

// ---------- views ----------
function authView(mode) {
  const err = h('div');
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'email', required: true });
  const pw = h('input', { id: 'pw', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', required: true, minlength: 10 });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.replaceChildren();
      try {
        const r = await api('POST', mode === 'login' ? '/auth/login' : '/auth/register', { email: email.value, password: pw.value, locale: state.locale });
        state.user = r.user;
        if (mode === 'login') setLocale(r.user.locale, false);
        location.hash = '#/';
        render();
      } catch (ex) { err.append(alertBox('error', errText(ex))); }
    },
  },
    err,
    h('div', { class: 'field' }, h('label', { for: 'email' }, t('auth.email')), email),
    h('div', { class: 'field' }, h('label', { for: 'pw' }, t('auth.password')), pw, mode === 'register' ? h('div', { class: 'help' }, t('auth.passwordHint')) : null),
    h('button', { class: 'primary', type: 'submit' }, mode === 'login' ? t('auth.login') : t('auth.register')));
  shell(h('div', { class: 'auth' },
    h('div', { class: 'hero' }, h('h1', null, t('app.name')), h('p', null, t('auth.tagline'))),
    h('div', { class: 'card' }, h('h2', null, t(mode === 'login' ? 'auth.title.login' : 'auth.title.register')), form,
      h('p', { class: 'muted' }, h('a', { href: mode === 'login' ? '#/register' : '#/login' }, t(mode === 'login' ? 'auth.switchToRegister' : 'auth.switchToLogin'))))));
}

function usageCard(u) {
  return h('div', { class: 'card' }, h('h3', null, t('usage.title')),
    h('p', null, t('usage.text', { used: u.creditsUsed, limit: u.creditsLimit })),
    h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': u.creditsLimit, 'aria-valuenow': u.creditsUsed },
      (() => { const s = h('span'); s.style.width = (u.creditsLimit ? Math.min(100, (u.creditsUsed / u.creditsLimit) * 100) : 100) + '%'; return s; })()),
    h('p', { class: 'muted' }, t('usage.resets', { date: fmtDay(u.resetsAt) }), ' · ', t('usage.note')));
}

async function dashboardView() {
  shell(loading(), 'dash');
  const [ideas, usage] = await Promise.all([api('GET', '/ideas'), api('GET', '/usage')]);
  state.usage = usage.usage;
  const list = ideas.ideas.length
    ? h('div', { class: 'grid cols-2' }, ideas.ideas.map((i) =>
        h('a', { class: 'card idea-card', href: `#/ideas/${i.id}` },
          h('h2', null, i.title), h('p', null, i.description),
          h('div', { class: 'row muted' }, h('span', null, t('dash.analysisCount', { n: i.analysisCount })), h('span', null, i.lastAnalysisAt ? t('dash.lastAnalysis', { date: fmtDate(i.lastAnalysisAt) }) : t('dash.never'))))))
    : h('div', { class: 'card empty' }, h('h2', null, t('dash.empty.title')), h('p', { class: 'muted' }, t('dash.empty.text')), h('a', { class: 'btn primary', href: '#/ideas/new' }, t('nav.newIdea')));
  shell(h('div', { class: 'stack' },
    h('div', { class: 'row between' }, h('h1', null, t('dash.title')), h('a', { class: 'btn primary', href: '#/ideas/new' }, t('nav.newIdea'))),
    usageCard(state.usage), list), 'dash');
}

async function ideaFormView(id) {
  shell(loading(), id ? 'dash' : 'new');
  const idea = id ? (await api('GET', '/ideas/' + id)).idea : { title: '', description: '', problem: '', targetCustomer: '', revenueModel: '', targetMarket: '' };
  const err = h('div');
  const f = {};
  const field = (key, label, opts = {}) => {
    const el = h(opts.area ? 'textarea' : 'input', { id: key, value: idea[key], required: !!opts.required, maxlength: opts.max, ...(opts.area ? {} : { type: 'text' }) });
    f[key] = el;
    return h('div', { class: 'field' }, h('label', { for: key }, t(label)), el, opts.help ? h('div', { class: 'help' }, t(opts.help)) : null);
  };
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.replaceChildren();
      const body = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
      try {
        const r = id ? await api('PUT', '/ideas/' + id, body) : await api('POST', '/ideas', body);
        location.hash = `#/ideas/${r.idea.id}`;
      } catch (ex) { err.append(alertBox('error', errText(ex))); }
    },
  },
    err,
    field('title', 'idea.title', { required: true, max: 120 }),
    field('description', 'idea.description', { area: true, required: true, help: 'idea.descriptionHelp' }),
    field('problem', 'idea.problem', { area: true }),
    field('targetCustomer', 'idea.targetCustomer', { max: 500 }),
    field('revenueModel', 'idea.revenueModel', { area: true }),
    field('targetMarket', 'idea.targetMarket', { max: 200 }),
    h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit' }, t('idea.save')), h('a', { class: 'btn', href: id ? `#/ideas/${id}` : '#/' }, t('idea.cancel'))));
  shell(h('div', { class: 'stack' }, h('h1', null, t(id ? 'idea.edit.title' : 'idea.new.title')), h('div', { class: 'card' }, form)), id ? 'dash' : 'new');
}

const STATUS_KIND = { queued: 'neutral', running: 'warn', completed: 'ok', failed: 'bad' };
const GRADE_KIND = { promising: 'ok', needs_work: 'warn', high_risk: 'bad' };

async function workspaceView(id) {
  shell(loading(), 'dash');
  const [{ idea }, { analyses }, { usage }] = await Promise.all([api('GET', '/ideas/' + id), api('GET', `/ideas/${id}/analyses`), api('GET', '/usage')]);
  const err = h('div');
  const langSel = h('select', { id: 'outlang', class: 'inline' }, LOCALES.map((l) => h('option', { value: l, selected: l === state.locale }, t('lang.' + l))));
  const runBtn = h('button', {
    class: 'primary', disabled: usage.creditsRemaining <= 0,
    onclick: async () => {
      err.replaceChildren();
      runBtn.disabled = true;
      try {
        const r = await api('POST', `/ideas/${id}/analyses`, { outputLanguage: langSel.value });
        location.hash = `#/analyses/${r.analysis.id}`;
      } catch (ex) { err.append(alertBox('error', errText(ex))); runBtn.disabled = false; }
    },
  }, t('ws.run'));
  const details = h('dl', { class: 'kv' },
    [['idea.description', idea.description], ['idea.problem', idea.problem], ['idea.targetCustomer', idea.targetCustomer], ['idea.revenueModel', idea.revenueModel], ['idea.targetMarket', idea.targetMarket]]
      .filter(([, v]) => v).map(([k, v]) => [h('dt', null, t(k)), h('dd', null, v)]));
  const history = analyses.length
    ? h('div', { class: 'table-wrap' }, h('table', { class: 'history' },
        h('tbody', null, analyses.map((a) => h('tr', null,
          h('td', null, fmtDate(a.createdAt)),
          h('td', null, h('span', { class: 'badge ' + STATUS_KIND[a.status] }, t('status.' + a.status))),
          h('td', null, a.outputLanguage.toUpperCase(), a.provider === 'mock' ? ' · mock' : ''),
          h('td', null, h('a', { href: `#/analyses/${a.id}` }, t('ws.open'))))))))
    : h('p', { class: 'muted' }, t('ws.noHistory'));
  shell(h('div', { class: 'stack' },
    h('div', { class: 'row between' }, h('div', null, h('a', { href: '#/' }, '← ' + t('ws.back')), h('h1', null, idea.title), h('p', { class: 'muted' }, '🔒 ' + t('ws.private'))),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: `#/ideas/${id}/edit` }, t('ws.edit')),
        h('button', { class: 'danger', onclick: async () => {
          if (!confirm(t('ws.deleteConfirm'))) return;
          err.replaceChildren();
          try { await api('DELETE', '/ideas/' + id); location.hash = '#/'; } catch (ex) { err.append(alertBox('error', errText(ex))); }
        } }, t('ws.delete')))),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card' }, h('h2', null, t('ws.details')), details),
      h('div', { class: 'card' }, h('h2', null, t('ws.run')), err,
        h('div', { class: 'field' }, h('label', { for: 'outlang' }, t('ws.outputLanguage')), langSel),
        h('p', { class: 'muted' }, usage.creditsRemaining > 0 ? t('ws.creditNote', { remaining: usage.creditsRemaining }) : t('ws.noCredits')), runBtn)),
    h('div', { class: 'card' }, h('h2', null, t('ws.history')), history)), 'dash');
}

const LABEL_KIND = { verified: 'ok', sourced: 'ok', assumed: 'warn', missing: 'neutral' };
// Only http(s) links are ever rendered, and they open in a new tab without access to this page.
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const extLink = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);

function claimList(claims, sourcesById) {
  return h('ul', { class: 'claims' }, claims.map((c) => h('li', null,
    h('span', { class: 'badge ' + (LABEL_KIND[c.label] || 'neutral') }, t('label.' + c.label)),
    h('span', null, c.text),
    (c.sourceIds || []).map((id) => {
      const src = sourcesById[id];
      const url = src && safeUrl(src.url);
      return url ? h('span', { class: 'cite' }, extLink(url, '[' + id.slice(1) + ']')) : null;
    }),
    c.containsFigures && c.label === 'assumed' ? h('span', { class: 'badge bad', title: t('an.figures') }, '⚠ ' + t('an.figures')) : null)));
}

function sourcesSection(sources) {
  const usable = sources.filter((s) => safeUrl(s.url));
  if (!usable.length) return null;
  return h('div', { class: 'card' }, h('h2', null, t('an.sources')), h('p', { class: 'muted' }, t('an.sourcesNote')),
    h('ol', { class: 'sources' }, usable.map((s) => h('li', null, extLink(s.url, s.title), ' ', h('span', { class: 'muted' }, hostOf(s.url))))));
}

async function analysisView(id) {
  const { analysis: a } = await api('GET', '/analyses/' + id);
  const back = h('p', null, h('a', { href: `#/ideas/${a.ideaId}` }, '← ' + t('ws.backToIdea')));
  if (a.status === 'queued' || a.status === 'running') {
    shell(h('div', { class: 'card empty', role: 'status', 'aria-live': 'polite' }, h('div', { class: 'spinner' }), h('h2', null, t('an.running')), h('p', { class: 'muted' }, t('status.' + a.status))), 'dash');
    state.pollTimer = setTimeout(render, 1500);
    return;
  }
  if (a.status === 'failed') {
    shell(h('div', { class: 'stack' }, back, h('div', { class: 'card' }, h('h2', null, t('an.failed')),
      alertBox('error', (state.catalogs[state.locale]['fail.' + a.errorCode] ? t('fail.' + a.errorCode) : t('fail.generic'))),
      a.creditCharged === 0 ? h('p', { class: 'muted' }, t('an.refunded')) : null)), 'dash');
    return;
  }
  const r = a.result;
  const sources = r.sources || []; // analyses made before research existed have no sources
  const sourcesById = Object.fromEntries(sources.map((s) => [s.id, s]));
  const research = r.research || { status: 'off' };
  const section = (title, ...kids) => h('div', { class: 'card' }, h('h2', null, title), ...kids);
  shell(h('div', { class: 'stack' },
    back,
    h('h1', null, a.ideaSnapshot.title),
    a.provider === 'mock' ? alertBox('warn', t('an.mockBanner')) : null,
    research.status === 'failed' ? alertBox('warn', t('an.researchFailed')) : null,
    sources.length ? alertBox('info', t('an.sourcedBanner')) : alertBox('warn', t('an.unverifiedBanner')),
    section(t('an.assessment'),
      h('div', { class: 'grade' }, h('span', { class: 'badge big ' + GRADE_KIND[r.assessment.grade] }, t('grade.' + r.assessment.grade)),
        h('span', { class: 'muted' }, t('an.classification', { type: t('type.' + r.classification.type), sector: r.classification.sector }), ' · ', t('an.confidence', { level: t('conf.' + r.confidence) }))),
      h('p', null, r.summary), h('p', null, r.assessment.rationale),
      h('h3', null, t('an.whatWouldChange')), h('ul', { class: 'plain' }, r.assessment.whatWouldChange.map((x) => h('li', null, x)))),
    section(t('an.scorecard'), h('div', { class: 'grid cols-2' }, r.scores.map((s) =>
      h('div', { class: 'score' }, h('strong', null, t('dim.' + s.dimension)), h('span', null, `${s.score}/10`),
        h('div', { class: 'bar' }, (() => { const b = h('span'); b.style.width = s.score * 10 + '%'; return b; })()),
        h('div', { class: 'why' }, s.explanation))))),
    section(t('an.market'), h('div', { class: 'grid cols-3' },
      [['an.targetAudience', r.market.targetAudience], ['an.competitors', r.market.competitors], ['an.trends', r.market.trends]].map(([k, c]) => h('div', null, h('h3', null, t(k)), claimList(c, sourcesById))))),
    section(t('an.swot'), h('div', { class: 'grid cols-2' }, ['strengths', 'weaknesses', 'opportunities', 'threats'].map((k) => h('div', null, h('h3', null, t('swot.' + k)), claimList(r.swot[k], sourcesById))))),
    section(t('an.risks'), r.risks.map((x) => h('div', { class: 'risk' },
      h('div', { class: 'row' }, h('strong', null, t('risk.cat.' + x.category)), h('span', { class: 'badge ' + (x.level === 'high' ? 'bad' : x.level === 'medium' ? 'warn' : 'ok') }, t('risk.level.' + x.level))),
      h('p', null, x.description), h('p', { class: 'muted' }, t('an.mitigation') + ': ' + x.mitigation)))),
    h('div', { class: 'grid cols-2' },
      section(t('an.uncertainties'), h('ul', { class: 'plain' }, r.uncertainties.map((x) => h('li', null, x)))),
      section(t('an.questions'), h('ul', { class: 'plain' }, r.questionsToValidate.map((x) => h('li', null, x))))),
    sourcesSection(sources),
    h('p', { class: 'muted' }, t('an.financeNote')),
    h('p', { class: 'muted' }, t('an.meta', { date: fmtDate(a.completedAt), provider: a.provider + (a.model ? '/' + a.model : ''), lang: a.outputLanguage, tokens: a.inputTokens + a.outputTokens }))), 'dash');
}

// ---------- router ----------
async function render() {
  clearTimeout(state.pollTimer);
  const hash = location.hash || '#/';
  try {
    if (!state.user) {
      authView(hash === '#/register' ? 'register' : 'login');
      if (hash !== '#/register' && hash !== '#/login') location.hash = '#/login';
      return;
    }
    let m;
    if (hash === '#/login' || hash === '#/register') { location.hash = '#/'; return; }
    if (hash === '#/' || hash === '') return await dashboardView();
    if (hash === '#/ideas/new') return await ideaFormView(null);
    if ((m = /^#\/ideas\/([\w-]+)\/edit$/.exec(hash))) return await ideaFormView(m[1]);
    if ((m = /^#\/ideas\/([\w-]+)$/.exec(hash))) return await workspaceView(m[1]);
    if ((m = /^#\/analyses\/([\w-]+)$/.exec(hash))) return await analysisView(m[1]);
    location.hash = '#/';
  } catch (e) {
    if (e.status === 401) { state.user = null; location.hash = '#/login'; return authView('login'); }
    if (e.status === 404) { location.hash = '#/'; return; }
    shell(alertBox('error', errText(e)));
  }
}

async function boot() {
  for (const l of LOCALES) state.catalogs[l] = await (await fetch(`/locales/${l}.json`)).json();
  try { state.user = (await api('GET', '/session')).user; } catch { state.user = null; }
  const saved = localStorage.getItem('locale');
  setLocale(state.user ? state.user.locale : LOCALES.includes(saved) ? saved : 'en', false);
  window.addEventListener('hashchange', render);
  render();
}
boot();
