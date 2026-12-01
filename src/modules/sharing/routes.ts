import { route, type Route } from '../../http/router.ts';
import type { SharingService } from './service.ts';

export function sharingRoutes(svc: SharingService): Route[] {
  return [
    route('GET', '/api/v1/analyses/:id/share', true, (c) => ({ body: { share: svc.get(c.user!.id, c.params.id) } })),
    route('POST', '/api/v1/analyses/:id/share', true, (c) => ({ status: 201, body: { share: svc.create(c.user!.id, c.params.id) } })),
    route('DELETE', '/api/v1/analyses/:id/share', true, (c) => { svc.revoke(c.user!.id, c.params.id); return { status: 204 }; }),
    // the public page: no account needed
    route('GET', '/api/v1/public/reports/:token', false, (c) => ({ body: { report: svc.view(c.params.token, c.user?.id ?? null) } }), 60),
  ];
}
