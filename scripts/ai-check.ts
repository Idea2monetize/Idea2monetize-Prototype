// Usage: npm run ai:check [-- --yes] [-- --tier=light|standard|strong|all] [-- --test-truncation] [-- --test-search]
// With a real provider this sends nothing until you add --yes. See docs/STATUS.md.
import { loadConfig } from '../src/config.ts';
import { createProvider } from '../src/app.ts';
import { parseArgs, runAiCheck } from '../src/tools/aiCheck.ts';

const parsed = parseArgs(process.argv.slice(2));
if ('error' in parsed) {
  console.error(parsed.error);
  process.exit(1);
}
let cfg;
let provider;
try {
  cfg = loadConfig();
  provider = createProvider(cfg);
} catch (e) {
  console.error('Configuration problem: ' + (e instanceof Error ? e.message : 'unknown'));
  process.exit(1);
}
const code = await runAiCheck({ provider, models: cfg.ai.models, prices: cfg.ai.prices, out: (l) => console.log(l) }, parsed);
process.exit(code);
