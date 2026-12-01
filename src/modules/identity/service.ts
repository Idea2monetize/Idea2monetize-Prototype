import { scrypt as scryptCb, randomBytes, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from '../../db/index.ts';
import { newId, nowIso } from '../../db/index.ts';
import { HttpError, badRequest } from '../../http/errors.ts';
import { toLocale, type Locale } from '../i18n/index.ts';
import { createLogMailer, type Mailer } from '../mail/index.ts';
import { RateLimiter } from '../../http/ratelimit.ts';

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
const RESET_MINUTES = 60;
const RESETS_PER_EMAIL_PER_HOUR = 3;

const RESET_MAIL: Record<Locale, { subject: string; text: (link: string) => string }> = {
  en: {
    subject: 'Reset your Nexora password',
    text: (link) => `Someone asked to reset the password of your Nexora account.\n\nTo choose a new password, open this link within ${RESET_MINUTES} minutes:\n${link}\n\nThe link works once. If you did not ask for this, ignore this email; your password stays the same.`,
  },
  tr: {
    subject: 'Nexora şifrenizi sıfırlayın',
    text: (link) => `Nexora hesabınızın şifresini sıfırlamak için bir istek yapıldı.\n\nYeni bir şifre belirlemek için bu bağlantıyı ${RESET_MINUTES} dakika içinde açın:\n${link}\n\nBağlantı bir kez çalışır. Bu isteği siz yapmadıysanız bu e-postayı dikkate almayın; şifreniz değişmez.`,
  },
};

export interface IdentityOptions {
  /** Signs password-reset links. */
  secret?: string;
  /** Public address of the site, for links in emails. */
  appUrl?: string;
  mailer?: Mailer;
}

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
  private secret: string;
  private appUrl: string;
  private mailer: Mailer;
  private resetLimiter = new RateLimiter(3_600_000);
  private seen = new Set<string>();
  constructor(db: Db, opts: IdentityOptions = {}) {
    this.db = db;
    this.secret = opts.secret || randomBytes(32).toString('hex');
    this.appUrl = opts.appUrl || 'http://localhost:3000';
    this.mailer = opts.mailer ?? createLogMailer();
  }

  /** Records that a signed-in user was active today (at most one row per user per UTC day), for retention numbers. */
  touch(userId: string, now = new Date()): void {
    const key = `${userId}:${now.toISOString().slice(0, 10)}`;
    if (this.seen.has(key)) return;
    if (this.seen.size > 50_000) this.seen.clear();
    this.seen.add(key);
    const day = now.toISOString().slice(0, 10);
    const exists = this.db.prepare("SELECT 1 FROM audit_log WHERE user_id = ? AND action = 'active' AND created_at >= ?").get(userId, day);
    if (!exists) this.db.prepare("INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, 'active', ?)").run(newId(), userId, now.toISOString());
  }

  private resetSignature(userId: string, expires: number, passwordHash: string): string {
    // The current password hash is part of the signature, so a link stops working once the password changes.
    return createHmac('sha256', this.secret).update(`reset|${userId}|${expires}|${passwordHash}`).digest('base64url');
  }

  /** Sends a reset link if the email belongs to an account. Never tells the caller whether it does. */
  async requestPasswordReset(emailIn: unknown, now = Date.now()): Promise<void> {
    if (typeof emailIn !== 'string') throw badRequest('invalid_email');
    const email = emailIn.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('invalid_email');
    const row = this.db.prepare('SELECT id, password_hash, locale FROM users WHERE email = ?').get(email) as
      | { id: string; password_hash: string; locale: string } | undefined;
    if (!row || !this.resetLimiter.hit(email, RESETS_PER_EMAIL_PER_HOUR, now)) return;
    const expires = now + RESET_MINUTES * 60_000;
    const token = `${row.id}.${expires}.${this.resetSignature(row.id, expires, row.password_hash)}`;
    const link = `${this.appUrl}/#/reset?token=${encodeURIComponent(token)}`;
    const mail = RESET_MAIL[toLocale(row.locale)];
    this.db.prepare('INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, ?, ?)').run(newId(), row.id, 'password_reset_requested', nowIso());
    // Not awaited: the answer must take the same time whether or not the account exists.
    void this.mailer.send({ to: email, subject: mail.subject, text: mail.text(link) }).catch((e: unknown) => {
      console.error(JSON.stringify({ level: 'error', msg: 'mail_failed', mailer: this.mailer.name, reason: e instanceof Error ? e.message : 'unknown' }));
    });
  }

  /** Sets a new password from a reset link, signs out every session and starts a new one. */
  async resetPassword(tokenIn: unknown, passwordIn: unknown, now = Date.now()): Promise<{ user: User; token: string }> {
    const invalid = () => new HttpError(400, 'invalid_reset_link');
    if (typeof tokenIn !== 'string' || tokenIn.length > 300) throw invalid();
    const [userId, expRaw, sig] = tokenIn.split('.');
    const expires = Number(expRaw);
    if (!userId || !sig || !Number.isFinite(expires) || expires < now) throw invalid();
    const row = this.db.prepare('SELECT id, email, password_hash, locale FROM users WHERE id = ?').get(userId) as
      | { id: string; email: string; password_hash: string; locale: string } | undefined;
    if (!row) throw invalid();
    const want = Buffer.from(this.resetSignature(row.id, expires, row.password_hash));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw invalid();
    const { password } = validateCredentials(row.email, passwordIn);
    await this.setPassword(row.id, password, 'password_reset');
    return { user: { id: row.id, email: row.email, locale: toLocale(row.locale) }, token: await this.startSession(row.id) };
  }

  /** Changes the password of a signed-in user. Every other session is signed out. */
  async changePassword(userId: string, currentIn: unknown, nextIn: unknown): Promise<{ user: User; token: string }> {
    const user = await this.checkPassword(userId, currentIn);
    const { password } = validateCredentials(user.email, nextIn);
    await this.setPassword(userId, password, 'password_changed');
    return { user, token: await this.startSession(userId) };
  }

  /** Confirms the password of a signed-in user before a sensitive action. */
  async checkPassword(userId: string, passwordIn: unknown): Promise<User> {
    const row = this.db.prepare('SELECT id, email, password_hash, locale FROM users WHERE id = ?').get(userId) as
      | { id: string; email: string; password_hash: string; locale: string } | undefined;
    if (!row || typeof passwordIn !== 'string' || !(await verifyPassword(passwordIn, row.password_hash))) throw new HttpError(400, 'wrong_password');
    return { id: row.id, email: row.email, locale: toLocale(row.locale) };
  }

  private async setPassword(userId: string, password: string, action: string): Promise<void> {
    const hash = await hashPassword(password);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId);
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    this.db.prepare('INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, ?, ?)').run(newId(), userId, action, nowIso());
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
