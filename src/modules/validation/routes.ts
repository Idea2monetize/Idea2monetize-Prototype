import { route, type Route } from '../../http/router.ts';
import type { ValidationService } from './service.ts';
import type { AnalysisService } from '../analysis/service.ts';
import type { SurveyService } from './surveys.ts';
import type { LandingService } from './landing.ts';

export function validationRoutes(svc: ValidationService, analysis: AnalysisService, surveys: SurveyService, landing: LandingService): Route[] {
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
    // shareable survey link (owner)
    route('POST', '/api/v1/checks/:id/survey', true, (c) => ({ status: 201, body: { survey: surveys.create(c.user!.id, c.params.id, c.body, c.user!.locale) } })),
    route('PATCH', '/api/v1/checks/:id/survey', true, (c) => ({ body: { survey: surveys.setStatus(c.user!.id, c.params.id, c.body.status) } })),
    route('GET', '/api/v1/checks/:id/survey', true, (c) => ({ body: { survey: surveys.responses(c.user!.id, c.params.id) } })),
    // the public page: no account needed
    route('GET', '/api/v1/public/surveys/:token', false, (c) => ({ body: { survey: surveys.publicView(c.params.token) } }), 60),
    route('POST', '/api/v1/public/surveys/:token/responses', false, (c) => { surveys.respond(c.params.token, c.body, c.ip); return { status: 201 }; }, 20),
    // landing-page test (owner)
    route('POST', '/api/v1/checks/:id/landing', true, (c) => ({ status: 201, body: { landing: landing.create(c.user!.id, c.params.id, c.body, c.user!.locale) } })),
    route('PATCH', '/api/v1/checks/:id/landing', true, (c) => ({ body: { landing: landing.update(c.user!.id, c.params.id, c.body) } })),
    route('GET', '/api/v1/checks/:id/landing', true, (c) => ({ body: { landing: landing.signups(c.user!.id, c.params.id) } })),
    // the public page: no account needed
    route('GET', '/api/v1/public/landing/:token', false, (c) => ({ body: { page: landing.publicView(c.params.token, c.user?.id ?? null, c.ip) } }), 60),
    route('POST', '/api/v1/public/landing/:token/click', false, (c) => { landing.click(c.params.token, c.user?.id ?? null, c.ip); return { status: 204 }; }, 30),
    route('POST', '/api/v1/public/landing/:token/signups', false, (c) => { landing.signup(c.params.token, c.body, c.ip); return { status: 201 }; }, 20),
  ];
}
