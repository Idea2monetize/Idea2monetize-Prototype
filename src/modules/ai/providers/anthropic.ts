import type { AiProvider, AiRequest, AiResponse, StopReason } from '../types.ts';
import { ProviderError } from '../types.ts';

type FetchFn = typeof fetch;

/** Map the provider's stop_reason to our own. Only max_tokens means "cut off"; end_turn / stop_sequence mean finished. */
export function mapStopReason(r: string | null | undefined): StopReason {
  if (r === 'max_tokens') return 'truncated';
  if (r === 'end_turn' || r === 'stop_sequence') return 'complete';
  return 'other';
}

/**
 * Adapter for the Anthropic Messages API. The key is read once on the server and never leaves it.
 * NOTE: request/response handling is unit-tested with a fake fetch only; it has NOT been run against the live API.
 */
export function createAnthropicProvider(opts: { apiKey: string; model: string; fetchFn?: FetchFn }): AiProvider {
  if (!opts.apiKey) throw new Error('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic');
  if (!opts.model) throw new Error('AI_MODEL (or AI_MODEL_STANDARD) is required when AI_PROVIDER=anthropic');
  const doFetch = opts.fetchFn ?? fetch;
  return {
    name: 'anthropic',
    model: opts.model,
    async complete(req: AiRequest, signal: AbortSignal): Promise<AiResponse> {
      let res: Response;
      try {
        res = await doFetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json', 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: req.model || opts.model,
            max_tokens: req.maxOutputTokens,
            system: req.system,
            messages: [{ role: 'user', content: req.user }],
          }),
        });
      } catch (e) {
        throw new ProviderError(e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network_error');
      }
      if (!res.ok) throw new ProviderError(`http_${res.status}`, res.status); // body intentionally not propagated
      const data = (await res.json()) as {
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
        stop_reason?: string | null;
      };
      const text = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      if (!text) throw new ProviderError('empty_response');
      return { text, inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0, stopReason: mapStopReason(data.stop_reason) };
    },
  };
}
