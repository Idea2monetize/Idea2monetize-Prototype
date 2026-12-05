// Web UI for the prototype. Talks to the same /api/v1 JSON API a future mobile app will use.
// Safety rule: user and AI text is only ever inserted with textContent (via h()), never as HTML.
import { project, statements, inputsFromPlan, CURRENCIES, DEFAULT_INPUTS } from './calc.js';
import { ICONS } from './icons.js';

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
const bar = (pct) => { const b = h('div', { class: 'bar' }); const f = h('span'); f.style.width = pct + '%'; b.append(f); return b; };

function t(key, vars = {}) {
  const cat = state.catalogs[state.locale] || {};
  const raw = cat[key] ?? state.catalogs.en?.[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
}
const fmtDate = (iso) => new Intl.DateTimeFormat(state.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
const fmtDay = (iso) => new Intl.DateTimeFormat(state.locale, { dateStyle: 'long' }).format(new Date(iso));

/**
 * Every navigation starts a new "page epoch". A page read (GET) that comes back after the user has moved
 * to another page is dropped, so a slow page cannot draw over the page that replaced it.
 */
async function api(method, path, body) {
  const epoch = state.epoch;
  let res;
  try {
    res = await fetch('/api/v1' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw { code: 'network', status: 0 };
  }
  const text = await res.text();
  if (method === 'GET' && epoch !== state.epoch) throw { code: 'stale', status: -1, stale: true };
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

// ---------- draft idea (typed on the home page before signing up) ----------
/**
 * Nexora's story is three steps: describe the idea, get an honest verdict, test it cheaply.
 * Extras (investor grill, pivots, idea battle, market watch, first-customers plan) stay in the code and keep working
 * from their links, but are not shown while this is false. Turn one back on when real users ask for it.
 */
const SHOW_EXTRAS = false;
const DRAFT_KEY = 'nexora.draft';
const getDraft = () => { try { return sessionStorage.getItem(DRAFT_KEY) || ''; } catch { return ''; } };
const setDraft = (v) => { try { v ? sessionStorage.setItem(DRAFT_KEY, v) : sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ } };

// ---------- shell ----------
function langSelect() {
  return h('select', { class: 'inline', 'aria-label': t('common.language'), onchange: (e) => { setLocale(e.target.value); render(); } },
    LOCALES.map((l) => h('option', { value: l, selected: l === state.locale }, t('lang.' + l))));
}
/** A Lucide line icon (decorative: hidden from screen readers; the text next to it carries the meaning). */
function icon(name, cls = '') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) el.setAttribute(k, v);
  el.setAttribute('class', ('ic ' + cls).trim());
  el.innerHTML = ICONS[name] || ''; // fixed, bundled icon markup only; never user or AI text
  return el;
}
/** Section heading used by every card: tinted icon tile, title, optional sub-text and something on the right. */
function secHead(iconName, title, sub, tone = 'indigo', right = null) {
  return h('div', { class: 'sec-hd' },
    h('span', { class: 'sec-ic ' + tone }, icon(iconName)),
    h('div', { class: 'sec-hd-text' }, h('h2', null, title), sub ? h('p', null, sub) : null),
    right ? h('div', { class: 'sec-hd-right' }, right) : null);
}
/** Page header: breadcrumb trail, title, sub-text and actions. */
function pageHead({ crumbs = [], title, sub = null, actions = null, eyebrow = null }) {
  return h('header', { class: 'pg-head' },
    crumbs.length ? h('nav', { class: 'crumbs', 'aria-label': t('nav.breadcrumb') }, crumbs.map(([label, href], i) =>
      [i ? icon('chevron-right', 'crumb-sep') : null, href ? h('a', { href }, label) : h('span', { 'aria-current': 'page' }, label)])) : null,
    h('div', { class: 'pg-head-row' },
      h('div', { class: 'pg-head-text' }, eyebrow ? h('span', { class: 'eyebrow' }, eyebrow) : null, h('h1', null, title), sub ? h('p', null, sub) : null),
      actions ? h('div', { class: 'pg-actions' }, actions) : null));
}
const initials = (email) => (email || '?').split('@')[0].replace(/[^a-z0-9]/gi, ' ').trim().split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase() || '?';

/** Credits meter in the sidebar; reads /usage once per page. */
function creditsCard() {
  const box = h('div', { class: 'sb-credits' });
  const draw = (u) => {
    const pct = u.creditsLimit ? (u.creditsRemaining / u.creditsLimit) * 100 : 0;
    box.replaceChildren(
      h('div', { class: 'sb-credits-top' }, icon('coins'), h('span', null, t('sb.credits')), h('strong', { class: 'num' }, `${u.creditsRemaining}/${u.creditsLimit}`)),
      bar(pct),
      h('p', null, t('usage.resets', { date: fmtDay(u.resetsAt) })),
      h('a', { class: 'sb-upgrade', href: '#/pricing' }, icon('sparkles'), t('pro.getMore')));
  };
  if (state.usage && state.usageEpoch === state.epoch) draw(state.usage);
  else api('GET', '/usage').then((r) => { state.usage = r.usage; state.usageEpoch = state.epoch; draw(r.usage); }).catch(() => box.replaceChildren());
  return box;
}

function signOut() { return api('POST', '/auth/logout').catch(() => {}).then(() => { state.user = null; location.hash = '#/login'; render(); }); }

function publicTopbar(active) {
  return h('div', { class: 'topbar' }, h('div', { class: 'topbar-inner' }, brand(), h('span', { class: 'spacer' }), langSelect(),
    active !== 'how' ? h('a', { class: 'topbar-link', href: '#/how' }, t('nav.how')) : null,
    active !== 'pricing' ? h('a', { class: 'topbar-link', href: '#/pricing' }, t('nav.pricing')) : null,
    state.user
      ? h('a', { class: 'btn primary small', href: '#/' }, icon('layout-dashboard'), t('nav.dashboard'))
      : [active !== 'login' ? h('a', { class: 'topbar-link', href: '#/login' }, t('auth.login')) : null,
        active !== 'register' ? h('a', { class: 'btn primary small', href: '#/register' }, t('home.cta.start')) : null]));
}

function shell(content, active) {
  const root = document.getElementById('app');
  root.replaceChildren();
  document.body.classList.remove('nav-open');
  // visitors, and the marketing home page even when signed in, use the simple top bar
  if (!state.user || active === 'home') {
    document.body.classList.remove('in-app');
    root.append(publicTopbar(active), h('main', { class: 'full' }, content));
    return;
  }
  document.body.classList.add('in-app');
  const item = (href, iconName, label, key) => h('a', { class: 'sb-item', href, 'aria-current': active === key ? 'page' : null }, icon(iconName), h('span', null, label));
  const closeNav = () => document.body.classList.remove('nav-open');
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar', 'aria-label': t('nav.main'), onclick: (e) => { if (e.target.closest('a')) closeNav(); } },
    h('div', { class: 'sb-top' }, brand(), h('button', { type: 'button', class: 'icon-btn sb-close', 'aria-label': t('nav.close'), onclick: closeNav }, icon('x'))),
    h('nav', { class: 'sb-nav' },
      h('span', { class: 'sb-label' }, t('sb.workspace')),
      item('#/', 'layout-dashboard', t('nav.dashboard'), 'dash'),
      item('#/ideas/new', 'plus', t('nav.newIdea'), 'new'),
      SHOW_EXTRAS ? item('#/battle', 'swords', t('bt.open'), 'battle') : null,
      item('#/how', 'circle-help', t('nav.how'), 'how'),
      h('span', { class: 'sb-label' }, t('sb.more')),
      item('#/home', 'house', t('nav.home'), 'home'),
      item('#/pricing', 'tag', t('nav.pricing'), 'pricing'),
      item('#/account', 'settings', t('nav.account'), 'account'),
      item('#/privacy', 'shield-alert', t('nav.privacy'), 'privacy')),
    h('div', { class: 'sb-bottom' },
      creditsCard(),
      h('div', { class: 'sb-user' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(state.user.email)),
        h('div', { class: 'sb-user-text' }, h('strong', null, state.user.email || ''), langSelect()),
        h('button', { type: 'button', class: 'icon-btn', title: t('nav.logout'), 'aria-label': t('nav.logout'), onclick: signOut }, icon('log-out')))));
  root.append(
    sidebar,
    h('div', { class: 'scrim', onclick: closeNav }),
    h('div', { class: 'app-main' },
      h('header', { class: 'mobile-bar' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('nav.open'), 'aria-controls': 'sidebar', onclick: () => document.body.classList.add('nav-open') }, icon('menu')),
        brand()),
      h('main', { class: 'app-content' }, content)));
}
const brand = () => h('a', { class: 'brand', href: state.user ? '#/' : '#/' }, h('img', { class: 'brand-mark', src: '/logo-96.png', alt: '', width: 30, height: 30 }), h('span', { class: 'brand-name' }, t('app.name')));
/** Grey placeholder shapes while a page loads, so the layout does not jump. */
const loading = () => h('div', { class: 'skeleton', role: 'status', 'aria-label': t('common.loading') },
  h('div', { class: 'sk sk-title' }), h('div', { class: 'sk sk-sub' }),
  h('div', { class: 'sk-grid' }, h('div', { class: 'sk sk-card' }), h('div', { class: 'sk sk-card' }), h('div', { class: 'sk sk-card' })),
  h('div', { class: 'sk sk-block' }));
const ALERT_ICON = { warn: 'triangle-alert', error: 'triangle-alert', info: 'info', ok: 'circle-check' };
const alertBox = (kind, text) => h('div', { class: 'alert ' + kind, role: kind === 'error' ? 'alert' : 'note' }, icon(ALERT_ICON[kind] || 'info', 'alert-ic'), h('div', { class: 'alert-text' }, text));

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
        location.hash = getDraft() ? '#/ideas/new' : '#/';
        render();
      } catch (ex) { err.append(alertBox('error', errText(ex))); }
    },
  },
    err,
    h('div', { class: 'field' }, h('label', { for: 'email' }, t('auth.email')), email),
    h('div', { class: 'field' },
      h('div', { class: 'label-row' }, h('label', { for: 'pw' }, t('auth.password')), mode === 'login' ? h('a', { class: 'small-link', href: '#/forgot' }, t('auth.forgot')) : null),
      pw, mode === 'register' ? h('div', { class: 'help' }, t('auth.passwordHint')) : null),
    h('button', { class: 'primary block', type: 'submit' }, mode === 'login' ? t('auth.login') : t('auth.register')));
  shell(authFrame(
    t(mode === 'login' ? 'auth.title.login' : 'auth.title.register'),
    getDraft() ? t('auth.subtitle.draft') : t(mode === 'login' ? 'auth.subtitle.login' : 'auth.subtitle.register'),
    form,
    h('p', { class: 'switch' }, t(mode === 'login' ? 'auth.switchPrompt.login' : 'auth.switchPrompt.register'), ' ',
      h('a', { href: mode === 'login' ? '#/register' : '#/login' }, t(mode === 'login' ? 'auth.switchToRegister' : 'auth.switchToLogin'))),
    h('p', { class: 'fineprint' }, t('auth.privacy'), ' ', h('a', { href: '#/privacy' }, t('privacy.readMore')))), mode);
}

/** The two-column sign-in layout: a form on the left, the product on the right. */
function authFrame(title, sub, ...content) {
  return h('div', { class: 'auth' },
    h('section', { class: 'auth-form' }, h('div', { class: 'auth-form-inner' }, h('h1', null, title), h('p', { class: 'sub' }, sub), content)),
    h('aside', { class: 'auth-aside' }, h('div', { class: 'auth-aside-inner' },
      h('h2', null, t('auth.headline')),
      h('p', { class: 'lead' }, t('auth.tagline')),
      reportExcerpt())));
}

/** Forgot password: always shows the same answer, whether or not the email has an account. */
function forgotView() {
  const err = h('div');
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'email', required: true });
  const body = h('div', null,
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.replaceChildren();
        try {
          await api('POST', '/auth/forgot', { email: email.value });
          body.replaceChildren(alertBox('info', t('auth.forgot.sent', { email: email.value.trim() })), h('p', { class: 'muted small' }, t('auth.forgot.spam')));
        } catch (ex) { err.append(alertBox('error', errText(ex))); }
      },
    }, err,
    h('div', { class: 'field' }, h('label', { for: 'email' }, t('auth.email')), email),
    h('button', { class: 'primary block', type: 'submit' }, t('auth.forgot.send'))));
  shell(authFrame(t('auth.forgot.title'), t('auth.forgot.sub'), body,
    h('p', { class: 'switch' }, h('a', { href: '#/login' }, '← ' + t('auth.forgot.back')))), 'forgot');
}

/** Reset password from the emailed link (#/reset?token=...). Signs the user in when done. */
function resetView(token) {
  const err = h('div');
  const pw = h('input', { id: 'pw', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.replaceChildren();
      try {
        const r = await api('POST', '/auth/reset', { token, password: pw.value });
        state.user = r.user;
        setLocale(r.user.locale, false);
        try { sessionStorage.setItem('nexora.flash', 'auth.reset.done'); } catch { /* storage unavailable */ }
        location.hash = '#/';
      } catch (ex) {
        err.append(alertBox('error', errText(ex)));
        if (ex.code === 'invalid_reset_link') form.querySelector('button').disabled = true;
      }
    },
  }, err,
  h('div', { class: 'field' }, h('label', { for: 'pw' }, t('auth.reset.new')), pw, h('div', { class: 'help' }, t('auth.passwordHint'))),
  h('button', { class: 'primary block', type: 'submit' }, t('auth.reset.save')));
  shell(authFrame(t('auth.reset.title'), t('auth.reset.sub'), form,
    h('p', { class: 'switch' }, h('a', { href: '#/forgot' }, t('auth.reset.again')))), 'reset');
}

/** Account: change password, download data, delete the account. */
function accountView() {
  const section = (ic, tone, title, text, ...kids) => h('section', { class: 'card acct' }, secHead(ic, title, text, tone), kids);

  const pwErr = h('div');
  const cur = h('input', { id: 'cur', type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { id: 'next', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
  const pwForm = h('form', {
    class: 'acct-form',
    onsubmit: async (e) => {
      e.preventDefault();
      pwErr.replaceChildren();
      try {
        await api('POST', '/me/password', { current: cur.value, password: next.value });
        pwForm.reset();
        pwErr.append(alertBox('info', t('acct.pw.done')));
      } catch (ex) { pwErr.append(alertBox('error', errText(ex))); }
    },
  }, pwErr,
  h('div', { class: 'field' }, h('label', { for: 'cur' }, t('acct.pw.current')), cur),
  h('div', { class: 'field' }, h('label', { for: 'next' }, t('acct.pw.new')), next, h('div', { class: 'help' }, t('auth.passwordHint'))),
  h('button', { class: 'primary', type: 'submit' }, t('acct.pw.save')));

  const delErr = h('div');
  const delPw = h('input', { id: 'delpw', type: 'password', autocomplete: 'current-password', required: true });
  const delForm = h('form', {
    class: 'acct-form',
    onsubmit: async (e) => {
      e.preventDefault();
      delErr.replaceChildren();
      if (!confirm(t('acct.del.confirm'))) return;
      try {
        await api('POST', '/me/delete', { password: delPw.value });
        state.user = null;
        setDraft('');
        location.hash = '#/';
        render();
      } catch (ex) { delErr.append(alertBox('error', errText(ex))); }
    },
  }, delErr,
  h('div', { class: 'field' }, h('label', { for: 'delpw' }, t('acct.del.password')), delPw),
  h('button', { class: 'danger', type: 'submit' }, t('acct.del.button')));

  shell(h('div', { class: 'stack narrow' },
    pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [t('acct.title')]], title: t('acct.title'), sub: t('acct.signedInAs', { email: state.user.email }) }),
    section('settings', 'indigo', t('acct.pw.title'), null, pwForm),
    section('file-text', 'sky', t('acct.data.title'), t('acct.data.text'), h('a', { class: 'btn', href: '/api/v1/me/export', download: '' }, icon('file-text'), t('acct.data.button')), ' ', h('a', { class: 'btn', href: '#/privacy' }, icon('shield-alert'), t('nav.privacy'))),
    section('trash-2', 'rose', t('acct.del.title'), t('acct.del.text'), delForm)), 'account');
}

/** Illustration of a finished analysis (static example, hidden from screen readers). `wide` adds all six scores. */
function reportExcerpt(wide = false) {
  const row = (dim, score) => h('div', { class: 'r-score' }, h('span', null, t('dim.' + dim)), bar(score * 10), h('b', null, score));
  const scores = wide
    ? [['feasibility', 8], ['originality', 5], ['market_potential', 6], ['customer_demand', 7], ['competition', 4], ['scalability', 6]]
    : [['customer_demand', 7], ['competition', 4], ['feasibility', 8]];
  const finding = (key, label, kind, n) => h('div', { class: 'finding' },
    h('span', { class: 'badge ' + kind }, t('label.' + label)), h('p', null, t(key), n ? h('sup', null, n) : null));
  return h('figure', { class: 'report' + (wide ? ' wide' : ''), 'aria-hidden': 'true' },
    h('div', { class: 'report-head' }, h('strong', null, t('auth.preview.idea')), h('span', { class: 'badge warn' }, t('grade.needs_work'))),
    h('div', { class: 'report-body' },
      h('div', { class: 'r-col' }, h('p', { class: 'r-label' }, t('an.scorecard')), scores.map(([d, v]) => row(d, v))),
      h('div', { class: 'r-col' }, h('p', { class: 'r-label' }, t('home.preview.findings')),
        finding('auth.preview.claim1', 'sourced', 'ok', '1'),
        finding('auth.preview.claim2', 'assumed', 'warn', null),
        wide ? finding('home.preview.claim3', 'sourced', 'ok', '2') : null)),
    h('div', { class: 'report-foot' }, t('auth.preview.foot')));
}

/** Six small score bars (2 columns × 3 rows) with the dimension name and the number. */
function scoreMini(scores) {
  return h('div', { class: 'score-mini' }, scores.map((x) => h('div', { class: 'sm-row' },
    h('span', { class: 'sm-name' }, t('dim.' + x.dimension)), bar(x.score * 10), h('span', { class: 'sm-num num' }, String(x.score)))));
}
/** What the founder should do next with this idea, as [text, hash]. */
function nextStepFor(i) {
  if (!i.latest) return [t(i.analysisCount ? 'dash.next.waiting' : 'dash.next.analyse'), `#/ideas/${i.id}`];
  if (!i.checksTotal) return [t('dash.next.checklist'), `#/ideas/${i.id}`];
  if (i.checksDone < i.checksTotal) return [t('dash.next.test', { done: i.checksDone, total: i.checksTotal }), `#/ideas/${i.id}`];
  return [t('dash.next.update'), `#/ideas/${i.id}`];
}
function ideaCard(i) {
  const L = i.latest;
  const [next] = nextStepFor(i);
  return h('a', { class: 'idea-card', href: `#/ideas/${i.id}` },
    h('div', { class: 'ic-top' },
      L ? h('span', { class: 'badge ' + GRADE_KIND[L.grade] }, t('grade.' + L.grade)) : h('span', { class: 'badge neutral' }, t('dash.never')),
      i.watching ? h('span', { class: 'badge watch-b' }, t('dash.watching')) : null,
      h('span', { class: 'spacer' }),
      h('span', { class: 'ic-date' }, fmtDay(i.lastAnalysisAt || i.updatedAt))),
    h('h3', { class: 'ic-title' }, i.title),
    h('p', { class: 'ic-desc' }, i.description),
    L ? h('div', { class: 'ic-scores' },
      h('div', { class: 'ic-avg' }, h('span', { class: 'big num' }, L.average.toFixed(1)), h('span', { class: 'of' }, t('dash.avgOf'))),
      scoreMini(L.scores)) : h('div', { class: 'ic-scores pending' }, t('dash.scoresPending')),
    h('div', { class: 'ic-foot' },
      i.checksTotal ? h('div', { class: 'ic-tests' }, h('span', null, t('dash.validation', { done: i.checksDone, total: i.checksTotal })), bar((i.checksDone / i.checksTotal) * 100)) : null,
      h('div', { class: 'ic-next' }, h('span', { class: 'ic-next-label' }, t('dash.next')), ' ', next, h('span', { 'aria-hidden': 'true', class: 'arrow' }, '→'))));
}

