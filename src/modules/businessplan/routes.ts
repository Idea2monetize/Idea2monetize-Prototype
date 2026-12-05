import { route, type Route } from '../../http/router.ts';
import type { BusinessPlanService } from './service.ts';

export function businessPlanRoutes(svc: BusinessPlanService): Route[] {
  return [
    route('GET', '/api/v1/ideas/:id/business-plan', true, (c) => ({ body: svc.get(c.user!.id, c.params.id) })),
    route('POST', '/api/v1/ideas/:id/business-plan', true, (c) => ({ status: 202, body: svc.create(c.user!.id, c.params.id) }), 10),
    route('GET', '/api/v1/ideas/:id/business-plan/:analysisId', true, (c) => ({ body: { plan: svc.older(c.user!.id, c.params.id, c.params.analysisId) } })),
  ];
}
