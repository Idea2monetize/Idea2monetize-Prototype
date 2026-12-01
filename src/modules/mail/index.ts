/**
 * Outgoing email. Two senders:
 * - "log" (default): prints the email to the server console. For local use only; nothing is sent.
 * - "resend": sends through the Resend HTTP API (needs RESEND_API_KEY and a verified MAIL_FROM domain).
 * Another provider is one more function here; callers only see send().
 */
export interface Mail { to: string; subject: string; text: string }
export interface Mailer { name: string; send(mail: Mail): Promise<void> }

export function createLogMailer(print: (s: string) => void = console.log): Mailer {
  return {
    name: 'log',
    async send(m) {
      print(`\n----- email (MAIL_PROVIDER=log, not sent) -----\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n-----------------------------------------------\n`);
    },
  };
}

export function createResendMailer(opts: { apiKey: string; from: string; fetchFn?: typeof fetch }): Mailer {
  if (!opts.apiKey) throw new Error('MAIL_PROVIDER=resend needs RESEND_API_KEY');
  if (!opts.from) throw new Error('MAIL_PROVIDER=resend needs MAIL_FROM, for example "Nexora <no-reply@your-domain.com>"');
  const f = opts.fetchFn ?? fetch;
  return {
    name: 'resend',
    async send(m) {
      const res = await f('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: opts.from, to: [m.to], subject: m.subject, text: m.text }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`mail_failed_${res.status}`);
    },
  };
}