async function dashboardView() {
  shell(loading(), 'dash');
  const [ideas, usage] = await Promise.all([api('GET', '/ideas'), api('GET', '/usage')]);
  const u = state.usage = usage.usage;
  const list = ideas.ideas;
  let flash = null;
  try { flash = sessionStorage.getItem('nexora.flash'); sessionStorage.removeItem('nexora.flash'); } catch { /* storage unavailable */ }
  const head = pageHead({ title: t('dash.title'), sub: t('dash.subtitle'),
    actions: list.length ? [
      SHOW_EXTRAS && list.filter((i) => i.latest).length >= 2 ? h('a', { class: 'btn', href: '#/battle' }, icon('swords'), t('bt.open')) : null,
      h('a', { class: 'btn primary', href: '#/ideas/new' }, icon('plus'), t('nav.newIdea'))] : null });

  if (!list.length) {
    const example = (n) => h('button', { type: 'button', class: 'chip', onclick: () => { setDraft(t(`new.ex${n}.text`)); location.hash = '#/ideas/new'; } }, t(`new.ex${n}.label`));
    shell(h('div', { class: 'stack' }, flash ? alertBox('info', t(flash)) : null, head,
      h('div', { class: 'card welcome' },
        h('div', { class: 'welcome-copy' },
          h('span', { class: 'eyebrow' }, t('dash.welcome.eyebrow')),
          h('h2', null, t('dash.empty.title')),
          h('p', { class: 'muted' }, t('dash.empty.text')),
          h('a', { class: 'btn primary large', href: '#/ideas/new' }, t('dash.empty.cta')),
          h('p', { class: 'muted small-gap' }, t('new.examples')),
          h('div', { class: 'chips' }, [1, 2, 3, 4].map(example))),
        h('ol', { class: 'journey' },
          [['1', 'dash.j1'], ['2', 'dash.j2'], ['3', 'dash.j3']].map(([n, k]) =>
            h('li', null, h('span', { class: 'j-n' }, n), h('div', null, h('strong', null, t(k + '.title')), h('p', null, t(k + '.text')))))))), 'dash');
    return;
  }

  const done = list.reduce((a, i) => a + (i.checksDone || 0), 0);
  const total = list.reduce((a, i) => a + (i.checksTotal || 0), 0);
  const watched = list.find((i) => i.watching);
  const tile = (ic, tone, label, value, sub, extra) => h('div', { class: 'tile' },
    h('div', { class: 'tile-top' }, h('span', { class: 'tile-label' }, label), h('span', { class: 'sec-ic sm ' + tone }, icon(ic))),
    h('div', { class: 'tile-value num' }, value), extra || null, sub ? h('div', { class: 'tile-sub' }, sub) : null);
  const tiles = h('div', { class: 'tiles' },
    tile('lightbulb', 'indigo', t('dash.tile.ideas'), String(list.length), t('dash.tile.analysed', { n: list.filter((i) => i.latest).length })),
    tile('coins', 'amber', t('dash.tile.left'), `${u.creditsRemaining}/${u.creditsLimit}`, h('span', null, t('usage.resets', { date: fmtDay(u.resetsAt) }), ' · ', h('a', { href: '#/pricing' }, t('pro.getMore'))), bar(u.creditsLimit ? (u.creditsRemaining / u.creditsLimit) * 100 : 0)),
    tile('list-checks', 'green', t('dash.tile.tests'), total ? `${done}/${total}` : '–', total ? t('dash.tile.testsSub') : t('dash.tile.testsNone')),
    SHOW_EXTRAS ? tile('radar', 'sky', t('dash.tile.watch'), watched ? t('dash.tile.on') : t('dash.tile.off'), watched ? watched.title : t('dash.tile.watchNone')) : null);
  if (!SHOW_EXTRAS) tiles.classList.add('three');
  shell(h('div', { class: 'stack' }, flash ? alertBox('info', t(flash)) : null, head, tiles,
    h('div', { class: 'idea-grid' }, list.map(ideaCard),
      h('a', { class: 'idea-card add', href: '#/ideas/new' }, h('span', { class: 'plus' }, icon('plus')), h('span', null, t('nav.newIdea'))))), 'dash');
}

/** A title from the first sentence of the description, so the user does not have to write one. */
function titleFrom(desc) {
  const first = desc.trim().split(/[.!?\n]/)[0].trim().replace(/\s+/g, ' ');
  if (first.length < 3) return t('new.defaultTitle');
  if (first.length <= 60) return first;
  const cut = first.slice(0, 60);
  return cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : 60) + '…';
}

/** New idea: one sentence is enough. Details are optional; one button saves and starts the analysis. */
async function newIdeaView() {
  shell(loading(), 'new');
  const { usage } = await api('GET', '/usage');
  const canRun = usage.creditsRemaining > 0;
  const err = h('div');
  const desc = h('textarea', { id: 'description', class: 'big-input', required: true, maxlength: 6000, placeholder: t('new.placeholder'), 'aria-describedby': 'desc-help' });
  desc.value = getDraft(); // kept until the idea is saved (this view can be rendered twice after sign-up)
  const extra = {};
  const field = (key, label, opts = {}) => {
    const el = h(opts.area ? 'textarea' : 'input', { id: key, maxlength: opts.max, ...(opts.area ? { class: 'small' } : { type: 'text' }), placeholder: opts.ph ? t(opts.ph) : null });
    extra[key] = el;
    return h('div', { class: 'field' }, h('label', { for: key }, t(label)), el);
  };
  const examples = [['new.ex1.label', 'new.ex1.text'], ['new.ex2.label', 'new.ex2.text'], ['new.ex3.label', 'new.ex3.text'], ['new.ex4.label', 'new.ex4.text']];
  const chips = h('div', { class: 'chips' }, examples.map(([label, text]) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { desc.value = t(text); desc.focus(); } }, t(label))));

  const submit = async (analyse) => {
    err.replaceChildren();
    const description = desc.value.trim();
    if (description.length < 15) { err.append(alertBox('error', t('new.tooShort'))); desc.focus(); return; }
    const body = { description, title: extra.title.value.trim() || titleFrom(description) };
    for (const k of ['problem', 'targetCustomer', 'revenueModel', 'targetMarket']) body[k] = extra[k].value;
    form.classList.add('busy');
    try {
      const { idea } = await api('POST', '/ideas', body);
      setDraft('');
      if (!analyse) { location.hash = `#/ideas/${idea.id}`; return; }
      try {
        const r = await api('POST', `/ideas/${idea.id}/analyses`, { outputLanguage: state.locale });
        location.hash = `#/analyses/${r.analysis.id}`;
      } catch { location.hash = `#/ideas/${idea.id}`; } // saved; the workspace explains why it could not run
    } catch (ex) { err.append(alertBox('error', errText(ex))); form.classList.remove('busy'); }
  };
  const form = h('form', { class: 'quick', onsubmit: (e) => { e.preventDefault(); submit(canRun); } },
    err,
    h('label', { for: 'description', class: 'sr-only' }, t('new.title')),
    desc,
    h('p', { id: 'desc-help', class: 'help' }, t('new.hint')),
    h('div', { class: 'examples' }, h('span', { class: 'muted' }, t('new.examples')), chips),
    h('details', { class: 'more' }, h('summary', null, t('new.details')),
      h('div', { class: 'more-body' },
        h('p', { class: 'muted' }, t('new.detailsHint')),
        field('title', 'new.titleLabel', { max: 120, ph: 'new.titlePh' }),
        h('div', { class: 'grid cols-2' }, field('targetCustomer', 'idea.targetCustomer', { max: 500 }), field('targetMarket', 'idea.targetMarket', { max: 200 })),
        field('problem', 'idea.problem', { area: true, max: 1000 }),
        field('revenueModel', 'idea.revenueModel', { area: true, max: 1000 }))),
    h('div', { class: 'quick-actions' },
      h('button', { class: 'primary large-btn', type: 'submit' }, canRun ? icon('sparkles') : null, canRun ? t('new.submit') : t('idea.save')),
      canRun ? h('button', { type: 'button', class: 'ghost', onclick: () => submit(false) }, t('new.saveOnly')) : null,
      h('span', { class: 'muted' }, canRun ? t('ws.creditNote', { remaining: usage.creditsRemaining }) : t('ws.noCredits'))));
  desc.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
  shell(h('div', { class: 'new-idea' },
    pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [t('nav.newIdea')]], title: t('new.title'), sub: t('new.sub') }),
    h('div', { class: 'card quick-card' }, form)), 'new');
  desc.focus();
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
  shell(h('div', { class: 'stack' }, pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [t(id ? 'idea.edit.title' : 'idea.new.title')]], title: t(id ? 'idea.edit.title' : 'idea.new.title') }), h('div', { class: 'card' }, form)), id ? 'dash' : 'new');
}

const STATUS_KIND = { queued: 'neutral', running: 'warn', completed: 'ok', failed: 'bad' };
const GRADE_KIND = { promising: 'ok', needs_work: 'warn', high_risk: 'bad' };

/** The steps of working on an idea, with where the founder is now. Buttons scroll to each part of the page. */
const WS_TABS = [['verdict', 'gauge'], ['test', 'list-checks'], ['numbers', 'calculator'], ...(SHOW_EXTRAS ? [['watch', 'radar']] : [])];
/** What the founder should do next on this idea: the tab to open and one sentence. Only one step is ever "next". */
function nextStep(sum, analyses, ctx) {
  const running = analyses.some((a) => a.status === 'queued' || a.status === 'running');
  if (running) return { tab: 'verdict', key: 'running' };
  if (!sum.latest) return { tab: 'verdict', key: 'analyse' };
  if (!ctx.hasPlan) return { tab: 'verdict', key: 'plan' };
  if (!(sum.checksTotal > 0 && sum.checksDone >= sum.checksTotal)) return { tab: 'test', key: sum.checksTotal ? 'testMore' : 'test' };
  if (!ctx.hasNumbers) return { tab: 'numbers', key: 'numbers' };
  if (SHOW_EXTRAS && !sum.watching) return { tab: 'watch', key: 'watch' };
  return { tab: null, key: 'allSet' };
}
/** Tabs of the idea page. Each shows one step; a tick marks the steps already done. */
function wsTabs(id, active, done, next) {
  return h('nav', { class: 'ws-tabs', 'aria-label': t('ws.tabsLabel') }, WS_TABS.map(([k, ic], n) =>
    h('a', { class: 'ws-tab' + (k === active ? ' on' : '') + (done[k] ? ' done' : '') + (next === k ? ' next' : ''), href: `#/ideas/${id}/${k}`, 'aria-current': k === active ? 'page' : null },
      h('span', { class: 'ws-tab-dot', 'aria-hidden': 'true' }, done[k] ? '✓' : String(n + 1)),
      h('span', { class: 'ws-tab-name' }, t('ws.tab.' + k)),
      done[k] ? h('span', { class: 'sr-only' }, t('ws.j.doneSr')) : null)));
}
/** One sentence and one button: what to do now. */
function nextStepBox(id, step, active) {
  const go = step.tab && step.tab !== active ? h('a', { class: 'btn primary', href: `#/ideas/${id}/${step.tab}` }, t('ws.next.go.' + step.tab), icon('arrow-right')) : null;
  return h('div', { class: 'next-box' + (step.key === 'allSet' ? ' all-set' : '') },
    h('span', { class: 'next-ic' }, icon(step.key === 'allSet' ? 'circle-check' : step.key === 'running' ? 'clock' : 'sparkles')),
    h('div', { class: 'next-text' }, h('span', { class: 'next-label' }, t(step.key === 'allSet' ? 'ws.next.labelDone' : 'ws.next.label')), h('p', null, t('ws.next.' + step.key))),
    go);
}

async function workspaceView(id, tab = null) {
  if (state.wsId !== id) shell(loading(), 'dash');
  state.wsId = id;
  const [{ idea }, { analyses }, { usage }, { ideas: all }, bp, nums] = await Promise.all([api('GET', '/ideas/' + id), api('GET', `/ideas/${id}/analyses`), api('GET', '/usage'), api('GET', '/ideas'),
    api('GET', `/ideas/${id}/business-plan`), api('GET', `/ideas/${id}/numbers`)]);
  const sum = all.find((i) => i.id === id) || {};
  const L = sum.latest;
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
  }, icon('play'), t('ws.run'));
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
  const hasAnalysis = analyses.some((a) => a.status === 'completed');
  const step = nextStep(sum, analyses, { hasPlan: bp.plan?.status === 'completed', hasNumbers: !!nums.numbers?.price });
  const active = WS_TABS.some(([k]) => k === tab) ? tab : tab === 'analysis' || tab === 'plan' ? 'verdict' : step.tab || 'verdict';
  const done = { verdict: !!L && bp.plan?.status === 'completed', test: sum.checksTotal > 0 && sum.checksDone >= sum.checksTotal, numbers: !!nums.numbers?.price, watch: !!sum.watching };
  const analysisTab = () => [
    L ? h('div', { class: 'ws-top' },
      h('div', { class: 'card latest' },
        secHead('gauge', t('ws.latest'), fmtDate(L.createdAt), 'indigo'),
        h('div', { class: 'grade' }, h('span', { class: 'badge big ' + GRADE_KIND[L.grade] }, t('grade.' + L.grade)),
          L.confidence ? h('span', { class: 'muted' }, t('an.confidence', { level: t('conf.' + L.confidence) })) : null),
        h('div', { class: 'latest-body' },
          h('div', { class: 'ic-avg' }, h('span', { class: 'big num' }, L.average.toFixed(1)), h('span', { class: 'of' }, t('dash.avgOf'))),
          scoreMini(L.scores)),
        L.summary ? h('p', { class: 'latest-sum' }, L.summary) : null,
        h('a', { class: 'btn primary', href: `#/analyses/${L.analysisId}` }, icon('file-text'), t('ws.openReport'), icon('arrow-right'))),
      h('div', { class: 'ws-side' },
        h('div', { class: 'card' }, secHead('refresh-cw', t('ws.runAgain'), t('ws.runAgainText'), 'sky'), err,
          h('div', { class: 'field' }, h('label', { for: 'outlang' }, t('ws.outputLanguage')), langSel),
          h('p', { class: 'muted' }, creditLine(usage.creditsRemaining)), runBtn),
        h('details', { class: 'card details-card' }, h('summary', null, secHead('lightbulb', t('ws.details'), null, 'amber')), details)))
    : h('div', { class: 'grid cols-2' },
      h('div', { class: 'card run-first' }, secHead('sparkles', t('ws.run'), t('ws.runFirstText'), 'indigo'), err,
        h('div', { class: 'field' }, h('label', { for: 'outlang' }, t('ws.outputLanguage')), langSel),
        h('p', { class: 'muted' }, creditLine(usage.creditsRemaining)), runBtn),
      h('div', { class: 'card' }, secHead('lightbulb', t('ws.details'), null, 'amber'), details)),
    analyses.length > 1 ? h('details', { class: 'card details-card' }, h('summary', null, secHead('clock', t('ws.history'), t('ws.historyCount', { n: analyses.length }), 'slate')), history) : null,
  ];
  const tabs = {
    verdict: () => [...analysisTab(), L ? businessPlanCard(id, hasAnalysis) : null],
    test: () => [validationCard(id, hasAnalysis, idea), SHOW_EXTRAS ? stressCard(id, idea, L, usage) : null],
    numbers: () => [h('div', { class: 'card next-steps', id: 'next' }, calculatorSection(id)), SHOW_EXTRAS ? h('div', { class: 'card' }, customerPlanSection(id, hasAnalysis)) : null],
    watch: () => [watchCard(id)],
  };
  shell(h('div', { class: 'stack' },
    pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [idea.title]], title: idea.title, sub: h('span', { class: 'priv' }, icon('eye'), t('ws.private')),
      actions: [h('a', { class: 'btn', href: `#/ideas/${id}/edit` }, icon('pencil'), t('ws.edit')),
        h('button', { class: 'danger', onclick: async () => {
          if (!confirm(t('ws.deleteConfirm'))) return;
          err.replaceChildren();
          try { await api('DELETE', '/ideas/' + id); location.hash = '#/'; } catch (ex) { err.append(alertBox('error', errText(ex))); }
        } }, icon('trash-2'), t('ws.delete'))] }),
    nextStepBox(id, step, active),
    wsTabs(id, active, done, step.tab),
    h('div', { class: 'stack ws-pane' }, tabs[active]())), 'dash');
  if (analyses.some((a) => a.status === 'queued' || a.status === 'running')) state.pollTimer = setTimeout(render, 2500);
}


// ---------- validation tracker (inside the idea workspace) ----------
const CHECK_KIND = { todo: 'neutral', doing: 'warn', done: 'ok', dropped: 'neutral' };
const OUTCOME_KIND = { supports: 'ok', contradicts: 'bad', mixed: 'warn' };

