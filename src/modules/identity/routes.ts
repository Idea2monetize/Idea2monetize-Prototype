import { route, type Route, type Result } from '../../http/router.ts';
import { unauthorized } from '../../http/errors.ts';
import type { IdentityService } from './service.ts';

export const SESSION_COOKIE = 'session';
const MAX_AGE = 14 * 86_400;

export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_AGE}${secure ? '; Secure' : ''}`;
}
export const clearCookie = (secure: boolean) => `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;

export function identityRoutes(svc: IdentityService, secure: boolean): Route[] {
  // `token` in the response body is for future mobile clients (Authorization: Bearer). The web UI uses the HttpOnly cookie.
  const authed = (r: { user: { id: string; email: string; locale: string }; token: string }, status: number): Result => ({
    status, body: { user: r.user, token: r.token }, cookies: [sessionCookie(r.token, secure)],
  });
  return [
    route('POST', '/api/v1/auth/register', false, async (c) => authed(await svc.register(c.body.email, c.body.password, c.body.locale), 201), 10),
    route('POST', '/api/v1/auth/login', false, async (c) => authed(await svc.login(c.body.email, c.body.password), 200), 10),
    route('POST', '/api/v1/auth/logout', true, (c) => {
      svc.logout(c.token);
      return { status: 204, cookies: [clearCookie(secure)] };
    }),
    // Public: tells a client whether it is signed in without producing a 401 (used by the web UI on startup).
    // Always 204, whether or not the email has an account, so the form cannot be used to find out who is registered.
    route('POST', '/api/v1/auth/forgot', false, async (c) => {
      await svc.requestPasswordReset(c.body.email);
      return { status: 204 };
    }, 5),
    route('POST', '/api/v1/auth/reset', false, async (c) => authed(await svc.resetPassword(c.body.token, c.body.password), 200), 10),
    route('POST', '/api/v1/me/password', true, async (c) => authed(await svc.changePassword(c.user!.id, c.body.current, c.body.password), 200), 10),
    route('GET', '/api/v1/session', false, (c) => ({ body: { user: c.user } })),
    route('GET', '/api/v1/me', true, (c) => ({ body: { user: c.user ?? (() => { throw unauthorized(); })() } })),
    route('PATCH', '/api/v1/me', true, (c) => ({ body: { locale: svc.setLocale(c.user!.id, c.body.locale) } })),
  ];
}
