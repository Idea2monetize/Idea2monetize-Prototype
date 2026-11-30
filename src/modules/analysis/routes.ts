import { route, type Route } from '../../http/router.ts';
import type { AnalysisService } from './service.ts';
import type { UsageService } from '../usage/service.ts';

export function analysisRoutes(svc: AnalysisService, usage: UsageService): Route[] {
  return [
    // 202: the analysis runs in the background; clients poll GET /analyses/:id
    route('POST', '/api/v1/ideas/:id/analyses', true, (c) => ({ status: 202, body: { analysis: svc.start(c.user!.id, c.params.id, c.body.outputLanguage ?? c.user!.locale, c.body.mode ?? 'full') } })),
    route('GET', '/api/v1/ideas/:id/analyses', true, (c) => ({ body: { analyses: svc.listForIdea(c.user!.id, c.params.id) } })),
    route('GET', '/api/v1/analyses/:id', true, (c) => ({ body: { analysis: svc.get(c.user!.id, c.params.id) } })),
    route('GET', '/api/v1/usage', true, (c) => ({ body: { usage: usage.summary(c.user!.id) } })),
  ];
}
