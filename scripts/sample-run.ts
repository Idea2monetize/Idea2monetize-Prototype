// Phase 1b: run sample ideas through the full pipeline (research + analysis) and measure cost, speed and output.
// Usage: npm run sample-run [-- --yes] [-- --limit=N]
// With a real provider this sends nothing until you add --yes. Results are saved under data/samples/<time>/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { createProvider } from '../src/app.ts';
import { openDb } from '../src/db/index.ts';
import { IdentityService } from '../src/modules/identity/service.ts';
import { IdeasService } from '../src/modules/ideas/service.ts';
import { UsageService } from '../src/modules/usage/service.ts';
import { AiGateway } from '../src/modules/ai/gateway.ts';
import { AnalysisService } from '../src/modules/analysis/service.ts';

const IDEAS: { lang: 'en' | 'tr'; title: string; description: string; targetMarket: string; revenueModel: string }[] = [
  { lang: 'en', title: 'Neighbourhood tool sharing', description: 'A mobile app where neighbours lend each other rarely used tools such as drills and ladders, with deposits and ratings.', targetMarket: 'United Kingdom', revenueModel: 'Small fee per rental' },
  { lang: 'en', title: 'AI meal planner for diabetics', description: 'An app that plans weekly meals for people with type 2 diabetes from what is in their fridge and their glucose readings.', targetMarket: 'United States', revenueModel: 'Monthly subscription' },
  { lang: 'en', title: 'Freelancer invoice chaser', description: 'A service that automatically follows up unpaid invoices for freelancers with polite reminders and late-fee calculation.', targetMarket: 'Germany', revenueModel: 'Subscription per user' },
  { lang: 'en', title: 'Second-hand school uniforms', description: 'A marketplace where parents sell and buy used school uniforms for specific schools, with local pickup.', targetMarket: 'Australia', revenueModel: 'Commission on each sale' },
  { lang: 'en', title: 'Coding bootcamp for kids', description: 'Weekend online coding classes for 10 to 14 year olds that build small games, taught in small groups.', targetMarket: 'Global, online', revenueModel: 'Course fee' },
  { lang: 'tr', title: 'Mahalle esnafı için online sipariş', description: 'Mahalledeki bakkal, kasap ve fırınların kendi müşterilerinden WhatsApp yerine basit bir uygulamayla sipariş almasını sağlayan bir platform.', targetMarket: 'Türkiye', revenueModel: 'Esnaftan aylık abonelik' },
  { lang: 'tr', title: 'Üniversite öğrencileri için ev arkadaşı eşleştirme', description: 'Üniversite öğrencilerini alışkanlıklarına ve bütçelerine göre ev arkadaşı olarak eşleştiren bir mobil uygulama.', targetMarket: 'Türkiye, büyük şehirler', revenueModel: 'Premium üyelik' },
  { lang: 'tr', title: 'Yerel üreticiden kooperatif kutusu', description: 'Ege bölgesindeki küçük zeytinyağı ve peynir üreticilerinin ürünlerini aylık kutu olarak büyük şehirlerdeki tüketicilere gönderen bir hizmet.', targetMarket: 'Türkiye', revenueModel: 'Aylık kutu aboneliği' },
];

const argv = process.argv.slice(2);
const yes = argv.includes('--yes');
const limitArg = argv.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Math.max(1, Number(limitArg.slice(8)) || 1) : IDEAS.length;
for (const a of argv) if (a !== '--yes' && !a.startsWith('--limit=')) { console.error(`Unknown option "${a}". Options: --yes, --limit=N`); process.exit(1); }

