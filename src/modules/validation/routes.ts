import { route, type Route } from '../../http/router.ts';
import type { ValidationService } from './service.ts';
import type { AnalysisService } from '../analysis/service.ts';

export function validationRoutes(svc: ValidationService, analysis: AnalysisService): Route[] {
  // `update` tells the UI whether "update my analysis with this evidence" is possible and whether it is free this month
  const listBody = (userId: string, ideaId: string) => {
    const checks = svc.list(userId, ideaId);
    const active = checks.filter((c) => c.status !== 'dropped');
    return {
      checks,
      progress: { done: active.filter((c) => c.status === 'done').length, total: active.length },
      update: { evidenceChecks: svc.evidenceForAnalysis(userId, ideaId).length, freeAvailable: !analysis.freeUpdateUsed(userId, ideaId) },
    };
  };
  return [
    route('GET', '/api/v1/ideas/:id/checks', true, (c) => ({ body: listBody(c.user!.id, c.params.id) })),
    route('POST', '/api/v1/ideas/:id/checks/from-analysis', true, (c) => { svc.createFromAnalysis(c.user!.id, c.params.id); return { status: 201, body: listBody(c.user!.id, c.params.id) }; }),
    route('POST', '/api/v1/ideas/:id/checks', true, (c) => { svc.add(c.user!.id, c.params.id, c.body); return { status: 201, body: listBody(c.user!.id, c.params.id) }; }),
    route('PATCH', '/api/v1/checks/:id', true, (c) => ({ body: { check: svc.update(c.user!.id, c.params.id, c.body) } })),
    route('POST', '/api/v1/checks/:id/evidence', true, (c) => ({ status: 201, body: { check: svc.addEvidence(c.user!.id, c.params.id, c.body) } })),
    route('DELETE', '/api/v1/evidence/:id', true, (c) => ({ body: { check: svc.removeEvidence(c.user!.id, c.params.id) } })),
  ];
}
