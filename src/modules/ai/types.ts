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
  /** Structured output: the provider must constrain its answer to this JSON schema (when it supports it). */
  jsonSchema?: Record<string, unknown>;
  /** Server-side web search with at most this many searches. Only sent to providers with supportsWebSearch. */
  webSearch?: { maxUses: number };
}
/**
 * complete = the model finished; truncated = it hit the output-token limit (answer is cut off);
 * refused = the provider's safety system declined the request; other = anything unexpected.
 */
export type StopReason = 'complete' | 'truncated' | 'refused' | 'other';
/** A web page the provider actually returned from a search. URLs are never taken from model-written text. */
export interface WebSource {
  url: string;
  title: string;
  /** Short passage the model cited from this page, when it cited it. */
  citedText?: string;
}
export interface AiResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  stopReason: StopReason;
  /** Only for web-search requests. */
  sources?: WebSource[];
  /** Number of billable web searches performed. */
  webSearches?: number;
}
/** Every provider adapter implements exactly this. No other module imports a provider SDK or holds a key. */
export interface AiProvider {
  name: string;
  model: string;
  /** True when the provider can run AiRequest.webSearch. Providers without it never get research requests. */
  supportsWebSearch?: boolean;
  complete(req: AiRequest, signal: AbortSignal): Promise<AiResponse>;
}
export class ProviderError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}