/** Self-contained card: it re-draws itself after every change and keeps open rows open. */
function validationCard(ideaId, hasAnalysis, idea) {
  const root = h('div', { class: 'card validation', id: 'validate' });
  const open = new Set();
  let first = true;
  const err = h('div');

  const act = async (fn) => {
    err.replaceChildren();
    root.classList.add('busy');
    try { await fn(); await load(); } catch (ex) { err.append(alertBox('error', errText(ex))); } finally { root.classList.remove('busy'); }
  };
  const load = async () => draw(await api('GET', `/ideas/${ideaId}/checks`));

  function checkRow(c) {
    const note = h('textarea', { class: 'small', maxlength: 2000, placeholder: t('val.notePh'), 'aria-label': t('val.notesTitle') });
    const outcomeBtn = (o) => h('button', { type: 'button', class: 'seg' + (c.outcome === o ? ' on ' + OUTCOME_KIND[o] : ''), 'aria-pressed': c.outcome === o ? 'true' : 'false',
      onclick: () => act(() => api('PATCH', `/checks/${c.id}`, { outcome: c.outcome === o ? null : o, status: c.outcome === o ? 'doing' : 'done' })) }, t('val.outcome.' + o));
    const row = h('details', { class: 'check s-' + c.status, open: open.has(c.id) },
      h('summary', null,
        h('span', { class: 'badge ' + CHECK_KIND[c.status] }, t('val.status.' + c.status)),
        h('span', { class: 'q' }, c.question),
        c.outcome ? h('span', { class: 'badge ' + OUTCOME_KIND[c.outcome] }, t('val.outcome.' + c.outcome)) : null,
        c.evidence.length ? h('span', { class: 'count muted' }, (c.evidence.length === 1 ? t('val.noteCount1') : t('val.noteCount', { n: c.evidence.length }))) : null,
          c.survey?.responseCount ? h('span', { class: 'count muted' }, c.survey.responseCount === 1 ? t('sv.count1') : t('sv.count', { n: c.survey.responseCount })) : null,
        c.landing?.views ? h('span', { class: 'count muted' }, t('lp.count', { v: c.landing.views, e: c.landing.signupCount })) : null),
      h('div', { class: 'check-body' },
        c.action || c.method !== 'other' ? h('p', { class: 'how' }, h('strong', null, t('val.method.' + c.method)), c.action ? ' · ' + c.action : '') : null,
        c.script.length ? h('div', { class: 'script' }, h('p', { class: 'r-label' }, t('val.script')), h('ol', null, c.script.map((q) => h('li', null, q)))) : null,
        c.landing ? landingBox(c, act) : c.method === 'landing_page' && c.status !== 'dropped' ? newLandingBox(c, act, idea) : null,
        c.survey ? surveyBox(c, act) : c.status !== 'dropped' && c.method !== 'landing_page' ? newSurveyBox(c, act) : null,
        h('p', { class: 'r-label' }, t('val.notesTitle')),
        c.evidence.length ? h('ul', { class: 'notes' }, c.evidence.map((e) => h('li', null,
          h('span', null, e.note), h('span', { class: 'muted' }, fmtDate(e.createdAt)),
          h('button', { type: 'button', class: 'ghost tiny', onclick: () => act(() => api('DELETE', `/evidence/${e.id}`)) }, t('val.removeNote'))))) : null,
        c.status !== 'dropped' ? h('form', { class: 'note-form', onsubmit: (e) => { e.preventDefault(); if (note.value.trim()) act(() => api('POST', `/checks/${c.id}/evidence`, { note: note.value })); } },
          note, h('button', { type: 'submit' }, t('val.addNote'))) : null,
        c.status !== 'dropped' ? h('div', { class: 'outcome' }, h('span', { class: 'muted' }, t('val.outcomeQ')), h('div', { class: 'segs' }, ['supports', 'contradicts', 'mixed'].map(outcomeBtn))) : null,
        h('div', { class: 'check-foot' }, h('button', { type: 'button', class: 'ghost tiny', onclick: () => act(() => api('PATCH', `/checks/${c.id}`, { status: c.status === 'dropped' ? 'todo' : 'dropped' })) },
          t(c.status === 'dropped' ? 'val.reopen' : 'val.drop')))));
    row.addEventListener('toggle', () => { row.open ? open.add(c.id) : open.delete(c.id); });
    return row;
  }

  function draw(data) {
    const { checks, progress, update } = data;
    if (first) { const next = checks.find((c) => c.status === 'todo' || c.status === 'doing'); if (next) open.add(next.id); first = false; }
    const head = h('div', { class: 'val-head' }, secHead('flask-conical', t('val.title'), t('val.intro'), 'green'),
      checks.length ? h('div', { class: 'val-progress' }, h('span', { class: 'num' }, t('val.progress', progress)), bar(progress.total ? (progress.done / progress.total) * 100 : 0)) : null);
    if (!checks.length) {
      root.replaceChildren(head, err, hasAnalysis
        ? h('button', { class: 'primary', onclick: () => act(() => api('POST', `/ideas/${ideaId}/checks/from-analysis`)) }, t('val.create'))
        : h('p', { class: 'muted' }, t('val.needAnalysis')));
      return;
    }
    const own = h('input', { type: 'text', maxlength: 300, placeholder: t('val.addOwnPh'), 'aria-label': t('val.addOwnPh') });
    const updateBox = h('div', { class: 'update-box' + (update.evidenceChecks ? ' ready' : '') },
      h('div', null, h('h3', null, t('val.update.title')),
        h('p', { class: 'muted' }, update.evidenceChecks ? (update.evidenceChecks === 1 ? t('val.update.ready1') : t('val.update.ready', { n: update.evidenceChecks })) : t('val.update.none'))),
      update.evidenceChecks ? h('div', { class: 'update-act' },
        h('button', { class: 'primary', onclick: () => act(async () => {
          const r = await api('POST', `/ideas/${ideaId}/analyses`, { outputLanguage: state.locale, mode: 'evidence' });
          location.hash = `#/analyses/${r.analysis.id}`;
        }) }, t('val.update.button')),
        h('span', { class: 'muted' }, update.freeAvailable ? t('val.update.free') : t('val.update.paid'))) : null);
    root.replaceChildren(head, err,
      h('div', { class: 'checks' }, checks.map(checkRow)),
      h('form', { class: 'add-own', onsubmit: (e) => { e.preventDefault(); if (own.value.trim()) act(() => api('POST', `/ideas/${ideaId}/checks`, { question: own.value })); } },
        own, h('button', { type: 'submit' }, t('val.addOwn'))),
      checks.some((c) => c.method === 'landing_page') ? null : h('div', { class: 'lp-offer' },
        h('div', null, h('strong', null, t('lp.offer.title')), h('p', { class: 'muted' }, t('lp.offer.text'))),
        h('button', { type: 'button', onclick: () => act(async () => {
          const r = await api('POST', `/ideas/${ideaId}/checks`, { question: t('lp.defaultQuestion'), method: 'landing_page' });
          const lc = r.checks.find((c) => c.method === 'landing_page');
          if (lc) open.add(lc.id);
        }) }, t('lp.offer.button'))),
      updateBox);
  }

  root.append(loading());
  load().catch((ex) => root.replaceChildren(alertBox('error', errText(ex))));
  return root;
}

// ---------- shareable survey link ----------
const surveyUrl = (token) => `${location.origin}/#/s/${token}`;

/** Offer to turn the check's questions into a link people answer on their own. Questions are pre-filled and editable. */
function newSurveyBox(c, act) {
  const qs = h('textarea', { class: 'small', rows: Math.max(3, c.script.length + 1), maxlength: 2700, 'aria-label': t('sv.new.questions'), placeholder: t('sv.new.questionsPh') });
  qs.value = c.script.join('\n');
  const intro = h('input', { type: 'text', maxlength: 400, placeholder: t('sv.new.introPh'), 'aria-label': t('sv.new.intro') });
  return h('div', { class: 'survey-new' },
    h('div', { class: 'survey-new-head' }, h('h4', null, t('sv.new.title')), h('p', { class: 'muted' }, t('sv.new.text'))),
    h('form', { onsubmit: (e) => {
      e.preventDefault();
      const questions = qs.value.split('\n').map((x) => x.trim()).filter(Boolean);
      act(() => api('POST', `/checks/${c.id}/survey`, { questions, intro: intro.value, language: state.locale }));
    } },
    h('label', { class: 'r-label' }, t('sv.new.questions')), qs,
    h('div', { class: 'help' }, t('sv.new.questionsHelp')),
    intro,
    h('button', { class: 'primary', type: 'submit' }, t('sv.new.create'))));
}

/** The link, ways to share it, and the answers grouped by question. */
function surveyBox(c, act) {
  const s = c.survey;
  const url = surveyUrl(s.token);
  const copyBtn = h('button', { type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(url); copyBtn.textContent = t('sv.copied'); } catch { linkInput.select(); }
    setTimeout(() => { copyBtn.textContent = t('sv.copy'); }, 2000);
  } }, t('sv.copy'));
  const linkInput = h('input', { type: 'text', readonly: true, value: url, 'aria-label': t('sv.link'), onfocus: (e) => e.target.select() });
  const shareText = t('sv.shareText') + ' ' + url;
  const answers = h('div', { class: 'survey-answers' });
  const drawAnswers = (survey) => {
    if (!survey.responseCount) { answers.replaceChildren(h('p', { class: 'muted' }, t('sv.noAnswers'))); return; }
    answers.replaceChildren(h('div', null,
      survey.questions.map((q, qi) => {
        const list = survey.responses.map((r) => r.answers[qi]).filter(Boolean);
        return h('div', { class: 'sa-q' }, h('p', { class: 'sa-question' }, q),
          list.length ? h('ul', null, list.map((a) => h('li', null, a))) : h('p', { class: 'muted' }, t('sv.noAnswerHere')));
      }),
      survey.responses.length < survey.responseCount
        ? h('button', { type: 'button', class: 'ghost tiny', onclick: async () => drawAnswers((await api('GET', `/checks/${c.id}/survey`)).survey) }, t('sv.showAll', { n: survey.responseCount }))
        : null));
  };
  drawAnswers(s);
  const closed = s.status === 'closed';
  return h('div', { class: 'survey' + (closed ? ' closed' : '') },
    h('div', { class: 'survey-top' },
      h('h4', null, t('sv.title')),
      h('span', { class: 'badge ' + (closed ? 'neutral' : 'ok') }, t(closed ? 'sv.closed' : 'sv.open')),
      h('span', { class: 'muted' }, s.responseCount === 1 ? t('sv.count1') : t('sv.count', { n: s.responseCount }))),
    closed ? null : h('div', { class: 'share-row' }, linkInput, copyBtn,
      h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(shareText), target: '_blank', rel: 'noopener noreferrer' }, t('sv.whatsapp'))),
    closed ? null : h('p', { class: 'help' }, t('sv.shareHelp')),
    h('p', { class: 'r-label' }, t('sv.answers')),
    answers,
    h('div', { class: 'check-foot split' },
      h('a', { class: 'small-link', href: '#/s/' + s.token, target: '_blank', rel: 'noopener' }, t('sv.preview')),
      h('button', { type: 'button', class: 'ghost tiny', onclick: () => act(() => api('PATCH', `/checks/${c.id}/survey`, { status: closed ? 'open' : 'closed' })) }, t(closed ? 'sv.reopen' : 'sv.close'))));
}

/** The public page a respondent opens. No account; nothing about the founder or the idea is shown. */
async function publicSurveyView(token) {
  const root = document.getElementById('app');
  const frame = (...kids) => {
    root.replaceChildren(h('div', { class: 'ps' },
      h('div', { class: 'ps-card' }, kids),
      h('p', { class: 'ps-foot' }, h('a', { href: '#/' }, h('img', { src: '/logo-96.png', alt: '', width: 18, height: 18 }), t('sv.public.madeWith')))));
  };
  let s;
  try { s = (await api('GET', '/public/surveys/' + encodeURIComponent(token))).survey; } catch (e) {
    frame(h('h1', null, t('sv.public.notFound')), h('p', { class: 'muted' }, t('sv.public.notFoundText')));
    return;
  }
  setLocale(s.language, false);
  if (!s.open) { frame(h('h1', null, t('sv.public.closed')), h('p', { class: 'muted' }, t('sv.public.closedText'))); return; }
  const err = h('div');
  const boxes = s.questions.map((q, i) => h('textarea', { id: 'q' + i, rows: 3, maxlength: 1000 }));
  // Hidden from people (and from screen readers); bots fill it in.
  const trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'ps-trap' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.replaceChildren();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await api('POST', `/public/surveys/${encodeURIComponent(token)}/responses`, { answers: boxes.map((b) => b.value), website: trap.value });
      frame(h('div', { class: 'ps-done' }, h('h1', null, t('sv.public.thanks')), h('p', { class: 'muted' }, t('sv.public.thanksText')),
        h('div', { class: 'ps-cta' }, h('p', null, t('sv.public.cta')), h('a', { class: 'btn primary', href: '#/' }, t('sv.public.ctaButton')))));
      window.scrollTo(0, 0);
    } catch (ex) {
      btn.disabled = false;
      err.append(alertBox('error', errText(ex)));
    }
  } },
  s.questions.map((q, i) => h('div', { class: 'field' }, h('label', { for: 'q' + i }, h('span', { class: 'ps-n' }, String(i + 1)), q), boxes[i])),
  trap, err,
  h('button', { class: 'primary block', type: 'submit' }, t('sv.public.send')),
  h('p', { class: 'ps-note muted' }, t('sv.public.privacy'), ' ', h('a', { href: '#/privacy', target: '_blank', rel: 'noopener' }, t('nav.privacy'))));
  frame(h('h1', null, t('sv.public.title')), h('p', { class: 'ps-intro' }, s.intro || t('sv.public.intro')), s.intro ? h('p', { class: 'muted small' }, t('sv.public.anonymous')) : null, form);
}

