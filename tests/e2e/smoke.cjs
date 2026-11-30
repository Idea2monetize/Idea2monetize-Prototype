// Browser smoke test of the full flow. Needs Playwright (not a project dependency):
//   npm i -D playwright && npx playwright install chromium
//   node tests/e2e/smoke.cjs      (starts its own server with the mock AI provider)
const { spawn } = require('node:child_process');
const path = require('node:path');
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || '/home/claude/.npm-global/lib/node_modules/playwright')); }

const PORT = 3911;
const ROOT = path.join(__dirname, '..', '..');
const shots = (n) => path.join(ROOT, 'shots', n + '.png');
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('  ok -', m); };

(async () => {
  const server = spawn('node', ['--no-warnings', 'src/server.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: ':memory:', AI_PROVIDER: 'mock', MOCK_DELAY_MS: '1200' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('running at') && r()));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const problems = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.type() + ': ' + m.text()); });
  const base = `http://localhost:${PORT}`;
  try {
    await page.goto(base + '/');
    await page.waitForSelector('text=Sign in');
    ok(await page.locator('html').getAttribute('lang') === 'en', 'English is the default language');
    await page.screenshot({ path: shots('1-login') });

    // register
    await page.click('text=No account yet? Create one');
    await page.fill('#email', 'founder@example.com');
    await page.fill('#pw', 'a-long-test-password');
    await page.click('button[type=submit]');
    await page.waitForSelector('text=No ideas yet');
    ok(true, 'registered and landed on an empty dashboard');
    ok((await page.textContent('body')).includes('0 of 3 used'), 'usage meter shows 0 of 3');
    await page.screenshot({ path: shots('2-dashboard-empty') });

    // create idea
    await page.click('main >> text=New idea');
    await page.fill('#title', 'Neighbourhood tool sharing');
    await page.fill('#description', 'A mobile marketplace where neighbours lend each other rarely used tools such as drills and ladders.');
    await page.fill('#targetMarket', 'Turkey');
    await page.screenshot({ path: shots('3-new-idea') });
    await page.click('button[type=submit]');
    await page.waitForSelector('h1:has-text("Neighbourhood tool sharing")');
    ok(true, 'idea saved and workspace opened');
    ok((await page.textContent('body')).includes('Private: only you can see this idea.'), 'privacy notice shown');

    // run analysis in English
    await page.click('button.primary:has-text("Run AI analysis")');
    await page.waitForSelector('.spinner');
    await page.screenshot({ path: shots('4-running') });
    await page.waitForSelector('text=Overall assessment', { timeout: 15000 });
    const body = await page.textContent('body');
    ok(body.includes('NOT an analysis of your idea'), 'mock output is clearly labelled');
    ok(body.includes('No external sources were consulted'), 'unverified-evidence banner shown');
    ok((await page.locator('.score').count()) === 6, 'six scorecard dimensions rendered');
    ok((await page.locator('.badge:text-is("Assumed")').count()) > 0 && (await page.locator('.badge:text-is("Verified")').count()) === 0, 'claims are labelled Assumed, none Verified');
    await page.screenshot({ path: shots('5-results-en'), fullPage: true });

    // back to workspace: history has the run; credits decreased
    await page.click('text=Back to workspace');
    await page.waitForSelector('text=Analysis history');
    ok((await page.locator('table.history tr').count()) === 1, 'history lists 1 analysis');
    ok((await page.textContent('body')).includes('2 remaining'), 'credits: 2 remaining');

    // switch UI to Turkish, run a Turkish analysis
    await page.selectOption('.topbar select', 'tr');
    await page.waitForSelector('text=Fikir ayrıntıları');
    ok(await page.locator('html').getAttribute('lang') === 'tr', 'UI switched to Turkish');
    await page.selectOption('#outlang', 'tr');
    await page.click('button.primary:has-text("Yapay zekâ analizi başlat")');
    await page.waitForSelector('text=Genel değerlendirme', { timeout: 15000 });
    ok((await page.textContent('body')).includes('örnek çıktı'), 'analysis text is in Turkish');
    await page.screenshot({ path: shots('6-results-tr'), fullPage: true });

    // dashboard shows idea with 2 analyses; Turkish persisted after reload
    await page.goto(base + '/#/');
    await page.waitForSelector('text=Fikirleriniz');
    ok((await page.textContent('body')).includes('Analizler: 2'), 'dashboard shows 2 analyses (Turkish)');
    await page.screenshot({ path: shots('7-dashboard-tr') });
    await page.reload();
    await page.waitForSelector('text=Fikirleriniz');
    ok(true, 'Turkish preference persisted after reload');

    // logout, private again
    await page.click('text=Çıkış yap');
    await page.waitForSelector('text=Giriş yap');
    ok(true, 'signed out');
    ok(problems.length === 0, 'no console errors or CSP violations' + (problems.length ? ': ' + problems.join(' | ') : ''));
    console.log('\nE2E SMOKE TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: shots('failure') }).catch(() => {});
    console.error(String(e)); if (problems.length) console.error(problems.join('\n'));
    process.exitCode = 1;
  } finally { await browser.close(); server.kill(); }
})();
