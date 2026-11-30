import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadConfig, type Config } from './config.ts';
import { openDb, type Db } from './db/index.ts';
import { IdentityService } from './modules/identity/service.ts';
import { identityRoutes } from './modules/identity/routes.ts';
import { IdeasService } from './modules/ideas/service.ts';
import { ideasRoutes } from './modules/ideas/routes.ts';
import { UsageService } from './modules/usage/service.ts';
import { AiGateway } from './modules/ai/gateway.ts';
import type { AiProvider } from './modules/ai/types.ts';
import { createMockProvider } from './modules/ai/providers/mock.ts';
import { createAnthropicProvider } from './modules/ai/providers/anthropic.ts';
import { AnalysisService } from './modules/analysis/service.ts';
import { analysisRoutes } from './modules/analysis/routes.ts';
import { ValidationService } from './modules/validation/service.ts';
import { validationRoutes } from './modules/validation/routes.ts';
import { createHandler } from './http/app.ts';
import { route } from './http/router.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function createProvider(cfg: Config): AiProvider {
  switch (cfg.ai.provider) {
    case 'mock':
      return createMockProvider({ delayMs: Number(process.env.MOCK_DELAY_MS ?? 1500) });
    case 'anthropic':
      return createAnthropicProvider({ apiKey: cfg.ai.anthropicKey, model: cfg.ai.models.standard, effort: cfg.ai.effort });
    default:
      throw new Error(`Unknown AI_PROVIDER "${cfg.ai.provider}". Use "mock" or "anthropic".`);
  }
}

export interface App {
  server: Server; db: Db; cfg: Config; analysis: AnalysisService; usage: UsageService; provider: AiProvider;
}

/** Composition root: the only place where modules are wired together. */
export function createApp(cfg: Config, provider: AiProvider = createProvider(cfg)): App {
  const db = openDb(cfg.dbPath);
  const identity = new IdentityService(db);
  const ideas = new IdeasService(db);
  const usage = new UsageService(db, cfg);
  const gateway = new AiGateway(provider, usage, cfg.ai.timeoutMs, cfg.ai.models);
  const validation = new ValidationService(db, ideas);
  const analysis = new AnalysisService(db, cfg, ideas, usage, gateway, validation);
  analysis.recoverInterrupted();
  const routes = [
    route('GET', '/api/v1/health', false, () => ({ body: { ok: true, aiProvider: provider.name } })),
    ...identityRoutes(identity, cfg.secureCookies),
    ...ideasRoutes(ideas, cfg),
    ...analysisRoutes(analysis, usage),
    ...validationRoutes(validation, analysis),
  ];
  const handler = createHandler({ routes, identity, publicDir: join(ROOT, 'public'), maxRequestsPerMinute: cfg.limits.maxRequestsPerMinute });
  return { server: createServer((req, res) => void handler(req, res)), db, cfg, analysis, usage, provider };
}

export { loadConfig };
