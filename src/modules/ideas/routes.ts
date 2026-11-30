import { route, type Route } from '../../http/router.ts';
import { IdeasService, parseIdeaInput } from './service.ts';
import type { Config } from '../../config.ts';

export function ideasRoutes(svc: IdeasService, cfg: Config): Route[] {
  const max = cfg.limits.maxInputCharsPerIdea;
  return [
    route('GET', '/api/v1/ideas', true, (c) => ({ body: { ideas: svc.list(c.user!.id) } })),
    route('POST', '/api/v1/ideas', true, (c) => ({ status: 201, body: { idea: svc.create(c.user!.id, parseIdeaInput(c.body, max)) } })),
    route('GET', '/api/v1/ideas/:id', true, (c) => ({ body: { idea: svc.get(c.user!.id, c.params.id) } })),
    route('PUT', '/api/v1/ideas/:id', true, (c) => ({ body: { idea: svc.update(c.user!.id, c.params.id, parseIdeaInput(c.body, max)) } })),
    route('DELETE', '/api/v1/ideas/:id', true, (c) => {
      svc.remove(c.user!.id, c.params.id);
      return { status: 204 };
    }),
  ];
}