let cfg, provider;
try {
  // generous credits for this run only; every other limit stays as configured
  cfg = loadConfig({ FREE_ANALYSES_PER_MONTH: '1000', DB_PATH: ':memory:' });
  provider = createProvider(cfg);
} catch (e) {
  console.error('Configuration problem: ' + (e instanceof Error ? e.message : 'unknown'));
  process.exit(1);
}
const ideas = IDEAS.slice(0, limit);
const research = cfg.research.enabled && provider.supportsWebSearch;
console.log(`AI provider: ${provider.name} / model: ${cfg.ai.models.standard || provider.model} / effort: ${cfg.ai.effort || 'default'}`);
console.log(`Plan: ${ideas.length} analyses (${ideas.filter((i) => i.lang === 'en').length} English, ${ideas.filter((i) => i.lang === 'tr').length} Turkish). Each = ${research ? `1 research request (up to ${cfg.research.maxSearches} web searches, ${cfg.research.maxOutputTokens} output tokens) + ` : ''}1 analysis request (up to ${cfg.limits.maxOutputTokensPerAnalysis} output tokens, 1 retry if invalid).`);
if (provider.name !== 'mock' && !yes) {
  console.log('No request was made. Re-run with --yes to send them. This uses your API key and costs money (see the plan above).');
  process.exit(2);
}

const db = openDb(':memory:');
const usage = new UsageService(db, cfg);
const ideasSvc = new IdeasService(db);
const analysis = new AnalysisService(db, cfg, ideasSvc, usage, new AiGateway(provider, usage, cfg.ai.timeoutMs, cfg.ai.models));
const { user } = await new IdentityService(db).register('sample-run@example.invalid', 'sample-run-password', 'en');
const outDir = join('data', 'samples', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(outDir, { recursive: true });

const rows: string[][] = [];
let totalCost = 0, costKnown = true;
for (const [i, idea] of ideas.entries()) {
  const created = ideasSvc.create(user.id, { title: idea.title, description: idea.description, problem: '', targetCustomer: '', revenueModel: idea.revenueModel, targetMarket: idea.targetMarket });
  const started = Date.now();
  const { id } = analysis.start(user.id, created.id, idea.lang);
  await analysis.idle();
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  const a = analysis.get(user.id, id);
  const r = a.result;
  const ev = db.prepare('SELECT task, outcome, input_tokens, output_tokens FROM usage_events WHERE analysis_id = ? ORDER BY created_at').all(id);
  writeFileSync(join(outDir, `${i + 1}-${idea.lang}.json`), JSON.stringify({ idea, analysis: a, usageEvents: ev }, null, 2));
  if (a.costEstimate === null) costKnown = false; else totalCost += a.costEstimate;
  const claims = r ? r.evidence.sourced + r.evidence.assumed : 0;
  rows.push([
    String(i + 1), idea.lang, idea.title.slice(0, 28), a.status + (a.errorCode ? `:${a.errorCode}` : ''), `${secs}s`,
    `${a.inputTokens}/${a.outputTokens}`, a.costEstimate === null ? '?' : `$${a.costEstimate.toFixed(3)}`,
    r ? `${r.research.status}:${r.research.searches}` : '-', r ? String(r.sources.length) : '-',
    r ? `${r.evidence.sourced}/${claims}` : '-', r ? r.assessment.grade : '-',
  ]);
  console.log(`  ${i + 1}/${ideas.length} ${a.status} ${a.errorCode ?? ''} (${secs}s)`);
}

const head = ['#', 'lang', 'idea', 'status', 'time', 'tokens in/out', 'cost', 'research:searches', 'sources', 'sourced claims', 'grade'];
const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
const line = (r: string[]) => r.map((x, c) => x.padEnd(widths[c])).join('  ');
console.log('\n' + line(head) + '\n' + widths.map((w) => '-'.repeat(w)).join('  ') + '\n' + rows.map(line).join('\n'));
console.log(`\nTotal estimated cost: ${costKnown ? `$${totalCost.toFixed(3)}` : 'unknown (set AI_PRICE_INPUT_PER_MTOK and AI_PRICE_OUTPUT_PER_MTOK in .env)'}`);
console.log(`Full results (read them!): ${outDir}/`);
process.exit(rows.every((r) => r[3] === 'completed') ? 0 : 1);