// ---------- landing-page test ----------
const landingUrl = (token) => `${location.origin}/#/l/${token}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '–');

/** The page's text fields; `v` pre-fills them. Returns [form fields, read()] */
function landingFields(v) {
  const headline = h('input', { type: 'text', maxlength: 120, value: v.headline || '', 'aria-label': t('lp.f.headline') });
  const sub = h('textarea', { class: 'small', rows: 2, maxlength: 300, 'aria-label': t('lp.f.sub') });
  sub.value = v.subheadline || '';
  const benefits = h('textarea', { class: 'small', rows: 3, maxlength: 900, placeholder: t('lp.f.benefitsPh'), 'aria-label': t('lp.f.benefits') });
  benefits.value = (v.benefits || []).join('\n');
  const cta = h('input', { type: 'text', maxlength: 40, value: v.cta || t('lp.ctaDefault'), 'aria-label': t('lp.f.cta') });
  const price = h('input', { type: 'text', maxlength: 60, value: v.price || '', placeholder: t('lp.f.pricePh'), 'aria-label': t('lp.f.price') });
  const field = (label, el, help) => h('div', { class: 'field' }, h('label', { class: 'r-label' }, label), el, help ? h('div', { class: 'help' }, help) : null);
  const fields = [
    field(t('lp.f.headline'), headline), field(t('lp.f.sub'), sub), field(t('lp.f.benefits'), benefits, t('lp.f.benefitsHelp')),
    h('div', { class: 'grid cols-2 tight' }, field(t('lp.f.cta'), cta), field(t('lp.f.price'), price, t('lp.f.priceHelp'))),
  ];
  const read = () => ({ headline: headline.value, subheadline: sub.value, benefits: benefits.value.split('\n').map((x) => x.trim()).filter(Boolean), cta: cta.value, price: price.value });
  return [fields, read];
}

function newLandingBox(c, act, idea) {
  const [fields, read] = landingFields({ headline: idea.title, subheadline: (idea.problem || idea.description || '').slice(0, 300) });
  return h('div', { class: 'survey-new lp-new' },
    h('div', { class: 'survey-new-head' }, h('h4', null, t('lp.new.title')), h('p', { class: 'muted' }, t('lp.new.text'))),
    h('form', { onsubmit: (e) => { e.preventDefault(); act(() => api('POST', `/checks/${c.id}/landing`, { ...read(), language: state.locale })); } },
      fields, h('button', { class: 'primary', type: 'submit' }, t('lp.new.create'))));
}

function landingBox(c, act) {
  const p = c.landing;
  const url = landingUrl(p.token);
  const closed = p.status === 'closed';
  const input = h('input', { type: 'text', readonly: true, value: url, 'aria-label': t('lp.link'), onfocus: (e) => e.target.select() });
  const copy = h('button', { type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = t('sv.copied'); } catch { input.select(); }
    setTimeout(() => { copy.textContent = t('sv.copy'); }, 2000);
  } }, t('sv.copy'));
  const tile = (n, label, sub) => h('div', { class: 'lp-stat' }, h('span', { class: 'n' }, String(n)), h('span', { class: 'l' }, label), sub ? h('span', { class: 'muted s' }, sub) : null);
  const emails = h('div', { class: 'lp-emails' });
  const drawEmails = (page) => {
    if (!page.signupCount) { emails.replaceChildren(h('p', { class: 'muted' }, t('lp.noEmails'))); return; }
    const copyAll = h('button', { type: 'button', class: 'ghost tiny', onclick: async () => {
      const all = (await api('GET', `/checks/${c.id}/landing`)).landing.signups.map((s) => s.email).join(', ');
      try { await navigator.clipboard.writeText(all); copyAll.textContent = t('sv.copied'); } catch { /* clipboard blocked */ }
    } }, t('lp.copyEmails'));
    emails.replaceChildren(...[h('ul', null, page.signups.map((s) => h('li', null, h('span', null, s.email), h('span', { class: 'muted' }, fmtDate(s.createdAt))))),
      page.signups.length < page.signupCount
        ? h('button', { type: 'button', class: 'ghost tiny', onclick: async () => drawEmails((await api('GET', `/checks/${c.id}/landing`)).landing) }, t('sv.showAll', { n: page.signupCount }))
        : null,
      copyAll].filter(Boolean));
  };
  drawEmails(p);
  const [fields, read] = landingFields(p.content);
  const edit = h('details', { class: 'lp-edit' }, h('summary', null, t('lp.edit')),
    h('form', { onsubmit: (e) => { e.preventDefault(); act(() => api('PATCH', `/checks/${c.id}/landing`, read())); } }, fields, h('button', { type: 'submit' }, t('lp.save'))));
  return h('div', { class: 'survey lp' + (closed ? ' closed' : '') },
    h('div', { class: 'survey-top' }, h('h4', null, t('lp.title')), h('span', { class: 'badge ' + (closed ? 'neutral' : 'ok') }, t(closed ? 'lp.closed' : 'lp.open'))),
    h('div', { class: 'lp-stats' },
      tile(p.views, t('lp.visits')),
      tile(p.clicks, t('lp.clicks'), t('lp.ofVisits', { pct: pct(p.clicks, p.views) })),
      tile(p.signupCount, t('lp.emails'), t('lp.ofVisits', { pct: pct(p.signupCount, p.views) }))),
    p.views > 0 && p.views < 100 ? h('p', { class: 'help' }, t('lp.small')) : null,
    closed ? null : h('div', { class: 'share-row' }, input, copy,
      h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(t('lp.shareText') + ' ' + url), target: '_blank', rel: 'noopener noreferrer' }, t('sv.whatsapp'))),
    closed ? null : h('p', { class: 'help' }, t('lp.shareHelp')),
    h('p', { class: 'r-label' }, t('lp.emailsTitle')), emails,
    edit,
    h('div', { class: 'check-foot split' },
      h('a', { class: 'small-link', href: '#/l/' + p.token, target: '_blank', rel: 'noopener' }, t('lp.preview')),
      h('button', { type: 'button', class: 'ghost tiny', onclick: () => act(() => api('PATCH', `/checks/${c.id}/landing`, { status: closed ? 'open' : 'closed' })) }, t(closed ? 'sv.reopen' : 'lp.close'))));
}

/** The public landing page (#/l/<token>). After the button, it says honestly that the product is not ready yet. */
async function publicLandingView(token) {
  const root = document.getElementById('app');
  const frame = (...kids) => root.replaceChildren(h('div', { class: 'lpp' }, h('main', { class: 'lpp-main' }, kids),
    h('p', { class: 'ps-foot' }, h('a', { href: '#/' }, h('img', { src: '/logo-96.png', alt: '', width: 18, height: 18 }), t('lp.public.madeWith')))));
  let pg;
  const path = '/public/landing/' + encodeURIComponent(token);
  try { pg = (await api('GET', path)).page; } catch {
    frame(h('div', { class: 'ps-card' }, h('h1', null, t('lp.public.notFound')), h('p', { class: 'muted' }, t('lp.public.notFoundText'))));
    return;
  }
  setLocale(pg.language, false);
  const c = pg.content;
  document.title = c.headline;
  if (!pg.open) { frame(h('div', { class: 'ps-card' }, h('h1', null, t('lp.public.closed')), h('p', { class: 'muted' }, t('lp.public.closedText')))); return; }
  const action = h('div', { class: 'lpp-action' });
  const err = h('div');
  const showForm = () => {
    const email = h('input', { type: 'email', id: 'lp-email', required: true, maxlength: 254, autocomplete: 'email', placeholder: t('lp.public.emailPh') });
    const consent = h('input', { type: 'checkbox', id: 'lp-consent' });
    const trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'ps-trap' });
    const form = h('form', { class: 'lpp-form', onsubmit: async (e) => {
      e.preventDefault();
      err.replaceChildren();
      if (!consent.checked) { err.append(alertBox('error', t('err.consent_required'))); return; }
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await api('POST', path + '/signups', { email: email.value, consent: true, website: trap.value });
        action.replaceChildren(h('div', { class: 'lpp-done', role: 'status' }, h('h2', null, t('lp.public.thanks')), h('p', null, t('lp.public.thanksText'))));
      } catch (ex) { btn.disabled = false; err.append(alertBox('error', errText(ex))); }
    } },
    h('label', { for: 'lp-email', class: 'r-label' }, t('lp.public.emailLabel')),
    h('div', { class: 'lpp-row' }, email, h('button', { class: 'primary', type: 'submit' }, t('lp.public.notify'))),
    h('label', { class: 'lpp-consent' }, consent, h('span', null, t('lp.public.consent'), ' ', h('a', { href: '#/privacy', target: '_blank', rel: 'noopener' }, t('nav.privacy')))),
    trap, err);
    action.replaceChildren(h('div', { class: 'lpp-notice', role: 'status' }, h('h2', null, t('lp.public.soon')), h('p', null, t('lp.public.soonText'))), form);
    email.focus();
  };
  action.append(h('button', { class: 'primary lpp-cta', onclick: async () => {
    try { await api('POST', path + '/click'); } catch { /* the form still works */ }
    showForm();
  } }, c.cta), c.price ? h('p', { class: 'lpp-price' }, c.price) : null);
  frame(h('section', { class: 'lpp-hero' },
    h('h1', null, c.headline),
    c.subheadline ? h('p', { class: 'lpp-sub' }, c.subheadline) : null,
    c.benefits.length ? h('ul', { class: 'lpp-benefits' }, c.benefits.map((b) => h('li', null, b))) : null,
    action,
    h('p', { class: 'lpp-test muted' }, t('lp.public.testNote'))));
}

// ---------- weekly market watch (idea workspace) ----------
function watchReport(r, open) {
  const sources = Object.fromEntries((r.result?.sources || []).map((s) => [s.id, s]));
  const body = r.status === 'failed'
    ? h('p', { class: 'muted' }, t('wt.failed'))
    : h('div', null,
      r.sample ? alertBox('warn', t('wt.sample')) : null,
      h('p', { class: 'wt-summary' }, r.result.summary || t('wt.nothing')),
      r.result.items.length ? h('ul', { class: 'wt-items' }, r.result.items.map((it) => h('li', null, it.text,
        it.sourceIds.map((id) => { const u = safeUrl(sources[id]?.url); return u ? h('span', { class: 'cite' }, ' ', extLink(u, hostOf(u) || id)) : null; })))) : null);
  return h('details', { class: 'wt-report', open }, h('summary', null, h('span', null, fmtDay(r.createdAt)),
    r.status === 'failed' ? h('span', { class: 'badge neutral' }, t('wt.failedBadge')) : h('span', { class: 'muted' }, r.result.items.length === 1 ? t('wt.items1') : t('wt.items', { n: r.result.items.length }))), body);
}

function watchCard(ideaId) {
  const root = h('div', { class: 'card watch', id: 'watch' });
  const err = h('div');
  let timer = null;
  const act = async (fn) => {
    err.replaceChildren();
    root.classList.add('busy');
    try { draw(await fn()); } catch (ex) { err.append(alertBox('error', errText(ex))); } finally { root.classList.remove('busy'); }
  };
  const load = async () => (await api('GET', `/ideas/${ideaId}/watch`)).watch;
  function draw(w) {
    clearTimeout(timer);
    const head = h('div', { class: 'val-head' }, secHead('radar', t('wt.title'), t('wt.intro'), 'sky'),
      w.watching ? h('span', { class: 'badge ok' }, t('wt.on')) : null);
    let controls;
    if (!w.watching && w.otherIdea) {
      controls = h('div', { class: 'wt-controls' }, h('p', null, t('wt.other', { title: w.otherIdea.title })),
        h('button', { onclick: () => act(async () => (await api('POST', `/ideas/${ideaId}/watch`, { switch: true, language: state.locale })).watch) }, t('wt.switch')));
    } else if (!w.watching) {
      controls = h('div', { class: 'wt-controls' },
        h('button', { class: 'primary', onclick: () => act(async () => (await api('POST', `/ideas/${ideaId}/watch`, { language: state.locale })).watch) }, t('wt.turnOn')),
        h('span', { class: 'muted' }, t('wt.free')));
    } else {
      const mail = h('input', { type: 'checkbox', id: 'wt-mail', checked: w.email, onchange: () => act(async () => (await api('PATCH', `/ideas/${ideaId}/watch`, { email: mail.checked })).watch) });
      controls = h('div', { class: 'wt-controls' },
        w.running ? h('span', { class: 'wt-running', role: 'status' }, h('span', { class: 'spinner small' }), t('wt.running')) : h('span', { class: 'muted' }, t('wt.next', { date: fmtDay(w.nextRunAt) })),
        h('label', { class: 'wt-mail' }, mail, t('wt.email')),
        h('button', { class: 'ghost tiny', onclick: () => act(async () => (await api('DELETE', `/ideas/${ideaId}/watch`)).watch) }, t('wt.turnOff')));
    }
    root.replaceChildren(...[head, err, controls,
      w.reports.length ? h('div', { class: 'wt-reports' }, w.reports.map((r, i) => watchReport(r, i === 0))) : w.watching && !w.running ? h('p', { class: 'muted' }, t('wt.none')) : null].filter(Boolean));
    if (w.running) timer = setTimeout(async () => { if (root.isConnected) { try { draw(await load()); } catch { /* try again on next visit */ } } }, 2500);
  }
  root.append(loading());
  load().then(draw).catch((ex) => root.replaceChildren(alertBox('error', errText(ex))));
  return root;
}

// ---------- next steps: first customers + costs and profit ----------
function planView(p) {
  const msgCopy = h('button', { type: 'button', class: 'ghost tiny', onclick: async () => { try { await navigator.clipboard.writeText(p.message); msgCopy.textContent = t('sv.copied'); } catch { /* clipboard blocked */ } } }, t('ns.copyMessage'));
  return h('div', { class: 'plan' },
    h('div', { class: 'plan-goal' }, h('p', { class: 'r-label' }, t('ns.goal')), h('p', null, p.goal)),
    h('p', { class: 'r-label' }, t('ns.channels')),
    h('ol', { class: 'plan-channels' }, p.channels.map((c) => h('li', null, h('strong', null, c.where), h('p', { class: 'muted' }, c.why), h('p', null, c.how)))),
    h('div', { class: 'grid cols-2 tight' },
      h('div', { class: 'plan-box' }, h('div', { class: 'row between' }, h('p', { class: 'r-label' }, t('ns.message')), msgCopy), h('blockquote', null, p.message)),
      h('div', { class: 'plan-box' }, h('p', { class: 'r-label' }, t('ns.offer')), h('p', { class: 'plan-price' }, p.offer.price), h('p', { class: 'muted' }, p.offer.why))),
    h('p', { class: 'r-label' }, t('ns.firstWeek')),
    h('ol', { class: 'plan-steps' }, p.firstWeek.map((s) => h('li', null, s))),
    h('p', { class: 'r-label' }, t('ns.warning')),
    h('ul', { class: 'plan-warn' }, p.warningSigns.map((s) => h('li', null, s))));
}

function customerPlanSection(ideaId, hasAnalysis) {
  const root = h('div', { class: 'ns-part' });
  const err = h('div');
  let timer = null;
  const load = async () => draw(await api('GET', `/ideas/${ideaId}/customer-plan`));
  const start = async () => {
    err.replaceChildren();
    try { draw(await api('POST', `/ideas/${ideaId}/customer-plan`)); } catch (ex) { err.append(alertBox('error', errText(ex))); }
  };
  function draw(s) {
    clearTimeout(timer);
    const head = h('div', null, h('h3', null, t('ns.plan.title')), h('p', { class: 'muted' }, t('ns.plan.text')));
    let body;
    if (!hasAnalysis || !s.analysisId) body = h('p', { class: 'muted' }, t('ns.plan.needAnalysis'));
    else if (!s.plan) {
      const older = s.olderPlan ? h('button', { type: 'button', class: 'ghost tiny', onclick: async () => {
        const { plan } = await api('GET', `/ideas/${ideaId}/customer-plan/${s.olderPlan.analysisId}`);
        older.replaceWith(h('div', null, h('p', { class: 'muted small' }, t('ns.plan.olderNote', { date: fmtDay(s.olderPlan.createdAt) })), planView(plan)));
      } }, t('ns.plan.older')) : null;
      body = h('div', null, h('div', { class: 'wt-controls' }, h('button', { class: 'primary', onclick: start }, t('ns.plan.make')), h('span', { class: 'muted' }, t('ns.plan.free'))), older);
    } else if (s.plan.status === 'running') {
      body = h('p', { class: 'wt-running', role: 'status' }, h('span', { class: 'spinner small' }), t('ns.plan.running'));
      timer = setTimeout(() => { if (root.isConnected) load().catch(() => {}); }, 2000);
    } else if (s.plan.status === 'failed') {
      body = h('div', null, alertBox('error', t('fail.' + (s.plan.errorCode || 'provider_error'))), h('button', { onclick: start }, t('ns.plan.retry')));
    } else {
      body = h('div', null, s.plan.sample ? alertBox('warn', t('ns.plan.sample')) : null, planView(s.plan.result),
        h('p', { class: 'muted small' }, t('ns.plan.madeOn', { date: fmtDay(s.plan.createdAt) })));
    }
    root.replaceChildren(head, err, body);
  }
  root.append(loading());
  load().catch((ex) => root.replaceChildren(alertBox('error', errText(ex))));
  return root;
}

const CALC_FIELDS = [['price', 'ns.calc.price', 'ns.calc.priceHelp'], ['unitCost', 'ns.calc.unitCost', 'ns.calc.unitCostHelp'], ['salesFirstMonth', 'ns.calc.sales', null],
  ['growthPct', 'ns.calc.growth', 'ns.calc.growthHelp'], ['fixedMonthly', 'ns.calc.fixed', 'ns.calc.fixedHelp'], ['startupCost', 'ns.calc.startup', 'ns.calc.startupHelp'],
  ['fixedAssets', 'ns.calc.assets', 'ns.calc.assetsHelp'], ['growthYearlyPct', 'ns.calc.growthYearly', 'ns.calc.growthYearlyHelp'], ['taxPct', 'ns.calc.tax', 'ns.calc.taxHelp']];

/** Cash position at the end of each month: one series, bars above/below a zero line, hover/focus tooltip, table view. */
function cashChart(rows, money, label = t('ns.calc.chartLabel')) {
  const W = 600, H = 200, pad = { t: 12, b: 26, l: 8, r: 8 };
  const vals = rows.map((r) => r.cash);
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals);
  const span = max - min || 1;
  const y = (v) => pad.t + ((max - v) / span) * (H - pad.t - pad.b);
  const slot = (W - pad.l - pad.r) / rows.length;
  const bw = Math.max(6, Math.min(28, slot - 8));
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cash-svg', role: 'img', 'aria-label': label });
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const wrap = h('div', { class: 'cash-chart' }, svg, tip);
  svg.append(el('line', { x1: pad.l, x2: W - pad.r, y1: y(0), y2: y(0), class: 'zero' }));
  rows.forEach((r, i) => {
    const x = pad.l + i * slot + (slot - bw) / 2;
    const top = Math.min(y(r.cash), y(0)), hgt = Math.max(1, Math.abs(y(r.cash) - y(0)));
    const rad = Math.min(4, hgt / 2, bw / 2);
    // 4px rounded data end, square end on the zero line
    const d = r.cash >= 0
      ? `M${x},${top + hgt} V${top + rad} Q${x},${top} ${x + rad},${top} H${x + bw - rad} Q${x + bw},${top} ${x + bw},${top + rad} V${top + hgt} Z`
      : `M${x},${top} V${top + hgt - rad} Q${x},${top + hgt} ${x + rad},${top + hgt} H${x + bw - rad} Q${x + bw},${top + hgt} ${x + bw},${top + hgt - rad} V${top} Z`;
    svg.append(el('path', { d, class: 'bar-mark' + (r.cash < 0 ? ' neg' : '') }));
    const hit = el('rect', { x: pad.l + i * slot, y: pad.t, width: slot, height: H - pad.t - pad.b, class: 'hit', tabindex: '0' });
    const show = () => {
      tip.hidden = false;
      tip.replaceChildren(h('strong', null, t('ns.calc.month', { n: r.month })), h('span', null, t('ns.calc.cashAt', { v: money(r.cash) })), h('span', { class: 'muted' }, t('ns.calc.profitIn', { v: money(r.profit) })));
      tip.style.left = ((pad.l + (i + 0.5) * slot) / W) * 100 + '%';
    };
    hit.addEventListener('mouseenter', show); hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', () => { tip.hidden = true; }); hit.addEventListener('blur', () => { tip.hidden = true; });
    svg.append(hit);
    if (rows.length > 24 ? r.month % 12 === 0 : i % 2 === 0 || rows.length <= 8) { const lab = el('text', { x: pad.l + (i + 0.5) * slot, y: H - 8, class: 'axis' }); lab.textContent = String(r.month); svg.append(lab); }
  });
  return wrap;
}

function calculatorSection(ideaId) {
  const root = h('div', { class: 'ns-part' });
  const saved = h('span', { class: 'muted small', 'aria-live': 'polite' });
  let inputs = null, saveTimer = null;
  const results = h('div');
  const draw = () => {
    const p = project(inputs);
    const money = (v) => new Intl.NumberFormat(state.locale, { style: 'currency', currency: p.inputs.currency, maximumFractionDigits: 0 }).format(v);
    const tile = (label, value, sub, kind) => h('div', { class: 'lp-stat' + (kind ? ' ' + kind : '') }, h('span', { class: 'l' }, label), h('span', { class: 'n' }, value), sub ? h('span', { class: 'muted s' }, sub) : null);
    if (!p.inputs.price) { results.replaceChildren(h('p', { class: 'muted' }, t('ns.calc.start'))); return; }
    results.replaceChildren(
      h('div', { class: 'lp-stats four' },
        tile(t('ns.calc.margin'), money(p.marginPerSale), p.marginPct !== null ? t('ns.calc.marginPct', { pct: Math.round(p.marginPct) }) : null, p.marginPerSale <= 0 ? 'bad' : null),
        tile(t('ns.calc.breakEven'), p.breakEvenSales === null ? '–' : String(p.breakEvenSales), p.breakEvenSales === null ? t(p.marginPerSale <= 0 ? 'ns.calc.loses' : 'ns.calc.noFixed') : t('ns.calc.perMonth')),
        tile(t('ns.calc.firstProfit'), p.firstProfitMonth ? t('ns.calc.month', { n: p.firstProfitMonth }) : '–', p.firstProfitMonth ? null : t('ns.calc.notIn12')),
        tile(t('ns.calc.payback'), p.paybackMonth ? t('ns.calc.month', { n: p.paybackMonth }) : '–', p.paybackMonth ? null : t('ns.calc.notIn12'))),
      h('p', { class: 'r-label chart-title' }, t('ns.calc.chartTitle')),
      cashChart(p.rows, money),
      h('details', { class: 'calc-table' }, h('summary', null, t('ns.calc.table')),
        h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, ['ns.calc.th.month', 'ns.calc.th.sales', 'ns.calc.th.revenue', 'ns.calc.th.costs', 'ns.calc.th.profit', 'ns.calc.th.cash'].map((k) => h('th', null, t(k))))),
          h('tbody', null, p.rows.map((r) => h('tr', null, h('td', null, r.month), h('td', null, r.sales), h('td', null, money(r.revenue)), h('td', null, money(r.costs)), h('td', { class: r.profit < 0 ? 'neg' : '' }, money(r.profit)), h('td', { class: r.cash < 0 ? 'neg' : '' }, money(r.cash)))))))),
      h('p', { class: 'help' }, t('ns.calc.honest')),
      financialPlan(inputs, money));
  };
  const save = () => {
    clearTimeout(saveTimer);
    saved.textContent = '';
    saveTimer = setTimeout(async () => {
      try { await api('PUT', `/ideas/${ideaId}/numbers`, inputs); saved.textContent = t('ns.calc.saved'); } catch (ex) { saved.textContent = errText(ex); }
    }, 700);
  };
  const form = (v) => {
    inputs = { ...v };
    const cur = h('select', { 'aria-label': t('ns.calc.currency'), onchange: () => { inputs.currency = cur.value; draw(); save(); } }, CURRENCIES.map((c) => h('option', { value: c, selected: c === v.currency }, c)));
    const fields = CALC_FIELDS.map(([k, label, help]) => {
      const inp = h('input', { type: 'number', inputmode: 'decimal', min: k === 'growthPct' || k === 'growthYearlyPct' ? -50 : 0, step: 'any', value: v[k] || v[k] === 0 && (k === 'growthPct' || k === 'growthYearlyPct') ? String(v[k]) : '', id: 'calc-' + k,
        oninput: () => { inputs[k] = inp.value === '' ? 0 : Number(inp.value); draw(); save(); } });
      return h('div', { class: 'field' }, h('label', { for: 'calc-' + k }, t(label)), inp, help ? h('div', { class: 'help' }, t(help)) : null);
    });
    const ADV = ['fixedAssets', 'growthYearlyPct', 'taxPct'];
    const basic = fields.filter((_, i) => !ADV.includes(CALC_FIELDS[i][0])), adv = fields.filter((_, i) => ADV.includes(CALC_FIELDS[i][0]));
    return h('div', null, h('div', { class: 'calc-grid' }, h('div', { class: 'field' }, h('label', null, t('ns.calc.currency')), cur), basic),
      h('details', { class: 'calc-more' }, h('summary', null, t('ns.calc.more')), h('div', { class: 'calc-grid' }, adv)));
  };
  root.append(loading());
  api('GET', `/ideas/${ideaId}/numbers`).then(({ numbers }) => {
    root.replaceChildren(h('div', { class: 'row between' }, h('div', null, h('h3', null, t('ns.calc.title')), h('p', { class: 'muted' }, t('ns.calc.text'))), saved),
      form(numbers || { ...DEFAULT_INPUTS, currency: state.locale === 'tr' ? 'TRY' : 'USD' }), results);
    draw();
  }).catch((ex) => root.replaceChildren(alertBox('error', errText(ex))));
  return root;
}

// ---------- business plan: GO / NO GO, summary, strategy, contacts, resources, scorecard, starting numbers ----------
const VERDICT_KIND = { go: 'ok', go_if: 'warn', no_go: 'bad' };
const SCORE_GROUPS = [['financial', ['financial']], ['intangible', ['moral', 'reputation']], ['tangible', ['premises', 'fixed_assets', 'customers', 'sustainability']]];

function businessPlanView(p, ideaId) {
  const scoreOf = (f) => p.scorecard.find((x) => x.factor === f);
  const avg = p.scorecard.reduce((s, x) => s + x.score, 0) / p.scorecard.length;
  const money = (v) => new Intl.NumberFormat(state.locale, { style: 'currency', currency: p.numbers.currency, maximumFractionDigits: 0 }).format(v);
  const useErr = h('div');
  const useBtn = h('button', { class: 'primary', onclick: async () => {
    useErr.replaceChildren();
    try {
      const { numbers } = await api('GET', `/ideas/${ideaId}/numbers`);
      if (numbers?.price && !confirm(t('bp.useConfirm'))) return;
      await api('PUT', `/ideas/${ideaId}/numbers`, { ...inputsFromPlan(p.numbers), taxPct: numbers?.taxPct ?? 0 });
      location.hash = `#/ideas/${ideaId}/numbers`;
    } catch (ex) { useErr.append(alertBox('error', errText(ex))); }
  } }, icon('calculator'), t('bp.useNumbers'));
  const sum = p.executiveSummary;
  // the decision and the summary are always shown; the rest opens on request
  const acc = (ic, title, right, ...body) => h('details', { class: 'bp-acc' }, h('summary', null, icon(ic), h('span', null, title), right), h('div', { class: 'bp-acc-body' }, body));
  return h('div', { class: 'bp' },
    h('div', { class: 'bp-decision ' + VERDICT_KIND[p.decision.verdict] },
      h('div', { class: 'bp-verdict' }, h('span', { class: 'r-label' }, t('bp.decision')), h('strong', null, t('bp.verdict.' + p.decision.verdict))),
      h('div', { class: 'bp-reason' }, h('p', null, p.decision.reason),
        p.decision.conditions.length ? [h('p', { class: 'r-label' }, t(p.decision.verdict === 'go_if' ? 'bp.conditions' : 'bp.watchFor')), h('ul', null, p.decision.conditions.map((c) => h('li', null, c)))] : null)),
    p.clusters.length ? h('div', { class: 'bp-clusters' }, h('span', { class: 'muted small' }, t('bp.clusters')), p.clusters.map((c) => h('span', { class: 'chip static' }, t('bp.cluster.' + c)))) : null,

    h('h4', { class: 'bp-h' }, icon('file-text'), t('bp.summary')),
    h('div', { class: 'bp-sum' }, [['problem', sum.problem], ['solution', sum.solution], ['customers', sum.customers], ['businessModel', sum.businessModel], ['edge', sum.edge], ['nextMilestone', sum.nextMilestone]]
      .map(([k, v]) => h('div', { class: 'plan-box' }, h('p', { class: 'r-label' }, t('bp.sum.' + k)), h('p', null, v)))),

    acc('compass', t('bp.strategy'), null,
    h('div', { class: 'grid cols-2 tight' },
      h('div', { class: 'plan-box' }, h('p', { class: 'r-label' }, t('bp.shortTerm')), h('ol', { class: 'plan-steps' }, p.strategy.shortTerm.map((x) => h('li', null, x)))),
      h('div', { class: 'plan-box' }, h('p', { class: 'r-label' }, t('bp.longTerm')), h('ol', { class: 'plan-steps' }, p.strategy.longTerm.map((x) => h('li', null, x)))))),

    acc('gauge', t('bp.scorecard'), h('span', { class: 'bp-avg' }, t('bp.avg', { n: avg.toFixed(1) })),
    h('div', { class: 'bp-score-groups' }, SCORE_GROUPS.map(([g, factors]) => h('div', { class: 'plan-box bp-score-group' },
      h('p', { class: 'r-label' }, t('bp.group.' + g)),
      factors.map((f) => { const x = scoreOf(f); return h('div', { class: 'bp-score' },
        h('div', { class: 'bp-score-top' }, h('span', null, t('bp.factor.' + f)), h('b', { class: 'num' }, `${x.score}/10`)), bar(x.score * 10), h('p', { class: 'muted small' }, x.note)); }))))),

    acc('users', t('bp.contactsAndResources'), null,
    h('div', { class: 'grid cols-2 tight bp-two' },
      h('div', null, h('p', { class: 'r-label' }, t('bp.contacts')),
        h('ol', { class: 'plan-channels' }, p.contacts.map((c) => h('li', null, h('strong', null, c.who), h('p', { class: 'muted' }, c.why), h('p', null, c.how))))),
      h('div', null,
        h('p', { class: 'r-label' }, t('bp.people')),
        h('ul', { class: 'bp-list' }, p.resources.people.map((x) => h('li', null, h('strong', null, x.role), ' · ', h('span', { class: 'muted' }, x.when), h('p', null, x.why)))),
        h('p', { class: 'r-label' }, t('bp.materials')),
        h('ul', { class: 'bp-list' }, p.resources.materials.map((x) => h('li', null, h('strong', null, x.item), h('p', null, x.why))))))),

    acc('wallet', t('bp.numbers'), null,
    h('div', { class: 'lp-stats four' },
      [['bp.n.price', money(p.numbers.price)], ['bp.n.unitCost', money(p.numbers.unitCost)], ['bp.n.sales', String(p.numbers.salesFirstMonth)], ['bp.n.fixed', money(p.numbers.fixedMonthly)]]
        .map(([k, v]) => h('div', { class: 'lp-stat' }, h('span', { class: 'l' }, t(k)), h('span', { class: 'n' }, v)))),
    h('div', { class: 'table-wrap' }, h('table', { class: 'bp-items' },
      h('thead', null, h('tr', null, h('th', null, t('bp.item')), h('th', null, t('bp.kind')), h('th', { class: 'r' }, t('bp.amount')))),
      h('tbody', null, p.numbers.startupItems.map((i) => h('tr', null, h('td', null, i.item), h('td', null, h('span', { class: 'badge neutral' }, t('bp.kind.' + i.kind))), h('td', { class: 'r num' }, money(i.amount))))),
      h('tfoot', null, h('tr', null, h('td', { colspan: 2 }, t('bp.total')), h('td', { class: 'r num' }, money(p.numbers.startupItems.reduce((s, i) => s + i.amount, 0))))))),
    h('p', { class: 'r-label' }, t('bp.assumptions')),
    h('ul', { class: 'plan-warn' }, p.numbers.assumptions.map((a) => h('li', null, a))),
    h('div', { class: 'wt-controls' }, useBtn, h('span', { class: 'muted small' }, t('bp.useHelp'))), useErr));
}

