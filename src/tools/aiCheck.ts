import type { AiProvider, AiRequest } from '../modules/ai/types.ts';
import { ProviderError } from '../modules/ai/types.ts';
import { parseJson } from '../modules/ai/gateway.ts';
import { TIERS, type Tier, type Price } from '../config.ts';

/**
 * Connectivity and behaviour check for a real AI provider: a handful of tiny requests (<= 1024 output tokens each;
 * the model's thinking counts toward that limit, so it is not set lower).
 * SAFETY: with a real provider nothing is sent unless --yes is passed. The API key is never given to this module, so it cannot print it.
 */
export interface CheckArgs { yes: boolean; tiers: Tier[]; testTruncation: boolean; testSearch?: boolean }
export interface CheckDeps {
  provider: AiProvider;
  models: Record<Tier, string>;
  prices: Record<Tier, Price | null>;
  out: (line: string) => void;
  timeoutMs?: number;
}

export const CHECK_MAX_TOKENS = 1024;
export const SEARCH_MAX_TOKENS = 2048;
const OK_SCHEMA = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } };
export const TRUNCATION_MAX_TOKENS = 8;

export function parseArgs(argv: string[]): CheckArgs | { error: string } {
  const args: CheckArgs = { yes: false, tiers: ['standard'], testTruncation: false, testSearch: false };
  for (const a of argv) {
    if (a === '--yes') args.yes = true;
    else if (a === '--test-truncation') args.testTruncation = true;
    else if (a === '--test-search') args.testSearch = true;
    else if (a.startsWith('--tier=')) {
      const v = a.slice(7);
      if (v === 'all') args.tiers = [...TIERS];
      else if ((TIERS as readonly string[]).includes(v)) args.tiers = [v as Tier];
      else return { error: `Unknown tier "${v}". Use light, standard, strong or all.` };
    } else return { error: `Unknown option "${a}". Options: --yes, --tier=light|standard|strong|all, --test-truncation, --test-search` };
  }
  return args;
}

function hint(e: unknown): string {
  if (!(e instanceof ProviderError)) return 'unexpected error';
  switch (e.status) {
    case 401: case 403: return 'the key was rejected: check ANTHROPIC_API_KEY and that it has access';
    case 404: return 'model not found: check the model name in AI_MODEL / AI_MODEL_<TIER>';
    case 400: return 'the request was rejected: check the model name and limits';
    case 429: return 'rate limited or out of quota: check your provider account';
    default: return e.message === 'timeout' ? 'no answer in time: try again' : e.message === 'network_error' ? 'could not reach the provider: check your connection' : 'provider error';
  }
}

