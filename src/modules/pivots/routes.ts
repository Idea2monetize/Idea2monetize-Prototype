import { route, type Route } from '../../http/router.ts';
import type { PivotService } from './service.ts';

export function pivotRoutes(svc: PivotService): Route[] {
  return [
    route('GET', '/api/v1/ideas/:id/pivots', true, (c) => ({ body: { set: svc.latest(c.user!.id, c.params.id) } })),
    route('POST', '/api/v1/ideas/:id/pivots', true, (c) => ({ status: 202, body: { set: svc.create(c.user!.id, c.params.id) } }), 10),
  ];
}