function businessPlanCard(ideaId, hasAnalysis) {
  const body = h('div');
  const root = h('div', { class: 'card bp-card', id: 'plan' }, secHead('target', t('bp.title'), t('bp.intro'), 'green'), body);
  const err = h('div');
  let timer = null;
  const load = async () => draw(await api('GET', `/ideas/${ideaId}/business-plan`));
  const start = async () => {
    err.replaceChildren();
    try { draw(await api('POST', `/ideas/${ideaId}/business-plan`)); } catch (ex) { err.append(alertBox('error', errText(ex))); }
  };
  function draw(s) {
    clearTimeout(timer);
    let out;
    if (!hasAnalysis || !s.analysisId) out = h('p', { class: 'muted' }, t('bp.needAnalysis'));
    else if (!s.plan) {
      const older = s.olderPlan ? h('button', { type: 'button', class: 'ghost tiny', onclick: async () => {
        const { plan } = await api('GET', `/ideas/${ideaId}/business-plan/${s.olderPlan.analysisId}`);
        older.replaceWith(h('div', null, h('p', { class: 'muted small' }, t('bp.olderNote', { date: fmtDay(s.olderPlan.createdAt) })), businessPlanView(plan, ideaId)));
      } }, t('bp.older')) : null;
      out = h('div', null,
        h('ul', { class: 'bp-promise' }, ['decision', 'summary', 'strategy', 'contacts', 'scorecard', 'numbers'].map((k) => h('li', null, icon('check'), t('bp.promise.' + k)))),
        h('div', { class: 'wt-controls' }, h('button', { class: 'primary', onclick: start }, icon('sparkles'), t('bp.make')), h('span', { class: 'muted' }, t('bp.free'))), older);
    } else if (s.plan.status === 'running') {
      out = h('p', { class: 'wt-running', role: 'status' }, h('span', { class: 'spinner small' }), t('bp.running'));
      timer = setTimeout(() => { if (root.isConnected) load().catch(() => {}); }, 2000);
    } else if (s.plan.status === 'failed') {
      out = h('div', null, alertBox('error', t('fail.' + (s.plan.errorCode || 'provider_error'))), h('button', { onclick: start }, t('bp.retry')));
    } else {
      out = h('div', null, s.plan.sample ? alertBox('warn', t('bp.sample')) : null, businessPlanView(s.plan.result, ideaId),
        h('p', { class: 'muted small' }, t('bp.madeOn', { date: fmtDay(s.plan.createdAt) })));
    }
    body.replaceChildren(err, out);
  }
  body.append(loading());
  load().catch((ex) => body.replaceChildren(alertBox('error', errText(ex))));
  return root;
}

// ---------- 5-year financial plan (computed in calc.js from the calculator inputs) ----------
function financialPlan(inputs, money) {
  const s = statements(inputs);
  const yrs = s.years;
  const head = h('thead', null, h('tr', null, h('th', null, ''), yrs.map((y) => h('th', { class: 'r' }, t('fp.year', { n: y.year })))));
  const row = (label, get, cls = '') => h('tr', { class: cls }, h('td', null, t(label)), yrs.map((y) => { const v = get(y) || 0; return h('td', { class: 'r num' + (v < 0 ? ' neg' : '') }, money(v)); }));
  const table = (title, rows) => h('div', { class: 'fp-table' }, h('p', { class: 'r-label' }, title), h('div', { class: 'table-wrap' }, h('table', null, head.cloneNode(true), h('tbody', null, rows))));
  const tile = (label, value, sub) => h('div', { class: 'lp-stat' }, h('span', { class: 'l' }, label), h('span', { class: 'n' }, value), sub ? h('span', { class: 'muted s' }, sub) : null);
  return h('div', { class: 'fp' },
    h('h3', null, t('fp.title')), h('p', { class: 'muted' }, t('fp.text')),
    h('div', { class: 'lp-stats four' },
      tile(t('fp.capitalNeed'), money(s.capitalNeed), s.lowestCashMonth ? t('fp.lowest', { n: s.lowestCashMonth }) : t('fp.noGap')),
      tile(t('fp.capital'), money(s.capital), t('fp.buffer', { v: money(s.safetyBuffer) })),
      tile(t('fp.breakEven'), s.breakEvenMonth ? t('ns.calc.month', { n: s.breakEvenMonth }) : '–', s.breakEvenMonth ? t('fp.breakEvenSub') : t('fp.notIn5')),
      tile(t('fp.net5'), money(s.totalNetIncome), t('fp.net5Sub'))),
    h('details', { class: 'calc-table fp-more' }, h('summary', null, t('fp.showAll')),
    h('p', { class: 'r-label chart-title' }, t('fp.chartTitle')),
    cashChart(s.months.map((m) => ({ month: m.month, cash: m.cash, profit: m.operating })), money, t('fp.chartLabel')),
    table(t('fp.pl'), [
      row('fp.revenue', (y) => y.revenue), row('fp.cogs', (y) => -y.cogs), row('fp.gross', (y) => y.grossProfit, 'sub'),
      row('fp.fixed', (y) => -y.fixed), row('fp.startupExpense', (y) => -y.startupExpense), row('fp.depreciation', (y) => -y.depreciation),
      row('fp.operating', (y) => y.operatingProfit, 'sub'), row('fp.tax', (y) => -y.tax), row('fp.net', (y) => y.netIncome, 'total')]),
    table(t('fp.cf'), [
      row('fp.cfOperating', (y) => y.cashFlow.operating), row('fp.cfInvesting', (y) => y.cashFlow.investing), row('fp.cfFinancing', (y) => y.cashFlow.financing),
      row('fp.cfNet', (y) => y.cashFlow.net, 'sub'), row('fp.cfEnd', (y) => y.cashFlow.endCash, 'total')]),
    table(t('fp.bs'), [
      row('fp.bsCash', (y) => y.balance.cash), row('fp.bsAssets', (y) => y.balance.fixedAssets), row('fp.bsTotalAssets', (y) => y.balance.totalAssets, 'sub'),
      row('fp.bsCapital', (y) => y.balance.capital), row('fp.bsRetained', (y) => y.balance.retained), row('fp.bsEquity', (y) => y.balance.totalEquity, 'total')])),
    h('p', { class: 'help' }, t('fp.honest')));
}


const LABEL_KIND = { verified: 'ok', sourced: 'ok', assumed: 'warn', missing: 'neutral' };
// Only http(s) links are ever rendered, and they open in a new tab without access to this page.
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const extLink = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);

function claimList(claims, sourcesById) {
  return h('ul', { class: 'claims' }, claims.map((c) => h('li', null,
    h('span', { class: 'badge ' + (LABEL_KIND[c.label] || 'neutral') }, t('label.' + c.label)),
    h('span', { class: 'claim-text' }, c.text,
      (c.sourceIds || []).map((id) => {
        const src = sourcesById[id];
        const url = src && safeUrl(src.url);
        return url ? h('span', { class: 'cite' }, ' ', extLink(url, '[' + id.slice(1) + ']')) : null;
      }),
      (c.evidenceIds || []).length ? h('span', { class: 'ev-mark' }, t('an.yourEvidence')) : null,
      c.containsFigures && c.label === 'assumed' ? h('span', { class: 'figures' }, t('an.figures')) : null))));
}

function sourcesSection(sources) {
  const usable = sources.filter((s) => safeUrl(s.url));
  if (!usable.length) return null;
  return h('section', { class: 'card r-sec', id: 'r-sources' }, secHead('globe', t('an.sources'), t('an.sourcesNote'), 'slate'),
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
  const plan = a.result.validationPlan || (a.result.questionsToValidate || []).map((question) => ({ question, action: '' }));
  const startBtn = plan.length ? h('button', { class: 'primary small-btn', onclick: async () => {
    try { await api('POST', `/ideas/${a.ideaId}/checks/from-analysis`); } catch { /* already there or none: the workspace shows the state */ }
    location.hash = `#/ideas/${a.ideaId}/test`;
  } }, t('an.startValidating')) : null;
  const sources = a.result.sources || [];
  shell(h('div', { class: 'stack' },
    pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [a.ideaSnapshot.title, '#/ideas/' + a.ideaId], [t('an.reportCrumb')]], eyebrow: t('an.reportEyebrow'), title: a.ideaSnapshot.title, sub: t('an.generatedOn', { date: fmtDay(a.completedAt) }), actions: shareControl(a.id) }),
    a.provider === 'mock' ? alertBox('warn', t('an.mockBanner')) : null,
    (a.result.research || {}).status === 'failed' ? alertBox('warn', t('an.researchFailed')) : null,
    a.ideaSnapshot.evidenceUpdate ? alertBox('info', (a.ideaSnapshot.evidenceUpdate.evidence.length === 1 ? t('an.updatedBanner1') : t('an.updatedBanner', { n: a.ideaSnapshot.evidenceUpdate.evidence.length }))) : null,
    sources.length ? alertBox('info', t('an.sourcedBanner')) : alertBox('warn', t('an.unverifiedBanner')),
    reportSections(a.result, { previousScores: a.previousScores, planAction: startBtn }),
    h('p', { class: 'muted' }, t('an.meta', { date: fmtDate(a.completedAt), provider: a.provider + (a.model ? '/' + a.model : ''), lang: a.outputLanguage, tokens: a.inputTokens + a.outputTokens }))), 'dash');
}

