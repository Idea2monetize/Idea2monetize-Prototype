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
import { SurveyService } from './modules/validation/surveys.ts';
import { LandingService } from './modules/validation/landing.ts';
import { WatchService } from './modules/watch/service.ts';
import { watchRoutes } from './modules/watch/routes.ts';
import { NextStepsService } from './modules/nextsteps/service.ts';
import { nextStepsRoutes } from './modules/nextsteps/routes.ts';
import { BusinessPlanService } from './modules/businessplan/service.ts';
import { businessPlanRoutes } from './modules/businessplan/routes.ts';
import { GrillService } from './modules/grill/service.ts';
import { grillRoutes } from './modules/grill/routes.ts';
import { PivotService } from './modules/pivots/service.ts';
import { pivotRoutes } from './modules/pivots/routes.ts';
import { PricingService } from './modules/pricing/service.ts';
import { pricingRoutes } from './modules/pricing/routes.ts';
import { SharingService } from './modules/sharing/service.ts';
import { sharingRoutes } from './modules/sharing/routes.ts';
import { AccountService } from './modules/account/service.ts';
import { accountRoutes } from './modules/account/routes.ts';
import { createLogMailer, createResendMailer, type Mailer } from './modules/mail/index.ts';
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

export function createMailer(cfg: Config): Mailer {
  switch (cfg.mail.provider) {
    case 'log':
      if (cfg.production) throw new Error('MAIL_PROVIDER=log only prints emails. Set MAIL_PROVIDER=resend in production.');
      return createLogMailer();
    case 'resend':
      return createResendMailer({ apiKey: cfg.mail.resendKey, from: cfg.mail.from });
    default:
      throw new Error(`Unknown MAIL_PROVIDER "${cfg.mail.provider}". Use "log" or "resend".`);
  }
}

export interface App {
  server: Server; db: Db; cfg: Config; analysis: AnalysisService; usage: UsageService; provider: AiProvider;
  watch: WatchService; nextSteps: NextStepsService; landing: LandingService; grill: GrillService; pivots: PivotService; businessPlan: BusinessPlanService;
}

/** Composition root: the only place where modules are wired together. */
export function createApp(cfg: Config, provider: AiProvider = createProvider(cfg), mailer: Mailer = createMailer(cfg)): App {
  const db = openDb(cfg.dbPath);
  const identity = new IdentityService(db, { secret: cfg.appSecret, appUrl: cfg.appUrl, mailer });
  const account = new AccountService(db, identity);
  const ideas = new IdeasService(db);
  const usage = new UsageService(db, cfg);
  const gateway = new AiGateway(provider, usage, cfg.ai.timeoutMs, cfg.ai.models);
  const validation = new ValidationService(db, ideas);
  const analysis = new AnalysisService(db, cfg, ideas, usage, gateway, validation);
  analysis.recoverInterrupted();
  const landing = new LandingService(db);
  const watch = new WatchService(db, cfg, gateway, mailer);
  const nextSteps = new NextStepsService(db, cfg, gateway, validation);
  nextSteps.recoverInterrupted();
  const businessPlan = new BusinessPlanService(db, gateway, validation);
  businessPlan.recoverInterrupted();
  // the decision is part of the verdict: it starts by itself when an analysis is done (free; one per analysis)
  analysis.onCompleted = (userId, ideaId) => { businessPlan.create(userId, ideaId); };
  const grill = new GrillService(db, gateway, usage, validation);
  const pivots = new PivotService(db, gateway, usage);
  pivots.recoverInterrupted();
  const routes = [
    route('GET', '/api/v1/health', false, () => ({ body: { ok: true, aiProvider: provider.name } })),
    ...identityRoutes(identity, cfg.secureCookies),
    ...ideasRoutes(ideas, cfg),
    ...analysisRoutes(analysis, usage),
    ...validationRoutes(validation, analysis, new SurveyService(db), landing),
    ...watchRoutes(watch),
    ...nextStepsRoutes(nextSteps),
    ...businessPlanRoutes(businessPlan),
    ...grillRoutes(grill),
    ...pivotRoutes(pivots),
    ...pricingRoutes(new PricingService(db)),
    ...accountRoutes(account, cfg.secureCookies),
    ...sharingRoutes(new SharingService(db)),
  ];
  const handler = createHandler({ routes, identity, publicDir: join(ROOT, 'public'), maxRequestsPerMinute: cfg.limits.maxRequestsPerMinute, trustProxy: cfg.trustProxy });
  return { server: createServer((req, res) => void handler(req, res)), db, cfg, analysis, usage, provider, watch, nextSteps, landing, grill, pivots, businessPlan };
}

export { loadConfig };
