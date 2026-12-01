import { route, type Route } from '../../http/router.ts';
import type { PricingService } from './service.ts';

export function pricingRoutes(svc: PricingService): Route[] {
  return [
    route('GET', '/api/v1/pro-interest', true, (c) => ({ body: svc.status(c.user!.id) })),
    route('POST', '/api/v1/pro-interest', true, (c) => ({ body: svc.register(c.user!.id, c.body.source) }), 10),
    route('DELETE', '/api/v1/pro-interest', true, (c) => ({ body: svc.remove(c.user!.id) })),
  ];
}