/** The body of a report, shared by the owner's view and the public shared view. */
function reportSections(r, { previousScores = null, planAction = null } = {}) {
  const sources = r.sources || []; // analyses made before research existed have no sources
  const sourcesById = Object.fromEntries(sources.map((s) => [s.id, s]));
  const SEC_ICON = { scores: ['chart-column', 'indigo'], market: ['users', 'sky'], swot: ['layers', 'green'], risks: ['shield-alert', 'rose'], questions: ['circle-help', 'indigo'], unknowns: ['info', 'slate'] };
  const section = (id, title, sub, ...kids) => h('section', { class: 'card r-sec', id: 'r-' + id, 'aria-label': title },
    secHead(...(SEC_ICON[id] || ['file-text', 'indigo']).slice(0, 1), title, sub, (SEC_ICON[id] || [])[1] || 'indigo'), ...kids);
  const prevScore = Object.fromEntries((previousScores || []).map((p) => [p.dimension, p.score]));
  const delta = (s) => {
    const before = prevScore[s.dimension];
    if (before === undefined || before === s.score) return null;
    const d = s.score - before;
    return h('span', { class: 'delta ' + (d > 0 ? 'up' : 'down'), title: t('an.was', { score: before }) }, (d > 0 ? '+' : '−') + Math.abs(d));
  };
  const plan = r.validationPlan || (r.questionsToValidate || []).map((question) => ({ question, action: '' }));
  const avg = r.scores.length ? r.scores.reduce((a, s) => a + s.score, 0) / r.scores.length : 0;
  const ev = r.evidence || { verified: 0, sourced: 0, assumed: 0 };
  const evTotal = (ev.verified || 0) + (ev.sourced || 0) + (ev.assumed || 0);
  const evBar = h('div', { class: 'ev-bar', role: 'img', 'aria-label': t('an.ev.aria', { s: ev.sourced || 0, a: ev.assumed || 0, v: ev.verified || 0 }) },
    [['verified', ev.verified], ['sourced', ev.sourced], ['assumed', ev.assumed]].filter(([, n]) => n > 0).map(([k, n]) => { const x = h('span', { class: 'ev-' + k }); x.style.flexGrow = String(n); return x; }));
  const evLegend = h('ul', { class: 'ev-legend' }, [['verified', ev.verified], ['sourced', ev.sourced], ['assumed', ev.assumed]].filter(([k, n]) => n > 0 || k !== 'verified')
    .map(([k, n]) => h('li', null, h('span', { class: 'ev-dot ev-' + k, 'aria-hidden': 'true' }), t('label.' + k), h('strong', { class: 'num' }, String(n || 0)))));
  const nav = h('nav', { class: 'r-nav', 'aria-label': t('an.nav') }, [
    ['overview', 'an.nav.overview'], ['scores', 'an.scorecard'], ['market', 'an.market'], ['swot', 'an.swot'], ['risks', 'an.risks'], ['next', 'an.nav.next'], ...(sources.length ? [['sources', 'an.sources']] : []),
  ].map(([id, k]) => h('button', { type: 'button', onclick: () => document.getElementById('r-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, t(k))));
  const SWOT_LETTER = { strengths: 'S', weaknesses: 'W', opportunities: 'O', threats: 'T' };
  const LEVEL_KIND = { high: 'bad', medium: 'warn', low: 'ok' };
  return [
    nav,
    h('section', { class: 'card r-hero', id: 'r-overview', 'aria-label': t('an.assessment') },
      h('div', { class: 'r-hero-main' },
        h('div', { class: 'grade' }, h('span', { class: 'badge big ' + GRADE_KIND[r.assessment.grade] }, t('grade.' + r.assessment.grade)),
          h('span', { class: 'muted' }, t('an.classification', { type: t('type.' + r.classification.type), sector: r.classification.sector }))),
        h('p', { class: 'r-lead' }, r.summary),
        h('p', { class: 'r-rationale' }, r.assessment.rationale),
        r.assessment.whatWouldChange.length ? h('div', { class: 'r-change' }, h('h3', null, t('an.whatWouldChange')), h('ul', { class: 'plain' }, r.assessment.whatWouldChange.map((x) => h('li', null, x)))) : null),
      h('aside', { class: 'r-hero-side' },
        h('div', { class: 'r-avg' }, h('span', { class: 'big num' }, avg.toFixed(1)), h('span', { class: 'of' }, t('dash.avgOf'))),
        h('div', { class: 'r-conf' }, t('an.confidence', { level: t('conf.' + r.confidence) })),
        evTotal ? h('div', { class: 'r-ev' }, h('div', { class: 'r-ev-title' }, t('an.ev.title')), evBar, evLegend) : null)),
    section('scores', t('an.scorecard'), t('an.scoresSub'), h('div', { class: 'score-tiles' }, r.scores.map((s) =>
      h('div', { class: 'score-tile' },
        h('div', { class: 'st-head' }, h('span', { class: 'st-name' }, t('dim.' + s.dimension)), h('span', { class: 'st-val num' }, delta(s), h('strong', null, String(s.score)), h('span', { class: 'of' }, '/10'))),
        bar(s.score * 10),
        h('p', { class: 'st-why' }, s.explanation))))),
    section('market', t('an.market'), null, h('div', { class: 'market-cols' },
      [['an.targetAudience', r.market.targetAudience], ['an.competitors', r.market.competitors], ['an.trends', r.market.trends]].map(([k, c]) => h('div', { class: 'market-col' }, h('h3', null, t(k)), claimList(c, sourcesById))))),
    section('swot', t('an.swot'), t('an.swotSub'), h('div', { class: 'swot-quads' }, ['strengths', 'weaknesses', 'opportunities', 'threats'].map((k) =>
      h('div', { class: 'quad q-' + k }, h('h3', null, h('span', { class: 'q-letter', 'aria-hidden': 'true' }, SWOT_LETTER[k]), t('swot.' + k)), claimList(r.swot[k], sourcesById))))),
    section('risks', t('an.risks'), null, h('div', { class: 'risk-cards' }, [...r.risks].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.level) - ['high', 'medium', 'low'].indexOf(b.level)).map((x) =>
      h('div', { class: 'risk-card lvl-' + x.level },
        h('div', { class: 'row between' }, h('strong', null, t('risk.cat.' + x.category)), h('span', { class: 'badge ' + LEVEL_KIND[x.level] }, t('risk.level.' + x.level))),
        h('p', null, x.description),
        h('div', { class: 'mitigation' }, h('span', { class: 'r-label' }, t('an.reduceIt')), h('p', null, x.mitigation)))))),
    h('div', { class: 'r-two', id: 'r-next' },
      section('questions', t('an.questions'), null, h('ol', { class: 'q-list' }, plan.map((x) => h('li', null, h('strong', null, x.question), x.action ? h('span', { class: 'muted' }, x.action) : null))), planAction),
      section('unknowns', t('an.uncertainties'), null, h('ul', { class: 'plain' }, r.uncertainties.map((x) => h('li', null, x))))),
    sourcesSection(sources),
    h('p', { class: 'muted r-foot' }, t('an.financeNote')),
  ];
}

// ---------- share a report ----------
const reportUrl = (token) => `${location.origin}/#/r/${token}`;

/** "Share" button on the owner's analysis; opens a small panel with the link, view count and "turn off". */
function shareControl(analysisId) {
  const wrap = h('div', { class: 'share-ctl' });
  const panel = h('div', { class: 'share-panel', hidden: true });
  const err = h('div');
  const draw = (share) => {
    err.replaceChildren();
    if (!share) {
      panel.replaceChildren(h('h3', null, t('sh.title')), h('p', { class: 'muted' }, t('sh.text')), err,
        h('button', { class: 'primary', onclick: () => run(async () => draw((await api('POST', `/analyses/${analysisId}/share`)).share)) }, t('sh.create')));
      return;
    }
    const url = reportUrl(share.token);
    const input = h('input', { type: 'text', readonly: true, value: url, 'aria-label': t('sh.link'), onfocus: (e) => e.target.select() });
    const copy = h('button', { type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(url); copy.textContent = t('sv.copied'); } catch { input.select(); }
      setTimeout(() => { copy.textContent = t('sv.copy'); }, 2000);
    } }, t('sv.copy'));
    panel.replaceChildren(h('h3', null, t('sh.title')), h('p', { class: 'muted' }, t('sh.live')), err,
      h('div', { class: 'share-row' }, input, copy),
      h('div', { class: 'share-row' },
        h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(t('sh.shareText') + ' ' + url), target: '_blank', rel: 'noopener noreferrer' }, t('sv.whatsapp')),
        h('a', { class: 'btn', href: '#/r/' + share.token, target: '_blank', rel: 'noopener' }, t('sh.preview'))),
      h('div', { class: 'share-foot' },
        h('span', { class: 'muted' }, share.views === 1 ? t('sh.views1') : t('sh.views', { n: share.views })),
        h('button', { type: 'button', class: 'ghost tiny danger', onclick: () => { if (confirm(t('sh.offConfirm'))) run(async () => { await api('DELETE', `/analyses/${analysisId}/share`); draw(null); }); } }, t('sh.off'))));
  };
  const run = async (fn) => { try { await fn(); } catch (ex) { err.replaceChildren(alertBox('error', errText(ex))); } };
  const btn = h('button', { type: 'button', 'aria-expanded': 'false', onclick: async () => {
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) { panel.replaceChildren(loading()); await run(async () => draw((await api('GET', `/analyses/${analysisId}/share`)).share)); }
  } }, icon('share-2'), t('sh.button'));
  wrap.append(btn, panel);
  return wrap;
}

/** The public, read-only report (#/r/<token>). No account; nothing private about the founder is included. */
async function sharedReportView(token) {
  const root = document.getElementById('app');
  const frame = (...kids) => root.replaceChildren(
    h('div', { class: 'topbar' }, h('div', { class: 'topbar-inner' }, brand(), h('span', { class: 'spacer' }),
      h('a', { class: 'btn primary small', href: '#/' }, t('sh.public.cta')))),
    h('main', null, h('div', { class: 'stack' }, kids)));
  let rep;
  try { rep = (await api('GET', '/public/reports/' + encodeURIComponent(token))).report; } catch {
    frame(h('div', { class: 'card empty' }, h('h1', null, t('sh.public.notFound')), h('p', { class: 'muted' }, t('sh.public.notFoundText')), h('a', { class: 'btn primary', href: '#/' }, t('sh.public.cta'))));
    return;
  }
  setLocale(rep.outputLanguage, false);
  document.title = rep.idea.title + ' · ' + t('app.name');
  const v = rep.validation;
  const ideaRows = [['sh.fact.problem', rep.idea.problem], ['sh.fact.customer', rep.idea.targetCustomer], ['sh.fact.revenue', rep.idea.revenueModel], ['sh.fact.market', rep.idea.targetMarket]].filter(([, x]) => x);
  frame(
    h('div', { class: 'shared-head' },
      h('p', { class: 'r-label' }, t('sh.public.label')),
      h('h1', null, rep.idea.title),
      h('p', { class: 'lead' }, rep.idea.description),
      ideaRows.length ? h('dl', { class: 'idea-facts' }, ideaRows.map(([k, x]) => [h('dt', null, t(k)), h('dd', null, x)])) : null,
      h('p', { class: 'muted small' }, t('sh.public.date', { date: fmtDay(rep.completedAt) }))),
    rep.sample ? alertBox('warn', t('sh.public.sample')) : null,
    v.checksTotal || v.surveyAnswers || v.notes ? h('div', { class: 'card tested' },
      h('div', null, h('h2', null, t('sh.public.tested')),
        h('p', { class: 'muted' }, [
          t('val.progress', { done: v.checksDone, total: v.checksTotal }),
          v.surveyAnswers ? (v.surveyAnswers === 1 ? t('sv.count1') : t('sv.count', { n: v.surveyAnswers })) : null,
          v.notes ? (v.notes === 1 ? t('val.noteCount1') : t('val.noteCount', { n: v.notes })) : null,
          rep.evidenceUsed ? t('sh.public.updated') : null,
        ].filter(Boolean).join(' · '))),
      v.checksTotal ? h('div', { class: 'val-progress' }, bar((v.checksDone / v.checksTotal) * 100)) : null) : null,
    reportSections(rep.result),
    h('div', { class: 'card shared-cta' }, h('div', null, h('h2', null, t('sh.public.ctaTitle')), h('p', { class: 'muted' }, t('sh.public.ctaText'))),
      h('a', { class: 'btn primary large', href: '#/' }, t('sh.public.cta'))));
}

// ---------- public home page ----------
/** Home hero: type the idea first; it is kept through sign-up and filled in on the new-idea page. */
function tryBox() {
  const input = h('input', { type: 'text', class: 'try-input', placeholder: t('home.try.placeholder'), 'aria-label': t('home.try.placeholder'), maxlength: 600, value: getDraft() });
  return h('form', { class: 'try', onsubmit: (e) => { e.preventDefault(); setDraft(input.value.trim()); location.hash = state.user ? '#/ideas/new' : '#/register'; } },
    input, h('button', { class: 'primary', type: 'submit' }, t('home.try.button')));
}

