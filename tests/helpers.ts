import type { AddressInfo } from 'node:net';
import { createApp, loadConfig, type App } from '../src/app.ts';
import type { AiProvider } from '../src/modules/ai/types.ts';
import { createMockProvider } from '../src/modules/ai/providers/mock.ts';
import type { Mail, Mailer } from '../src/modules/mail/index.ts';

/** A mailer that keeps the emails in memory instead of sending them. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return { name: 'memory', sent, async send(m) { sent.push(m); } };
}

export interface TestApp extends App {
  base: string;
  close(): Promise<void>;
}

export async function startApp(env: Record<string, string> = {}, provider?: AiProvider, mailer: Mailer = memoryMailer()): Promise<TestApp> {
  const cfg = loadConfig({ DB_PATH: ':memory:', AI_PROVIDER: 'mock', ...env });
  const app = createApp(cfg, provider ?? createMockProvider(), mailer);
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return {
    ...app, base,
    async close() {
      await app.analysis.idle();
      await app.watch.idle();
      await app.nextSteps.idle();
      await app.grill.idle();
      await app.pivots.idle();
      await app.businessPlan.idle();
      await new Promise<void>((r) => app.server.close(() => r()));
    },
  };
}

export async function api(app: TestApp, method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(app.base + path, {
    method,
    headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? (JSON.parse(text) as any) : null };
}

let n = 0;
export async function registerUser(app: TestApp, locale = 'en') {
  const email = `user${++n}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const r = await api(app, 'POST', '/api/v1/auth/register', { body: { email, password: 'correct-horse-battery', locale } });
  return { token: r.json.token as string, user: r.json.user as { id: string; email: string; locale: string }, email };
}

export const IDEA = {
  title: 'Neighbourhood tool sharing',
  description: 'A mobile marketplace where neighbours lend each other rarely used tools such as drills and ladders, with deposits and ratings.',
  problem: 'People buy expensive tools they use twice a year.',
  targetCustomer: 'Urban homeowners and renters',
  revenueModel: 'Small service fee per rental',
  targetMarket: 'Turkey',
};

export async function createIdea(app: TestApp, token: string, over: Record<string, unknown> = {}) {
  const r = await api(app, 'POST', '/api/v1/ideas', { token, body: { ...IDEA, ...over } });
  return r.json.idea as { id: string };
}
