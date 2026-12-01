import { route, type Route } from '../../http/router.ts';
import type { WatchService } from './service.ts';

export function watchRoutes(svc: WatchService): Route[] {
  return [
    route('GET', '/api/v1/ideas/:id/watch', true, (c) => ({ body: { watch: svc.get(c.user!.id, c.params.id) } })),
    route('POST', '/api/v1/ideas/:id/watch', true, (c) => ({ status: 201, body: { watch: svc.enable(c.user!.id, c.params.id, c.body, c.user!.locale) } }), 10),
    route('PATCH', '/api/v1/ideas/:id/watch', true, (c) => ({ body: { watch: svc.setEmail(c.user!.id, c.params.id, c.body.email) } })),
    route('DELETE', '/api/v1/ideas/:id/watch', true, (c) => ({ body: { watch: svc.disable(c.user!.id, c.params.id) } })),
  ];
}