function homeView() {
  const ctas = () => state.user
    ? h('div', { class: 'ctas' }, h('a', { class: 'btn primary large', href: '#/ideas/new' }, t('nav.newIdea')), h('a', { class: 'btn large', href: '#/' }, t('home.cta.dashboard')))
    : h('div', { class: 'ctas' }, h('a', { class: 'btn primary large', href: '#/register' }, t('home.cta.start')), h('a', { class: 'btn large', href: '#/login' }, t('auth.login')));
  const head = (title, text) => h('div', { class: 'sec-head' }, h('h2', null, title), text ? h('p', null, text) : null);
  const card = (n, title, text) => h('div', { class: 'feature' }, n ? h('span', { class: 'step-n' }, n) : null, h('h3', null, title), h('p', null, text));
  const faq = (q, a) => h('details', null, h('summary', null, q), h('p', null, a));

  shell(h('div', { class: 'home' },
    h('section', { class: 'home-hero' }, h('div', { class: 'wrap hero-grid' },
      h('div', { class: 'hero-copy reveal' },
        h('span', { class: 'eyebrow' }, t('home.hero.eyebrow')),
        h('h1', null, t('home.hero.title1'), ' ', h('span', { class: 'mark' }, t('home.hero.titleMark')), t('home.hero.title2')),
        h('p', { class: 'hero-sub' }, t('home.hero.text')),
        tryBox(),
        h('ul', { class: 'hero-points' }, ['p1', 'p2', 'p3'].map((k) => h('li', null, h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'), t('home.hero.' + k))))),
      h('div', { class: 'hero-demo reveal delay' }, heroDemo()))),

    h('section', { class: 'home-sec' }, h('div', { class: 'wrap' },
      head(t('home.how.title'), t('home.how.text')),
      h('div', { class: 'how-steps' },
        howStep('1', 'home.how.1', h('div', { class: 'mini-input' }, t('home.demo.3.idea'), h('span', { class: 'dm-caret', 'aria-hidden': 'true' }))),
        howStep('2', 'home.how.2', h('div', { class: 'mini-scores' }, [['feasibility', 8], ['customer_demand', 7], ['competition', 4]].map(([d, v]) =>
          h('div', { class: 'dm-row' }, h('span', { class: 'dm-name' }, t('dim.' + d)), bar(v * 10), h('b', { class: 'num' }, String(v)))),
          h('span', { class: 'badge warn' }, t('bp.verdict.go_if')))),
        howStep('3', 'home.how.3', h('div', { class: 'hw-checks' }, ['how.test.c1', 'how.test.c2', 'how.test.c3'].map((k, i) => h('div', { class: 'hw-check' + (i < 2 ? ' done' : '') }, h('span', null, i < 2 ? '✓' : ''), t(k)))))),
      h('p', { class: 'how-more' }, h('a', { href: '#/how' }, t('home.how.more'), ' →')))),

    h('section', { class: 'home-sec tinted' }, h('div', { class: 'wrap' },
      head(t('home.get.title'), t('home.get.text')),
      h('div', { class: 'features three' },
        card(null, t('home.get.1.title'), t('home.get.1.text')),
        card(null, t('home.get.2.title'), t('home.get.2.text')),
        card(null, t('home.get.3.title'), t('home.get.3.text')),
        card(null, t('home.get.4.title'), t('home.get.4.text')),
        card(null, t('home.get.5.title'), t('home.get.5.text')),
        card(null, t('home.get.6.title'), t('home.get.6.text'))))),

    h('section', { class: 'home-sec' }, h('div', { class: 'wrap' },
      head(t('home.honest.title'), t('home.honest.text')),
      h('div', { class: 'features three' },
        h('div', { class: 'feature' }, h('span', { class: 'badge ok' }, t('label.sourced')), h('p', null, t('home.honest.sourced'))),
        h('div', { class: 'feature' }, h('span', { class: 'badge warn' }, t('label.assumed')), h('p', null, t('home.honest.assumed'))),
        h('div', { class: 'feature' }, h('span', { class: 'badge neutral' }, t('home.honest.numbers.label')), h('p', null, t('home.honest.numbers')))))),

    h('section', { class: 'home-sec tinted' }, h('div', { class: 'wrap narrow' },
      head(t('home.faq.title')),
      h('div', { class: 'faq-list' },
        faq(t('home.faq.1.q'), t('home.faq.1.a')),
        faq(t('home.faq.2.q'), t('home.faq.2.a')),
        faq(t('home.faq.3.q'), t('home.faq.3.a')),
        faq(t('home.faq.4.q'), t('home.faq.4.a')),
        faq(t('home.faq.5.q'), t('home.faq.5.a'))))),

    h('section', { class: 'home-sec' }, h('div', { class: 'wrap' },
      h('div', { class: 'final' }, h('h2', null, t('home.final.title')), h('p', null, t('home.final.text')), ctas()))),

    h('footer', { class: 'home-foot' }, h('div', { class: 'wrap' },
      h('span', { class: 'foot-brand' }, h('img', { src: '/logo-96.png', alt: '', width: 22, height: 22 }), t('app.name')), h('span', { class: 'foot-links' }, h('a', { href: '#/how' }, t('nav.how')), h('a', { href: '#/pricing' }, t('nav.pricing')), h('a', { href: '#/privacy' }, t('nav.privacy')), h('span', null, t('home.foot.note')))))), 'home');
  revealOnScroll(document.querySelectorAll('.home .feature, .home .how-step, .home .sec-head, .home .final, .home .faq-list, .home .stat'));
}

/** One "How it works" step: a number, a small picture of that part of the app, a title and a sentence. */
function howStep(n, key, picture) {
  return h('div', { class: 'how-step' },
    h('div', { class: 'how-pic', 'aria-hidden': 'true' }, picture),
    h('div', { class: 'how-text' }, h('span', { class: 'how-n' }, n), h('h3', null, t(key + '.title')), h('p', null, t(key + '.text'))));
}

/** Sections fade up as they come into view. Without IntersectionObserver (or with reduced motion) they are simply shown. */
function revealOnScroll(els) {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15 });
  els.forEach((el, i) => { el.classList.add('scroll-in'); el.style.transitionDelay = (i % 3) * 90 + 'ms'; io.observe(el); });
}

/**
 * The animated example on the home page: an idea is typed, the web search runs, the six scores fill,
 * the verdict appears, then one finding and one risk. Three examples play in a loop.
 * Clearly marked as an example; with reduced motion the finished first example is shown without animation.
 */
const DEMOS = [
  { grade: 'promising', scores: [7, 6, 8, 8, 5, 7] },
  { grade: 'high_risk', scores: [6, 4, 4, 5, 3, 5] },
  { grade: 'needs_work', scores: [8, 5, 6, 7, 4, 5] },
];
const DEMO_DIMS = ['feasibility', 'originality', 'market_potential', 'customer_demand', 'competition', 'scalability'];
function heroDemo() {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ideaText = h('span', { class: 'dm-text' });
  const caret = h('span', { class: 'dm-caret', 'aria-hidden': 'true' });
  const status = h('div', { class: 'dm-status' });
  const rows = DEMO_DIMS.map((d) => {
    const fill = h('span'); const num = h('b', { class: 'num' }, '–');
    return { el: h('div', { class: 'dm-row' }, h('span', { class: 'dm-name' }, t('dim.' + d)), h('div', { class: 'bar' }, fill), num), fill, num };
  });
  const verdict = h('div', { class: 'dm-verdict' });
  const findings = h('div', { class: 'dm-findings' });
  const dots = h('div', { class: 'dm-dots', 'aria-hidden': 'true' }, DEMOS.map(() => h('span')));
  const card = h('figure', { class: 'demo', 'aria-label': t('home.demo.aria') },
    h('div', { class: 'dm-top' }, h('span', { class: 'dm-brand' }, h('img', { src: '/logo-96.png', alt: '', width: 18, height: 18 }), t('app.name')), h('span', { class: 'badge neutral' }, t('home.demo.example'))),
    h('div', { class: 'dm-input' }, ideaText, caret),
    status,
    h('div', { class: 'dm-scores' }, rows.map((r) => r.el)),
    verdict, findings, dots);

  const timers = [];
  const later = (ms, fn) => new Promise((res) => timers.push(setTimeout(() => { if (card.isConnected || ms === 0) fn?.(); res(); }, ms)));
  const alive = () => card.isConnected;
  const reset = () => {
    ideaText.textContent = ''; status.replaceChildren(); verdict.replaceChildren(); findings.replaceChildren();
    verdict.className = 'dm-verdict'; card.classList.remove('fade');
    rows.forEach((r) => { r.fill.style.width = '0%'; r.num.textContent = '–'; });
  };
  const showFinal = (i) => {
    const d = DEMOS[i];
    ideaText.textContent = t(`home.demo.${i + 1}.idea`);
    status.replaceChildren(h('span', { class: 'dm-ok' }, '✓'), t('home.demo.searched'));
    rows.forEach((r, k) => { r.fill.style.width = d.scores[k] * 10 + '%'; r.num.textContent = String(d.scores[k]); });
    const avg = d.scores.reduce((a, b) => a + b, 0) / d.scores.length;
    verdict.replaceChildren(h('span', { class: 'badge big ' + GRADE_KIND[d.grade] }, t('grade.' + d.grade)), h('span', { class: 'dm-avg num' }, avg.toFixed(1), h('small', null, ' /10')));
    verdict.classList.add('on');
    findings.replaceChildren(
      h('div', { class: 'dm-f' }, h('span', { class: 'badge ok' }, t('label.sourced')), h('p', null, t(`home.demo.${i + 1}.finding`))),
      h('div', { class: 'dm-f risk' }, h('span', { class: 'badge bad' }, t('home.demo.risk')), h('p', null, t(`home.demo.${i + 1}.risk`))));
    [...dots.children].forEach((x, k) => x.classList.toggle('on', k === i));
  };
  if (still) { showFinal(0); return card; }

  const play = async (i) => {
    if (!alive()) return;
    reset();
    [...dots.children].forEach((x, k) => x.classList.toggle('on', k === i));
    const d = DEMOS[i];
    const text = t(`home.demo.${i + 1}.idea`);
    await later(500);
    for (let c = 1; c <= text.length; c++) { await later(28); if (!alive()) return; ideaText.textContent = text.slice(0, c); }
    await later(350);
    status.replaceChildren(h('span', { class: 'spinner tiny' }), t('home.demo.searching'));
    await later(1300); if (!alive()) return;
    status.replaceChildren(h('span', { class: 'dm-ok' }, '✓'), t('home.demo.searched'));
    for (let k = 0; k < rows.length; k++) {
      await later(170); if (!alive()) return;
      rows[k].fill.style.width = d.scores[k] * 10 + '%';
      const target = d.scores[k];
      for (let n = 1; n <= target; n++) timers.push(setTimeout(() => { rows[k].num.textContent = String(n); }, n * 45));
    }
    await later(650); if (!alive()) return;
    const avg = d.scores.reduce((a, b) => a + b, 0) / d.scores.length;
    verdict.replaceChildren(h('span', { class: 'badge big ' + GRADE_KIND[d.grade] }, t('grade.' + d.grade)), h('span', { class: 'dm-avg num' }, avg.toFixed(1), h('small', null, ' /10')));
    verdict.classList.add('on');
    await later(550); if (!alive()) return;
    findings.append(h('div', { class: 'dm-f in' }, h('span', { class: 'badge ok' }, t('label.sourced')), h('p', null, t(`home.demo.${i + 1}.finding`))));
    await later(450); if (!alive()) return;
    findings.append(h('div', { class: 'dm-f risk in' }, h('span', { class: 'badge bad' }, t('home.demo.risk')), h('p', null, t(`home.demo.${i + 1}.risk`))));
    await later(4200); if (!alive()) return;
    card.classList.add('fade');
    await later(450); if (!alive()) return;
    play((i + 1) % DEMOS.length);
  };
  // reserve the finished size first so the page does not jump, then start once the card is on the page
  showFinal(0);
  requestAnimationFrame(() => { card.style.minHeight = card.offsetHeight + 'px'; play(0); });
  return card;
}

// ---------- credits (analyses, investor grills and pivot sets share them) ----------
const creditLine = (remaining) => remaining > 0
  ? h('span', null, t('ws.creditNote', { remaining }))
  : h('span', null, t('ws.noCredits'), ' ', h('a', { href: '#/pricing' }, t('pro.getMore')));

// ---------- stress-test card on the idea page: investor grill + pivot explorer ----------
function stressCard(ideaId, idea, latest, usage) {
  const root = h('div', { class: 'card stress', id: 'stress' });
  const err = h('div');
  const grillBox = h('div', { class: 'st-box' });
  const pivotBox = h('div', { class: 'st-box' });
  const tree = h('div');
  let pollTimer = null;
  let creditsLeft = usage.creditsRemaining;
  let lastGrill = null;
  const noCredit = () => creditsLeft <= 0;
  const creditNote = (key) => h('p', { class: 'st-note' }, t(key), noCredit() ? [' · ', h('a', { href: '#/pricing' }, t('pro.getMore'))] : null);

  const drawGrill = (g) => {
    lastGrill = g;
    const s = g.session;
    const startBtn = (label, cls = 'primary') => {
      const b = h('button', { class: cls, disabled: noCredit(), onclick: async () => {
        err.replaceChildren(); b.disabled = true; b.textContent = t('gr.starting');
        try { const r = await api('POST', `/ideas/${ideaId}/grill`, { language: state.locale }); location.hash = '#/grill/' + r.session.id; }
        catch (ex) { err.append(alertBox('error', errText(ex))); b.disabled = false; b.textContent = label; }
      } }, label);
      return b;
    };
    const head = h('div', { class: 'st-head' }, h('span', { class: 'st-icon grill' }, icon('message-square-quote')), h('div', null, h('h3', null, t('gr.title')), h('p', { class: 'muted' }, t('gr.intro'))));
    let body;
    if (!s || s.status === 'failed') body = [h('div', { class: 'st-actions' }, startBtn(t('gr.start'))), creditNote('gr.cost')];
    else if (s.status === 'active') {
      const done = s.turns.filter((x) => x.answer).length;
      body = [h('p', { class: 'st-state' }, t('gr.inProgress', { n: done + 1, total: s.total })),
        h('div', { class: 'st-actions' }, h('a', { class: 'btn primary', href: '#/grill/' + s.id }, t('gr.continue')), startBtn(t('gr.restart'), 'ghost'))];
    } else {
      body = [h('div', { class: 'st-score' }, h('span', { class: 'big num' }, (g.best ?? 0).toFixed(1)), h('span', { class: 'of' }, t('gr.bestOf', { n: g.finished }))),
        s.result ? h('p', { class: 'st-verdict' }, s.result.verdict) : null,
        h('div', { class: 'st-actions' }, s.status === 'finished' ? h('a', { class: 'btn', href: '#/grill/' + s.id }, t('gr.seeScorecard')) : null, startBtn(t('gr.again'))),
        creditNote('gr.cost')];
    }
    grillBox.replaceChildren(head, ...body);
  };

  const drawPivots = (set) => {
    clearTimeout(pollTimer);
    const head = h('div', { class: 'st-head' }, h('span', { class: 'st-icon pivot' }, icon('git-branch')), h('div', null, h('h3', null, t('pv.title')), h('p', { class: 'muted' }, t('pv.intro'))));
    const go = (label, cls = 'primary') => {
      const b = h('button', { class: cls, disabled: noCredit() || !latest, onclick: async () => {
        err.replaceChildren(); b.disabled = true;
        try {
          const set = (await api('POST', `/ideas/${ideaId}/pivots`)).set;
          creditsLeft -= 1;
          drawPivots(set);
          if (lastGrill) drawGrill(lastGrill);
        } catch (ex) { err.append(alertBox('error', errText(ex))); b.disabled = false; }
      } }, label);
      return b;
    };
    let body;
    if (!latest) body = [h('p', { class: 'st-note' }, t('pv.needAnalysis'))];
    else if (!set) body = [h('div', { class: 'st-actions' }, go(t('pv.start'))), creditNote('pv.cost')];
    else if (set.status === 'running') {
      body = [h('div', { class: 'st-running', role: 'status' }, h('span', { class: 'spinner small' }), t('pv.running'))];
      pollTimer = setTimeout(async () => { if (!root.isConnected) return; try { drawPivots((await api('GET', `/ideas/${ideaId}/pivots`)).set); } catch { /* try again on next view */ } }, 1500);
    } else if (set.status === 'failed') body = [alertBox('error', t('pv.failed')), h('div', { class: 'st-actions' }, go(t('pv.retry')))];
    else body = [h('p', { class: 'st-state' }, t('pv.found', { n: set.pivots.length })),
      h('div', { class: 'st-actions' }, h('button', { class: 'btn', onclick: () => tree.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, t('pv.see')), go(t('pv.again'), 'ghost')),
      creditNote('pv.cost')];
    pivotBox.replaceChildren(head, ...body);
    tree.replaceChildren(set && set.status === 'completed' ? pivotTree(set, idea, latest) : '');
  };

  root.append(
    h('div', { class: 'val-head' }, secHead('flame', t('st.title'), t('st.intro'), 'rose')),
    err, h('div', { class: 'st-grid' }, grillBox, pivotBox), tree);
  Promise.all([api('GET', `/ideas/${ideaId}/grill`), api('GET', `/ideas/${ideaId}/pivots`)])
    .then(([g, p]) => { drawGrill(g); drawPivots(p.set); })
    .catch((ex) => err.append(alertBox('error', errText(ex))));
  grillBox.append(loading());
  return root;
}

/** The original idea on the left, its pivots branching out to the right (stacked on phones). */
function pivotTree(set, idea, latest) {
  const orig = Object.fromEntries((latest?.scores || []).map((x) => [x.dimension, x.score]));
  const deltaBadge = (d) => d === 0 ? null : h('span', { class: 'delta ' + (d > 0 ? 'up' : 'down') }, (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1).replace(/\.0$/, ''));
  const card = (p) => {
    const err = h('div');
    const make = h('button', { class: 'primary small-btn', onclick: async () => {
      make.disabled = true; err.replaceChildren();
      try { const r = await api('POST', '/ideas', { title: p.title, description: p.idea }); location.hash = '#/ideas/' + r.idea.id; }
      catch (ex) { err.append(alertBox('error', errText(ex))); make.disabled = false; }
    } }, t('pv.make'));
    return h('article', { class: 'pv-card' },
      h('div', { class: 'pv-top' }, h('span', { class: 'badge kind-' + p.kind }, t('pv.kind.' + p.kind)),
        h('span', { class: 'pv-avg' }, h('strong', { class: 'num' }, p.average.toFixed(1)), h('small', null, '/10'), latest ? deltaBadge(Math.round((p.average - latest.average) * 10) / 10) : null)),
      h('h4', null, p.title),
      h('p', { class: 'pv-idea' }, p.idea),
      h('div', { class: 'score-mini pv-scores' }, p.scores.map((x) => h('div', { class: 'sm-row' },
        h('span', { class: 'sm-name' }, t('dim.' + x.dimension)), bar(x.score * 10), h('span', { class: 'sm-num num' }, String(x.score)),
        orig[x.dimension] !== undefined && orig[x.dimension] !== x.score ? h('span', { class: 'pv-d ' + (x.score > orig[x.dimension] ? 'up' : 'down'), title: t('an.was', { score: orig[x.dimension] }) }, x.score > orig[x.dimension] ? '▲' : '▼') : h('span')))),
      h('dl', { class: 'pv-facts' },
        h('dt', null, t('pv.changes')), h('dd', null, p.whatChanges),
        h('dt', null, t('pv.why')), h('dd', null, p.why),
        h('dt', null, t('pv.risk')), h('dd', null, p.biggestRisk)),
      err, make);
  };
  return h('section', { class: 'pv-tree', 'aria-label': t('pv.treeLabel') },
    set.sample ? alertBox('warn', t('pv.sample')) : null,
    h('div', { class: 'pv-layout' },
      h('div', { class: 'pv-root' },
        h('span', { class: 'r-label' }, t('pv.original')),
        h('strong', null, idea.title),
        latest ? h('div', { class: 'pv-avg' }, h('strong', { class: 'num' }, latest.average.toFixed(1)), h('small', null, '/10')) : null,
        latest ? h('span', { class: 'badge ' + GRADE_KIND[latest.grade] }, t('grade.' + latest.grade)) : null),
      h('div', { class: 'pv-branches' }, set.pivots.map(card))),
    h('p', { class: 'muted pv-foot' }, t('pv.estimate')));
}

// ---------- investor grill: the conversation page ----------
const RATING_KIND = { 1: 'bad', 2: 'warn', 3: 'neutral', 4: 'ok', 5: 'ok' };
async function grillView(id) {
  shell(loading(), 'dash');
  let s = (await api('GET', '/grill/' + id)).session;
  const { idea } = await api('GET', '/ideas/' + s.ideaId);
  const thread = h('div', { class: 'gr-thread', 'aria-live': 'polite' });
  const pips = h('ol', { class: 'gr-pips', 'aria-label': t('gr.progress') });
  const bottom = h('div');
  const err = h('div');
  const investor = (...kids) => h('div', { class: 'gr-msg them' }, h('span', { class: 'gr-avatar' }, icon('user')), h('div', { class: 'gr-bubble' }, h('span', { class: 'gr-who' }, t('gr.investor')), ...kids));
  const you = (text) => h('div', { class: 'gr-msg me' }, h('div', { class: 'gr-bubble' }, h('span', { class: 'gr-who' }, t('gr.you')), h('p', null, text)));
  const ratingDots = (n) => h('span', { class: 'gr-rating ' + RATING_KIND[n], 'aria-label': t('gr.ratingAria', { n, label: t('gr.rating.' + n) }) },
    [1, 2, 3, 4, 5].map((k) => h('span', { class: 'dot' + (k <= n ? ' on' : '') })), h('span', { class: 'gr-rating-label' }, t('gr.rating.' + n)));

  const scorecard = (r) => {
    const ring = svgEl('svg', { viewBox: '0 0 120 120', class: 'gr-ring', 'aria-hidden': 'true' });
    const C = 2 * Math.PI * 52;
    ring.append(svgEl('circle', { cx: 60, cy: 60, r: 52, class: 'track' }), svgEl('circle', { cx: 60, cy: 60, r: 52, class: 'fill', 'stroke-dasharray': `${(r.score / 10) * C} ${C}` }));
    const col = (cls, title, items) => h('div', { class: 'gr-col ' + cls }, h('h3', null, title), h('ul', null, items.map((x) => h('li', null, x))));
    const again = h('button', { class: 'primary', onclick: async () => {
      again.disabled = true; err.replaceChildren();
      try { const n = await api('POST', `/ideas/${s.ideaId}/grill`, { language: state.locale }); location.hash = '#/grill/' + n.session.id; }
      catch (ex) { err.append(alertBox('error', errText(ex))); again.disabled = false; }
    } }, t('gr.again'));
    return h('section', { class: 'card gr-card', 'aria-label': t('gr.scorecard') },
      h('div', { class: 'gr-card-top' },
        h('div', { class: 'gr-ring-wrap' }, ring, h('div', { class: 'gr-ring-text' }, h('strong', { class: 'num' }, r.score.toFixed(1)), h('span', null, '/10'))),
        h('div', null, h('span', { class: 'eyebrow' }, t('gr.readiness')), h('p', { class: 'gr-verdict' }, r.verdict), h('p', { class: 'muted' }, t('gr.scoreHow')))),
      h('div', { class: 'gr-cols' }, col('good', t('gr.strong'), r.strongPoints), col('bad', t('gr.weak'), r.weakPoints), col('next', t('gr.prepare'), r.practiceNext)),
      err, h('div', { class: 'row' }, again, h('a', { class: 'btn', href: '#/ideas/' + s.ideaId }, t('ws.backToIdea')), h('span', { class: 'muted' }, t('gr.cost'))));
  };

  const draw = (pending) => {
    const msgs = [investor(h('p', null, s.opening))];
    s.turns.forEach((tn, i) => {
      msgs.push(investor(h('span', { class: 'gr-qn' }, t('gr.questionN', { n: i + 1, total: s.total })), h('p', { class: 'gr-q' }, tn.question)));
      if (tn.answer) msgs.push(you(tn.answer));
      if (tn.reaction) msgs.push(investor(h('p', null, tn.reaction), ratingDots(tn.rating)));
    });
    if (pending) msgs.push(you(pending), h('div', { class: 'gr-msg them' }, h('span', { class: 'gr-avatar' }, icon('user')), h('div', { class: 'gr-bubble typing', role: 'status' }, h('span', { class: 'sr-only' }, t('gr.thinking')), h('span', { class: 'td' }), h('span', { class: 'td' }), h('span', { class: 'td' }))));
    thread.replaceChildren(...msgs);
    const answered = s.turns.filter((x) => x.answer).length;
    pips.replaceChildren(...Array.from({ length: s.total }, (_, i) => h('li', { class: i < answered ? 'done' : i === answered && s.status === 'active' ? 'now' : '' }, h('span', { class: 'sr-only' }, t('gr.questionN', { n: i + 1, total: s.total })))));
    if (pending) bottom.replaceChildren();
    else if (s.status === 'finished') bottom.replaceChildren(scorecard(s.result));
    else if (s.status === 'active') bottom.replaceChildren(composer());
    else if (s.status !== 'active') bottom.replaceChildren(alertBox('info', t('gr.closed')));
  };

  const composer = () => {
    const box = h('textarea', { id: 'answer', class: 'gr-input', maxlength: MAX_GRILL_ANSWER, placeholder: t('gr.placeholder'), 'aria-label': t('gr.yourAnswer') });
    const count = h('span', { class: 'gr-count num' }, `0/${MAX_GRILL_ANSWER}`);
    const send = h('button', { class: 'primary', type: 'submit' }, t('gr.send'));
    box.addEventListener('input', () => { count.textContent = `${box.value.length}/${MAX_GRILL_ANSWER}`; });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } });
    const form = h('form', { class: 'gr-composer', onsubmit: async (e) => {
      e.preventDefault();
      const text = box.value.trim();
      if (!text) { box.focus(); return; }
      err.replaceChildren();
      draw(text);
      thread.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      try { s = (await api('POST', `/grill/${s.id}/answers`, { answer: text })).session; draw(); }
      catch (ex) {
        draw(); err.append(alertBox('error', errText(ex)));
        const again = bottom.querySelector('textarea'); if (again) { again.value = text; again.dispatchEvent(new Event('input')); }
      }
      (s.status === 'finished' ? bottom : thread.lastElementChild)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      bottom.querySelector('textarea')?.focus();
    } }, box, h('div', { class: 'gr-composer-foot' }, h('span', { class: 'muted' }, t('gr.tip')), count, send));
    return form;
  };

  shell(h('div', { class: 'grill-page' },
    pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [idea.title, '#/ideas/' + s.ideaId], [t('gr.title')]], eyebrow: t('gr.title'), title: idea.title, actions: pips }),
    s.sample ? alertBox('warn', t('gr.sample')) : null,
    h('div', { class: 'card gr-chat' }, thread, err, bottom)), 'dash');
  draw();
  if (s.status === 'active') bottom.querySelector('textarea')?.focus({ preventScroll: true });
}
const MAX_GRILL_ANSWER = 1500;
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) { const el = document.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; }

// ---------- idea battle ----------
const LETTERS = ['A', 'B', 'C'];
/** Which idea to test first, from the scores only: highest average, then customer demand, then fewer high risks. */
function battleWinner(cs) {
  const ranked = [...cs].sort((a, b) => b.avg - a.avg || b.dims.customer_demand - a.dims.customer_demand || a.high - b.high);
  const [w, r] = ranked;
  const reasons = [];
  if (w.avg > r.avg) reasons.push(t('bt.why.avg', { a: w.avg.toFixed(1), b: r.avg.toFixed(1) }));
  const leads = DEMO_DIMS.map((d) => ({ d, lead: w.dims[d] - Math.max(...cs.filter((c) => c !== w).map((c) => c.dims[d])) })).filter((x) => x.lead >= 1).sort((a, b) => b.lead - a.lead).slice(0, 2);
  for (const x of leads) reasons.push(t('bt.why.dim', { dim: t('dim.' + x.d).toLowerCase(), a: w.dims[x.d], b: w.dims[x.d] - x.lead }));
  if (w.high < Math.min(...cs.filter((c) => c !== w).map((c) => c.high))) reasons.push(t('bt.why.risks', { a: w.high, b: Math.min(...cs.filter((c) => c !== w).map((c) => c.high)) }));
  return { winner: w, reasons, tie: w.avg === r.avg };
}

