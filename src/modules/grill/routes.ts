import { route, type Route } from '../../http/router.ts';
import type { GrillService } from './service.ts';

export function grillRoutes(svc: GrillService): Route[] {
  return [
    route('GET', '/api/v1/ideas/:id/grill', true, (c) => ({ body: svc.latest(c.user!.id, c.params.id) })),
    route('POST', '/api/v1/ideas/:id/grill', true, async (c) => ({ status: 201, body: { session: await svc.start(c.user!.id, c.params.id, c.body.language as string | undefined) } }), 10),
    route('GET', '/api/v1/grill/:sid', true, (c) => ({ body: { session: svc.get(c.user!.id, c.params.sid) } })),
    route('POST', '/api/v1/grill/:sid/answers', true, async (c) => ({ body: { session: await svc.answer(c.user!.id, c.params.sid, c.body.answer) } }), 30),
  ];
}
