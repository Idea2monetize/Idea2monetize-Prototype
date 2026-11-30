import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// English is the default. Adding a language = adding public/locales/<code>.json and listing it in SUPPORTED_LOCALES.
export const SUPPORTED_LOCALES = ['en', 'tr'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(v: unknown): v is Locale {
  return typeof v === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(v);
}
export function toLocale(v: unknown): Locale {
  return isLocale(v) ? v : DEFAULT_LOCALE;
}

/** Names used when instructing the AI which language to write in. */
export const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', tr: 'Turkish' };

export function loadCatalogs(dir: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.json')) out[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  }
  return out;
}