async function battleView() {
  shell(loading(), 'dash');
  const { ideas } = await api('GET', '/ideas');
  const analysed = ideas.filter((i) => i.latest);
  const head = pageHead({ crumbs: [[t('nav.dashboard'), '#/'], [t('bt.eyebrow')]], eyebrow: t('bt.eyebrow'), title: t('bt.title'), sub: t('bt.subtitle') });
  if (analysed.length < 2) {
    shell(h('div', { class: 'stack' }, head, h('div', { class: 'card empty' }, h('h2', null, t('bt.needTwo')), h('p', { class: 'muted' }, t('bt.needTwoText', { n: analysed.length })),
      h('a', { class: 'btn primary', href: '#/ideas/new' }, icon('plus'), t('nav.newIdea')))), 'battle');
    return;
  }
  // colour follows the idea: each picked idea keeps its slot until it is removed
  const slots = [analysed[0]?.id ?? null, analysed[1]?.id ?? null, analysed[2]?.id ?? null];
  const results = new Map();
  const picker = h('div', { class: 'bt-picker', role: 'group', 'aria-label': t('bt.pick') });
  const body = h('div', { class: 'stack' });
  const err = h('div');

  const draw = async () => {
    const chosen = slots.map((id, k) => (id ? { k, idea: analysed.find((i) => i.id === id) } : null)).filter(Boolean);
    picker.replaceChildren(h('span', { class: 'r-label' }, t('bt.pick')), ...analysed.map((i) => {
      const k = slots.indexOf(i.id);
      const on = k >= 0;
      return h('button', { type: 'button', class: 'chip bt-chip' + (on ? ' on s' + (k + 1) : ''), 'aria-pressed': on ? 'true' : 'false',
        disabled: !on && chosen.length >= 3 ? true : null,
        onclick: () => {
          if (on) { if (chosen.length <= 2) return; slots[k] = null; } else { const free = slots.indexOf(null); if (free < 0) return; slots[free] = i.id; }
          void draw();
        } }, on ? h('span', { class: 'bt-letter s' + (k + 1) }, LETTERS[k]) : null, i.title);
    }));
    try {
      await Promise.all(chosen.map(async (c) => { if (!results.has(c.idea.latest.analysisId)) results.set(c.idea.latest.analysisId, (await api('GET', '/analyses/' + c.idea.latest.analysisId)).analysis); }));
    } catch (ex) { err.replaceChildren(alertBox('error', errText(ex))); return; }
    const cs = chosen.map(({ k, idea }) => {
      const a = results.get(idea.latest.analysisId);
      const r = a.result;
      return { k, idea, a, r, letter: LETTERS[k], dims: Object.fromEntries(r.scores.map((x) => [x.dimension, x.score])), avg: idea.latest.average,
        high: r.risks.filter((x) => x.level === 'high').length, sample: a.provider === 'mock' };
    });
    const { winner, reasons, tie } = battleWinner(cs);
    body.replaceChildren(
      cs.some((c) => c.sample) ? alertBox('warn', t('bt.sample')) : null,
      h('div', { class: 'bt-contenders c' + cs.length }, cs.map((c) => h('a', { class: 'bt-contender s' + (c.k + 1) + (c === winner && !tie ? ' win' : ''), href: '#/analyses/' + c.a.id },
        c === winner && !tie ? h('span', { class: 'bt-crown' }, t('bt.first')) : null,
        h('span', { class: 'bt-letter big s' + (c.k + 1) }, c.letter),
        h('strong', { class: 'bt-name' }, c.idea.title),
        h('span', { class: 'badge ' + GRADE_KIND[c.r.assessment.grade] }, t('grade.' + c.r.assessment.grade)),
        h('span', { class: 'bt-avg' }, h('strong', { class: 'num' }, c.avg.toFixed(1)), h('small', null, t('dash.avgOf')))))),
      h('div', { class: 'card bt-verdict' },
        secHead(tie ? 'scale' : 'trophy', tie ? t('bt.tieTitle') : t('bt.winTitle', { letter: winner.letter, title: winner.idea.title }), null, tie ? 'slate' : 'amber'),
        reasons.length ? h('ul', { class: 'bt-reasons' }, reasons.map((x) => h('li', null, x))) : null,
        h('p', { class: 'muted' }, t('bt.caveat'))),
      h('section', { class: 'card' }, secHead('chart-column', t('bt.scoresTitle'), t('bt.scoresSub'), 'indigo'), dotStrip(cs), scoreTable(cs)),
      h('section', { class: 'card' }, secHead('shield-alert', t('bt.risksTitle'), null, 'rose'),
        h('div', { class: 'bt-cols c' + cs.length }, cs.map((c) => h('div', { class: 'bt-col' },
          h('h3', null, h('span', { class: 'bt-letter s' + (c.k + 1) }, c.letter), ' ', c.idea.title),
          [...c.r.risks].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.level) - ['high', 'medium', 'low'].indexOf(b.level)).slice(0, 3).map((x) =>
            h('div', { class: 'risk-card lvl-' + x.level }, h('div', { class: 'row between' }, h('strong', null, t('risk.cat.' + x.category)), h('span', { class: 'badge ' + (x.level === 'high' ? 'bad' : x.level === 'medium' ? 'warn' : 'ok') }, t('risk.level.' + x.level))), h('p', null, x.description))),
          h('p', { class: 'muted bt-tests' }, c.idea.checksTotal ? t('dash.validation', { done: c.idea.checksDone, total: c.idea.checksTotal }) : t('dash.tile.testsNone')))))),
    );
  };

  shell(h('div', { class: 'stack' }, head, picker, err, body), 'battle');
  await draw();
}

/** One row per dimension; each idea is a lettered dot on a 1-10 track. Hover or focus a dot for its value. */
function dotStrip(cs) {
  const tip = h('div', { class: 'chart-tip', role: 'tooltip', hidden: true });
  const legend = h('ul', { class: 'bt-legend' }, cs.map((c) => h('li', null, h('span', { class: 'bt-letter s' + (c.k + 1) }, c.letter), c.idea.title)));
  const rows = DEMO_DIMS.map((d) => {
    const track = h('div', { class: 'ds-track' }, Array.from({ length: 10 }, (_, i) => h('span', { class: 'ds-tick' + (i === 4 ? ' mid' : '') })));
    const groups = {};
    cs.forEach((c) => { (groups[c.dims[d]] ||= []).push(c); });
    for (const [score, list] of Object.entries(groups)) list.forEach((c, j) => {
      const dot = h('span', { class: 'ds-dot s' + (c.k + 1), tabindex: '0', 'aria-label': `${c.letter} · ${c.idea.title} · ${t('dim.' + d)}: ${score}/10` }, c.letter);
      // equal scores sit side by side around the value, so every dot can be seen and hovered
      dot.style.left = `calc(${((Number(score) - 1) / 9) * 100}% - 11px + ${(j - (list.length - 1) / 2) * 24}px)`;
      const show = () => { tip.hidden = false; tip.replaceChildren(h('strong', null, `${c.letter} · ${c.idea.title}`), h('span', null, `${t('dim.' + d)}: ${score}/10`)); const r = dot.getBoundingClientRect(); const p = tip.parentElement.getBoundingClientRect(); tip.style.left = `${r.left - p.left + r.width / 2}px`; tip.style.top = `${r.top - p.top - 8}px`; };
      dot.addEventListener('mouseenter', show); dot.addEventListener('focus', show);
      dot.addEventListener('mouseleave', () => { tip.hidden = true; }); dot.addEventListener('blur', () => { tip.hidden = true; });
      track.append(dot);
    });
    return h('div', { class: 'ds-row' }, h('span', { class: 'ds-name' }, t('dim.' + d)), track);
  });
  return h('div', { class: 'dot-strip' }, legend, h('div', { class: 'ds-plot' }, rows, h('div', { class: 'ds-axis', 'aria-hidden': 'true' }, h('span'), h('div', null, h('span', null, '1'), h('span', null, '5'), h('span', null, '10')))), tip);
}

function scoreTable(cs) {
  const best = (d) => Math.max(...cs.map((c) => c.dims[d]));
  return h('details', { class: 'bt-table' }, h('summary', null, t('bt.table')),
    h('div', { class: 'table-wrap' }, h('table', { class: 'history' },
      h('thead', null, h('tr', null, h('th', null, ''), cs.map((c) => h('th', null, `${c.letter} · ${c.idea.title}`)))),
      h('tbody', null, DEMO_DIMS.map((d) => h('tr', null, h('th', { scope: 'row' }, t('dim.' + d)), cs.map((c) => h('td', { class: c.dims[d] === best(d) ? 'best num' : 'num' }, String(c.dims[d]))))),
        h('tr', { class: 'avg-row' }, h('th', { scope: 'row' }, t('bt.average')), cs.map((c) => h('td', { class: 'num' }, c.avg.toFixed(1))))))));
}

// ---------- pricing (no payments yet: "Get Pro" joins a waiting list) ----------
/** Planned Pro price shown on the pricing page. Change it here once the AI cost per user is measured. */
const PRO_PRICE = { en: '$6', tr: '₺199' };
async function pricingView() {
  let status = null;
  if (state.user) { try { status = await api('GET', '/pro-interest'); } catch { status = null; } }
  const limit = state.usage?.creditsLimit ?? 3;
  const feat = (k, params) => h('li', null, h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'), t(k, params));
  const proAction = h('div', { class: 'pr-action' });
  const drawAction = () => {
    const err = h('div');
    if (!state.user) { proAction.replaceChildren(h('a', { class: 'btn primary block', href: '#/register' }, t('pro.joinSignup')), h('p', { class: 'pr-small' }, t('pro.noCharge'))); return; }
    if (status?.interested) {
      proAction.replaceChildren(h('div', { class: 'pr-done', role: 'status' }, h('strong', null, '✓ ' + t('pro.onList')), h('p', null, t('pro.onListText'))),
        h('button', { class: 'ghost', onclick: async () => { try { status = await api('DELETE', '/pro-interest'); drawAction(); } catch (ex) { err.replaceChildren(alertBox('error', errText(ex))); } } }, t('pro.leave')), err);
      return;
    }
    const b = h('button', { class: 'primary block', onclick: async () => { b.disabled = true; try { status = await api('POST', '/pro-interest', { source: 'pricing' }); drawAction(); } catch (ex) { err.replaceChildren(alertBox('error', errText(ex))); b.disabled = false; } } }, t('pro.join'));
    proAction.replaceChildren(b, h('p', { class: 'pr-small' }, t('pro.noCharge')), err);
  };
  drawAction();
  const page = h('div', { class: 'pricing' + (state.user ? '' : ' wrap pr-public') },
    h('div', { class: 'pr-head' }, h('span', { class: 'eyebrow' }, t('pro.eyebrow')), h('h1', null, t('pro.title')), h('p', { class: 'muted' }, t('pro.subtitle'))),
    h('div', { class: 'pr-cards' },
      h('div', { class: 'pr-card' },
        h('h2', null, t('pro.free')), h('div', { class: 'pr-price' }, h('strong', null, t('pro.freePrice')), h('span', null, t('pro.forever'))),
        h('p', { class: 'muted' }, t('pro.freeText')),
        h('ul', { class: 'pr-feats' }, feat('pro.f.credits', { n: limit }), feat('pro.f.report'), feat('pro.f.testing'), feat('pro.f.next'), SHOW_EXTRAS ? [feat('pro.f.battle'), feat('pro.f.watch1')] : null),
        state.user ? h('a', { class: 'btn block', href: '#/' }, t('pro.current')) : h('a', { class: 'btn block', href: '#/register' }, t('home.cta.start'))),
      h('div', { class: 'pr-card pro' },
        h('div', { class: 'row between' }, h('h2', null, t('pro.pro')), h('span', { class: 'badge soon' }, t('pro.soon'))),
        h('div', { class: 'pr-price' }, h('strong', null, PRO_PRICE[state.locale] || PRO_PRICE.en), h('span', null, t('pro.perMonth'))),
        h('p', { class: 'muted' }, t('pro.proText')),
        h('ul', { class: 'pr-feats' }, feat('pro.f.everything'), feat('pro.f.moreCredits', { n: 30 }), SHOW_EXTRAS ? [feat('pro.f.grills'), feat('pro.f.watch5')] : null, feat('pro.f.pdf')),
        proAction)),
    h('div', { class: 'pr-faq faq-list' },
      [1, 2, 3].map((n) => h('details', null, h('summary', null, t(`pro.q${n}`)), h('p', null, t(`pro.a${n}`))))));
  shell(page, state.user ? 'pricing' : 'pricing');
}

// ---------- how Nexora works: the whole product in three steps, for someone who has never seen it ----------
function howView() {
  const step = (n, ic, k, picture) => h('div', { class: 'hw-step' },
    h('div', { class: 'hw-num' }, n),
    h('div', { class: 'hw-body' }, h('h2', null, icon(ic), t(`how.${k}.title`)), h('p', { class: 'hw-lead' }, t(`how.${k}.text`)),
      h('ul', { class: 'hw-list' }, [1, 2, 3].map((i) => h('li', null, h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'), t(`how.${k}.p${i}`))))),
    h('div', { class: 'hw-pic', 'aria-hidden': 'true' }, picture));
  const cta = state.user ? h('a', { class: 'btn primary large', href: '#/ideas/new' }, t('nav.newIdea')) : h('a', { class: 'btn primary large', href: '#/register' }, t('home.cta.start'));
  const page = h('div', { class: 'how-page' + (state.user ? '' : ' wrap hw-public') },
    h('header', { class: 'hw-head' }, h('span', { class: 'eyebrow' }, t('how.eyebrow')), h('h1', null, t('how.title')), h('p', { class: 'hw-one' }, t('how.oneLine'))),
    step('1', 'lightbulb', 'describe', h('div', { class: 'mini-input' }, t('home.demo.3.idea'), h('span', { class: 'dm-caret' }))),
    step('2', 'gauge', 'verdict', h('div', { class: 'hw-verdict' }, h('span', { class: 'badge big warn' }, t('bp.verdict.go_if')),
      h('div', { class: 'mini-scores' }, [['customer_demand', 7], ['competition', 4], ['feasibility', 8]].map(([d, v]) => h('div', { class: 'dm-row' }, h('span', { class: 'dm-name' }, t('dim.' + d)), bar(v * 10), h('b', { class: 'num' }, String(v))))))),
    step('3', 'list-checks', 'test', h('div', { class: 'hw-checks' }, ['how.test.c1', 'how.test.c2', 'how.test.c3'].map((k, i) => h('div', { class: 'hw-check' + (i < 2 ? ' done' : '') }, h('span', null, i < 2 ? '✓' : ''), t(k))))),
    h('section', { class: 'card hw-not' }, h('h2', null, t('how.not.title')), h('ul', null, [1, 2, 3].map((i) => h('li', null, t(`how.not.${i}`))))),
    h('div', { class: 'hw-cta' }, h('p', null, t('how.cta')), cta));
  shell(page, 'how');
  window.scrollTo(0, 0);
}

// ---------- privacy notice ----------
/** Who runs Nexora and how to reach them. Fill these in before launch; until then the page shows a visible placeholder. */
const PRIVACY_OWNER = { name: '', email: '' };
/** Date of the last change to the privacy text (YYYY-MM-DD). Update it whenever the text in the locale files changes. */
const PRIVACY_UPDATED = '2026-12-05';
const PRIVACY_SECTIONS = [
  ['who', 'user', 'indigo'], ['what', 'layers', 'sky'], ['not', 'shield-alert', 'green'], ['why', 'target', 'indigo'],
  ['others', 'globe', 'amber'], ['storage', 'settings', 'sky'], ['keep', 'clock', 'indigo'], ['rights', 'scale', 'green'],
  ['security', 'check', 'sky'], ['children', 'users', 'amber'], ['changes', 'refresh-cw', 'indigo'],
];
/** Turns locale text into paragraphs and bullet lists: one paragraph per line, lines starting with "- " become list items. */
function richText(text) {
  const out = [];
  let list = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) { if (!list) out.push(list = h('ul', null)); list.append(h('li', null, line.slice(2))); }
    else if (line.trim()) { list = null; out.push(h('p', null, line)); }
  }
  return out;
}
function privacyView() {
  const placeholder = t('privacy.placeholder');
  const vars = { name: PRIVACY_OWNER.name || placeholder, email: PRIVACY_OWNER.email || placeholder };
  const page = h('div', { class: 'stack narrow privacy' + (state.user ? '' : ' wrap pv-public') },
    pageHead({ eyebrow: t('privacy.eyebrow'), title: t('privacy.title'), sub: t('privacy.updated', { date: fmtDay(PRIVACY_UPDATED + 'T12:00:00Z') }) }),
    h('section', { class: 'card pv-summary' }, richText(t('privacy.summary'))),
    PRIVACY_SECTIONS.map(([key, ic, tone]) => h('section', { class: 'card pv-sec', id: 'pv-' + key },
      secHead(ic, t(`privacy.${key}.title`), null, tone), h('div', { class: 'pv-body' }, richText(t(`privacy.${key}.text`, vars))))));
  shell(page, 'privacy');
  window.scrollTo(0, 0);
}

// ---------- router ----------
async function render() {
  clearTimeout(state.pollTimer);
  state.epoch = (state.epoch || 0) + 1;
  const hash = location.hash || '#/';
  if (!/^#\/ideas\/[\w-]+(\/[a-z]+)?$/.test(hash)) state.wsId = null;
  try {
    const report = /^#\/r\/([\w-]+)$/.exec(hash);
    if (report) return await sharedReportView(report[1]);
    const survey = /^#\/s\/([\w-]+)$/.exec(hash);
    if (survey) return await publicSurveyView(survey[1]);
    const landing = /^#\/l\/([\w-]+)$/.exec(hash);
    if (landing) return await publicLandingView(landing[1]);
    if (hash === '#/pricing') return await pricingView();
    if (hash === '#/privacy') return privacyView();
    if (hash === '#/how') return howView();
    const reset = /^#\/reset\?token=([^&]+)$/.exec(hash);
    if (reset) return resetView(decodeURIComponent(reset[1]));
    if (!state.user) {
      if (hash === '#/' || hash === '#' || hash === '#/home') return homeView();
      if (hash === '#/forgot') return forgotView();
      authView(hash === '#/register' ? 'register' : 'login');
      if (hash !== '#/register' && hash !== '#/login') location.hash = '#/login';
      return;
    }
    let m;
    if (hash === '#/login' || hash === '#/register' || hash === '#/forgot') { location.hash = '#/'; return; }
    if (hash === '#/home') return homeView();
    if (hash === '#/account') return accountView();
    if (hash === '#/' || hash === '') return await dashboardView();
    if (hash === '#/ideas/new') return await newIdeaView();
    if ((m = /^#\/ideas\/([\w-]+)\/edit$/.exec(hash))) return await ideaFormView(m[1]);
    if ((m = /^#\/ideas\/([\w-]+)(?:\/(verdict|analysis|plan|test|numbers|watch))?$/.exec(hash))) return await workspaceView(m[1], m[2] || null);
    if ((m = /^#\/analyses\/([\w-]+)$/.exec(hash))) return await analysisView(m[1]);
    if ((m = /^#\/grill\/([\w-]+)$/.exec(hash))) return await grillView(m[1]);
    if (hash === '#/battle') return await battleView();
    location.hash = '#/';
  } catch (e) {
    if (e.stale) return; // the user already moved to another page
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
