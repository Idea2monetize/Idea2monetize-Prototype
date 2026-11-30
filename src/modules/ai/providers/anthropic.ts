import type { AiProvider, AiRequest, AiResponse, StopReason, WebSource } from '../types.ts';
import { ProviderError } from '../types.ts';

type FetchFn = typeof fetch;

/**
 * Map the provider's stop_reason to our own. max_tokens = cut off; end_turn / stop_sequence = finished;
 * refusal = declined by the provider's safety system. pause_turn is handled inside complete() and never returned.
 */
export function mapStopReason(r: string | null | undefined): StopReason {
  if (r === 'max_tokens') return 'truncated';
  if (r === 'end_turn' || r === 'stop_sequence') return 'complete';
  if (r === 'refusal') return 'refused';
  return 'other';
}

/** Model families that accept output_config.effort (older ones such as Haiku 4.5 reject it). */
const EFFORT_MODELS = /^claude-(opus|sonnet|fable|mythos|haiku-5)/;
/** Model families that support the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/;
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const WEB_SEARCH_TOOL = 'web_search_20260209';
/** A long search turn can be paused by the API; we continue it at most this many times. */
const MAX_CONTINUATIONS = 4;
const MAX_SOURCES = 30;

type Block = {
  type: string; text?: string;
  content?: unknown;
  citations?: { type?: string; url?: string; title?: string; cited_text?: string }[];
};
type ApiResponse = {
  content?: Block[];
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; server_tool_use?: { web_search_requests?: number } };
  stop_reason?: string | null;
};

const isWebUrl = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u);

/**
 * Turns the answer's content blocks into plain text plus a list of sources. Sources come ONLY from blocks the API
 * itself produced (search results and citations), never from URLs the model wrote in its text. Each citation is
 * appended to the text as a marker [S<n>], where n is the 1-based position in the returned source list.
 */
export function extractTextAndSources(blocks: Block[]): { text: string; sources: WebSource[] } {
  const sources: WebSource[] = [];
  const index = new Map<string, number>();
  const add = (url: string, title: string, citedText?: string): number | null => {
    const key = url.trim();
    let i = index.get(key);
    if (i === undefined) {
      if (sources.length >= MAX_SOURCES) return null;
      i = sources.push({ url: key, title: (title || key).slice(0, 200) }) - 1;
      index.set(key, i);
    }
    if (citedText && !sources[i].citedText) sources[i].citedText = citedText.slice(0, 300);
    return i;
  };
  let text = '';
  for (const b of blocks) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content as { type?: string; url?: unknown; title?: unknown }[]) {
        if (r.type === 'web_search_result' && isWebUrl(r.url)) add(r.url, typeof r.title === 'string' ? r.title : '');
      }
    } else if (b.type === 'text' && typeof b.text === 'string') {
      text += b.text;
      const marks = new Set<number>();
      for (const c of b.citations ?? []) {
        if (!isWebUrl(c.url)) continue;
        const i = add(c.url, c.title ?? '', c.cited_text);
        if (i !== null) marks.add(i + 1);
      }
      if (marks.size) text += ' ' + [...marks].map((n) => `[S${n}]`).join('');
    }
  }
  return { text: text.trim(), sources };
}

/**
 * Adapter for the Anthropic Messages API (plain fetch: the project has zero dependencies, see docs/DECISIONS.md P1).
 * The key is read once on the server and never leaves it.
 */
export function createAnthropicProvider(opts: { apiKey: string; model: string; effort?: string; fetchFn?: FetchFn }): AiProvider {
  if (!opts.apiKey) throw new Error('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic');
  if (!opts.model) throw new Error('AI_MODEL (or AI_MODEL_STANDARD) is required when AI_PROVIDER=anthropic');
  const doFetch = opts.fetchFn ?? fetch;

  async function post(body: Record<string, unknown>, beta: string[], signal: AbortSignal): Promise<ApiResponse> {
    let res: Response;
    try {
      res = await doFetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json', 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01',
          ...(beta.length ? { 'anthropic-beta': beta.join(',') } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new ProviderError(e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network_error');
    }
    if (!res.ok) throw new ProviderError(`http_${res.status}`, res.status); // body intentionally not propagated
    return (await res.json()) as ApiResponse;
  }

  return {
    name: 'anthropic',
    model: opts.model,
    supportsWebSearch: true,
    async complete(req: AiRequest, signal: AbortSignal): Promise<AiResponse> {
      const model = req.model || opts.model;
      const outputConfig: Record<string, unknown> = {};
      if (opts.effort && EFFORT_MODELS.test(model)) outputConfig.effort = opts.effort;
      if (req.jsonSchema) outputConfig.format = { type: 'json_schema', schema: req.jsonSchema };
      const beta: string[] = [];
      const base: Record<string, unknown> = { model, max_tokens: req.maxOutputTokens, system: req.system };
      if (Object.keys(outputConfig).length) base.output_config = outputConfig;
      if (req.webSearch) base.tools = [{ type: WEB_SEARCH_TOOL, name: 'web_search', max_uses: req.webSearch.maxUses }];
      // If the safety system declines a benign request, the API retries it on its recommended fallback model.
      if (FALLBACK_MODELS.test(model)) { base.fallbacks = 'default'; beta.push(FALLBACK_BETA); }

      const blocks: Block[] = [];
      let inTok = 0, outTok = 0, searches = 0;
      let stop: string | null | undefined;
      for (let turn = 0; ; turn++) {
        const messages: unknown[] = [{ role: 'user', content: req.user }];
        if (blocks.length) messages.push({ role: 'assistant', content: blocks }); // continue a paused turn unchanged
        const data = await post({ ...base, messages }, beta, signal);
        blocks.push(...(data.content ?? []));
        const u = data.usage ?? {};
        inTok += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        outTok += u.output_tokens ?? 0;
        searches += u.server_tool_use?.web_search_requests ?? 0;
        stop = data.stop_reason;
        if (stop !== 'pause_turn' || turn >= MAX_CONTINUATIONS) break;
      }
      const stopReason = mapStopReason(stop);
      const { text, sources } = extractTextAndSources(blocks);
      if (!text && stopReason !== 'refused') throw new ProviderError('empty_response');
      return {
        text, inputTokens: inTok, outputTokens: outTok, stopReason,
        ...(req.webSearch ? { sources, webSearches: searches } : {}),
      };
    },
  };
}
