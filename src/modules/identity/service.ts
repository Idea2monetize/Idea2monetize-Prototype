import { scrypt as scryptCb, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { HttpError, badRequest } from '../../http/errors.ts';
import { toLocale, type Locale } from '../i18n/index.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export interface User {
  id: string;
  email: string;
  locale: Locale;
}

/**
 * PROTOTYPE identity module. Decision R2-6 says managed authentication will replace this.
 * Everything else in the app depends only on this module's exported functions (register, login,
 * userFromToken, logout), so the swap stays inside this folder.
 */

const SESSION_DAYS = 14;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltHex, keyHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function validateCredentials(email: unknown, password: unknown): { email: string; password: string } {
  if (typeof email !== 'string' || typeof password !== 'string') throw badRequest('invalid_credentials_format');
  const e = email.trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw badRequest('invalid_email');
  if (password.length < 10 || password.length > 200) throw badRequest('password_length');
  return { email: e, password };
}

export class IdentityService {
  db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  private async startSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), userId, nowIso(), expires);
    return token;
  }

  async register(emailIn: unknown, passwordIn: unknown, locale: unknown): Promise<{ user: User; token: string }> {
    const { email, password } = validateCredentials(emailIn, passwordIn);
    const exists = this.db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) throw new HttpError(409, 'email_taken');
    const id = newId();
    const loc = toLocale(locale);
    this.db
      .prepare('INSERT INTO users (id, email, password_hash, locale, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, email, await hashPassword(password), loc, nowIso());
    this.db.prepare('INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, ?, ?)').run(newId(), id, 'register', nowIso());
    return { user: { id, email, locale: loc }, token: await this.startSession(id) };
  }

  async login(emailIn: unknown, passwordIn: unknown): Promise<{ user: User; token: string }> {
    const { email, password } = validateCredentials(emailIn, passwordIn);
    const row = this.db.prepare('SELECT id, email, password_hash, locale FROM users WHERE email = ?').get(email) as
      | { id: string; email: string; password_hash: string; locale: string }
      | undefined;
    // Same error for unknown email and wrong password; always do a hash comparison to limit timing differences.
    const ok = await verifyPassword(password, row?.password_hash ?? 'scrypt$00$00');
    if (!row || !ok) throw new HttpError(401, 'invalid_login');
    this.db.prepare('INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, ?, ?)').run(newId(), row.id, 'login', nowIso());
    return { user: { id: row.id, email: row.email, locale: toLocale(row.locale) }, token: await this.startSession(row.id) };
  }

  userFromToken(token: string | null): User | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.locale, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      )
      .get(sha256(token)) as { id: string; email: string; locale: string; expires_at: string } | undefined;
    if (!row || row.expires_at < nowIso()) return null;
    return { id: row.id, email: row.email, locale: toLocale(row.locale) };
  }

  logout(token: string | null): void {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  setLocale(userId: string, locale: unknown): Locale {
    const loc = toLocale(locale);
    this.db.prepare('UPDATE users SET locale = ? WHERE id = ?').run(loc, userId);
    return loc;
  }
}
