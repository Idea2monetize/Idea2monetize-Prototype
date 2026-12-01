import { route, type Route } from '../../http/router.ts';
import type { NextStepsService } from './service.ts';

export function nextStepsRoutes(svc: NextStepsService): Route[] {
  return [
    route('GET', '/api/v1/ideas/:id/customer-plan', true, (c) => ({ body: svc.getPlan(c.user!.id, c.params.id) })),
    route('POST', '/api/v1/ideas/:id/customer-plan', true, (c) => ({ status: 202, body: svc.createPlan(c.user!.id, c.params.id) }), 10),
    route('GET', '/api/v1/ideas/:id/customer-plan/:analysisId', true, (c) => ({ body: { plan: svc.olderPlan(c.user!.id, c.params.id, c.params.analysisId) } })),
    route('GET', '/api/v1/ideas/:id/numbers', true, (c) => ({ body: { numbers: svc.getNumbers(c.user!.id, c.params.id) } })),
    route('PUT', '/api/v1/ideas/:id/numbers', true, (c) => ({ body: { numbers: svc.saveNumbers(c.user!.id, c.params.id, c.body) } })),
  ];
}
