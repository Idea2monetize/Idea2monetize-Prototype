import { route, type Route } from '../../http/router.ts';
import { clearCookie } from '../identity/routes.ts';
import type { AccountService } from './service.ts';

export function accountRoutes(svc: AccountService, secure: boolean): Route[] {
  return [
    // A download: the browser saves it as a file.
    route('GET', '/api/v1/me/export', true, (c) => ({
      body: svc.export(c.user!.id),
      headers: { 'Content-Disposition': `attachment; filename="nexora-data-${new Date().toISOString().slice(0, 10)}.json"` },
    }), 10),
    // POST (not DELETE) because the password is sent in the body.
    route('POST', '/api/v1/me/delete', true, async (c) => {
      await svc.delete(c.user!.id, c.body.password);
      return { status: 204, cookies: [clearCookie(secure)] };
    }, 5),
  ];
}