async function call(deps: CheckDeps, req: Omit<AiRequest, 'language'>) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 30_000);
  const started = Date.now();
  try {
    const r = await deps.provider.complete({ ...req, language: 'en' }, ctl.signal);
    return { r, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** Returns a process exit code: 0 = all checks passed, 1 = a check failed, 2 = nothing was sent (confirmation needed). */
export async function runAiCheck(deps: CheckDeps, args: CheckArgs): Promise<number> {
  const { out, provider } = deps;
  const real = provider.name !== 'mock';
  out(`AI provider: ${provider.name}${real ? '' : ' (offline mock: no cost, no network)'}`);
  for (const t of args.tiers) out(`  ${t.padEnd(8)} model: ${deps.models[t] || provider.model || '(not set)'}`);
  const requests = args.tiers.length + (args.testTruncation ? 1 : 0) + (args.testSearch ? 1 : 0);
  out(`Plan: ${requests} request(s), each limited to ${CHECK_MAX_TOKENS} output tokens${args.testTruncation ? ` (the truncation test is limited to ${TRUNCATION_MAX_TOKENS})` : ''}${args.testSearch ? `; the web search test makes 1 search (about $0.01) with up to ${SEARCH_MAX_TOKENS} output tokens` : ''}. Nothing is stored.`);

  if (real) {
    const missing = args.tiers.filter((t) => !(deps.models[t] || provider.model));
    if (missing.length) {
      out(`FAIL: no model name configured for: ${missing.join(', ')}. Set AI_MODEL (or AI_MODEL_<TIER>) in .env.`);
      return 1;
    }
    if (!args.yes) {
      out('No request was made. Re-run with --yes to send the request(s) above. This uses your API key and may incur a small cost.');
      return 2;
    }
  }

  let failed = false;
  for (const tier of args.tiers) {
    const model = deps.models[tier] || provider.model;
    try {
      const { r, ms } = await call(deps, { task: 'ai-check', model, system: 'You are a connectivity check. Reply with only a JSON object.', user: 'Return exactly {"ok":true} and nothing else.', maxOutputTokens: CHECK_MAX_TOKENS, jsonSchema: OK_SCHEMA });
      const problems: string[] = [];
      try { if ((parseJson(r.text) as { ok?: unknown }).ok !== true) problems.push('the reply did not match the JSON schema'); } catch { problems.push('the reply was not valid JSON'); }
      if (r.stopReason !== 'complete') problems.push(`stop reason was "${r.stopReason}", expected "complete"`);
      if (!(r.inputTokens > 0 && r.outputTokens > 0)) problems.push('token usage was not reported');
      const price = deps.prices[tier];
      const cost = price ? ((r.inputTokens * price.inputPerMTok + r.outputTokens * price.outputPerMTok) / 1e6).toFixed(6) : null;
      out(`${problems.length ? 'FAIL' : 'PASS'} ${tier}: ${ms} ms, ${r.inputTokens} in / ${r.outputTokens} out tokens, ${cost !== null ? `estimated cost ${cost}` : 'cost unknown (prices not configured)'}${problems.length ? ' - ' + problems.join('; ') : ''}`);
      if (problems.length) failed = true;
    } catch (e) {
      out(`FAIL ${tier}: ${e instanceof ProviderError ? e.message : 'error'} - ${hint(e)}`);
      failed = true;
    }
  }

  if (args.testTruncation) {
    const model = deps.models[args.tiers[0]] || provider.model;
    try {
      const { r } = await call(deps, { task: 'ai-check', model, system: 'You are a test.', user: 'Write the numbers from 1 to 200, one per line, with no other text.', maxOutputTokens: TRUNCATION_MAX_TOKENS });
      if (r.stopReason === 'truncated') out(`PASS truncation: the provider reported the cut-off and it was recognised (${r.outputTokens} output tokens).`);
      else { out(`FAIL truncation: NOT CONFIRMED. The reply ended with stop reason "${r.stopReason}". Run again; if it persists, the stop-reason mapping needs attention.`); failed = true; }
    } catch (e) {
      out(`FAIL truncation: ${e instanceof ProviderError ? e.message : 'error'} - ${hint(e)}`);
      failed = true;
    }
  }
  if (args.testSearch) {
    const model = deps.models[args.tiers[0]] || provider.model;
    if (!provider.supportsWebSearch) {
      out('FAIL search: this provider has no web search.');
      failed = true;
    } else {
      try {
        const { r, ms } = await call(deps, { task: 'ai-check', model, system: 'You are a test of web search.', user: 'Search the web once for the official website of the Node.js project, then answer in one sentence that cites it.', maxOutputTokens: SEARCH_MAX_TOKENS, webSearch: { maxUses: 1 } });
        const n = r.sources?.length ?? 0;
        if (r.stopReason === 'complete' && n > 0 && (r.webSearches ?? 0) > 0) out(`PASS search: ${ms} ms, ${r.webSearches} search(es), ${n} source(s), first: ${r.sources![0].url}`);
        else { out(`FAIL search: stop reason "${r.stopReason}", ${r.webSearches ?? 0} search(es), ${n} source(s). Check that web search is enabled for your organization in the Claude Console.`); failed = true; }
      } catch (e) {
        out(`FAIL search: ${e instanceof ProviderError ? e.message : 'error'} - ${hint(e)}`);
        failed = true;
      }
    }
  }
  out(failed ? 'RESULT: some checks failed.' : 'RESULT: all checks passed.');
  return failed ? 1 : 0;
}
