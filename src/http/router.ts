import type { User } from '../modules/identity/service.ts';

export interface Ctx {
  params: Record<string, string>;
  body: Record<string, unknown>;
  user: User | null;
  token: string | null;
  /** Client IP address (rate limits on public forms). */
  ip: string;
}
export interface Result {
  status?: number;
  body?: unknown;
  /** Set-Cookie header value(s) */
  cookies?: string[];
  /** Extra response headers (for example Content-Disposition for downloads). */
  headers?: Record<string, string>;
}
export type Handler = (ctx: Ctx) => Promise<Result> | Result;
export interface Route {
  method: string;
  pattern: string;
  auth: boolean;
  handler: Handler;
  /** Extra per-IP rate limit bucket (requests per minute) for sensitive routes such as login. */
  strictLimit?: number;
}

export function route(method: string, pattern: string, auth: boolean, handler: Handler, strictLimit?: number): Route {
  return { method, pattern, auth, handler, strictLimit };
}

export function matchRoute(routes: Route[], method: string, path: string): { route: Route; params: Record<string, string> } | 'method' | null {
  let pathMatched = false;
  for (const r of routes) {
    const params = matchPath(r.pattern, path);
    if (!params) continue;
    pathMatched = true;
    if (r.method === method) return { route: r, params };
  }
  return pathMatched ? 'method' : null;
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) {
      try {
        params[a[i].slice(1)] = decodeURIComponent(b[i]);
      } catch {
        return null;
      }
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}
