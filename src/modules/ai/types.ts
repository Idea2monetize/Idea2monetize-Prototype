import type { Locale } from '../i18n/index.ts';
import type { Tier } from '../../config.ts';

export type { Tier };

export interface AiRequest {
  task: string;
  /** Concrete model name chosen by the gateway for this task's tier. Empty = the provider's default. */
  model: string;
  system: string;
  user: string;
  maxOutputTokens: number;
  language: Locale;
}
/** complete = the model finished; truncated = it hit the output-token limit (answer is cut off); other = refusal or anything unexpected. */
export type StopReason = 'complete' | 'truncated' | 'other';
export interface AiResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  stopReason: StopReason;
}
/** Every provider adapter implements exactly this. No other module imports a provider SDK or holds a key. */
export interface AiProvider {
  name: string;
  model: string;
  complete(req: AiRequest, signal: AbortSignal): Promise<AiResponse>;
}
export class ProviderError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}
