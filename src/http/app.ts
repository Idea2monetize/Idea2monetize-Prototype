import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname, resolve, sep } from 'node:path';
import { HttpError, badRequest, tooMany, notFound } from './errors.ts';
import { matchRoute, type Route } from './router.ts';
import { RateLimiter } from './ratelimit.ts';
import { SESSION_COOKIE } from '../modules/identity/routes.ts';
import type { IdentityService } from '../modules/identity/service.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2',
};
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};
const MAX_BODY = 100_000;

export interface AppDeps {
  routes: Route[];
  identity: IdentityService;
  publicDir: string;
  maxRequestsPerMinute: number;
  /** Read the client IP from X-Forwarded-For (only when a hosting proxy sets it). */
  trustProxy?: boolean;
}

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Host part of an Origin header, or null when it is not a URL (browsers send "null" from sandboxed pages). */
function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/**
 * The client's IP address. Behind one hosting proxy, the proxy appends the real address as the LAST
 * X-Forwarded-For entry; earlier entries come from the client and can be faked, so they are ignored.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((x) => x.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'payload_too_large');
    chunks.push(c as Buffer);
  }
  if (size === 0) return {};
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'json_required');
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw badRequest('invalid_json');
  }
}

export function createHandler(deps: AppDeps) {
  const limiter = new RateLimiter();
  const publicRoot = resolve(deps.publicDir);

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { ...SECURITY_HEADERS, ...(payload ? { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } : {}), ...headers });
    res.end(payload);
  };

  async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = resolve(join(publicRoot, normalize(rel)));
    if (file !== publicRoot && !file.startsWith(publicRoot + sep)) throw notFound(); // path traversal guard
    try {
      if (!(await stat(file)).isFile()) throw notFound();
      const data = await readFile(file);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    } catch {
      throw notFound();
    }
  }

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    let status = 500;
    let userId: string | null = null;
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
        await serveStatic(url.pathname, res);
        status = 200;
        return;
      }
      const m = matchRoute(deps.routes, method, url.pathname);
      if (m === null) throw notFound();
      if (m === 'method') throw new HttpError(405, 'method_not_allowed');
      const ip = clientIp(req, deps.trustProxy === true);
      if (!limiter.hit(`ip:${ip}`, deps.maxRequestsPerMinute)) throw tooMany();
      if (m.route.strictLimit && !limiter.hit(`strict:${m.route.pattern}:${ip}`, m.route.strictLimit)) throw tooMany();

      // CSRF defence: SameSite=Lax cookie + JSON-only bodies + same-origin check on state-changing requests.
      if (method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && originHost(origin) !== req.headers.host) throw new HttpError(403, 'bad_origin');
      }
      const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      const token = bearer ?? cookieToken ?? null;
      const user = deps.identity.userFromToken(token);
      userId = user?.id ?? null;
      if (m.route.auth && !user) throw new HttpError(401, 'unauthorized');
      if (user && !limiter.hit(`user:${user.id}`, deps.maxRequestsPerMinute)) throw tooMany();
      if (user) deps.identity.touch(user.id);

      const body = method === 'GET' || method === 'DELETE' ? {} : await readBody(req);
      const out = await m.route.handler({ params: m.params, body, user, token, ip });
      status = out.status ?? 200;
      send(res, status, out.body, { ...out.headers, ...(out.cookies ? { 'Set-Cookie': out.cookies } : {}) });
    } catch (e) {
      if (e instanceof HttpError) {
        status = e.status;
        send(res, status, { error: { code: e.code, ...(e.details ? { details: e.details } : {}) } });
      } else {
        status = 500;
        console.error(JSON.stringify({ level: 'error', msg: 'unhandled', path: url.pathname, name: e instanceof Error ? e.name : 'unknown' }));
        send(res, 500, { error: { code: 'internal_error' } });
      }
    } finally {
      // structured log: no request/response bodies, no idea text
      console.log(JSON.stringify({ t: new Date().toISOString(), method, path: url.pathname, status, ms: Date.now() - started, user: userId }));
    }
  };
}
