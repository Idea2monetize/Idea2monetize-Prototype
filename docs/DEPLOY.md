# Putting Nexora online

Status (2026-12-01): the app is **prepared** for hosting, but has **not been deployed** yet. The `Dockerfile` has not been built here (Docker is not installed on the development machine). Production mode itself (`NODE_ENV=production`) was started and checked locally.

## What the host must offer
- **Runs a Docker image** (the `Dockerfile` in this folder), or Node.js 22.18 or newer.
- **A persistent disk** mounted at `/data`. The database is one SQLite file (`/data/nexora.db`). Without a persistent disk, every restart deletes all accounts and ideas.
- **HTTPS** on your domain (almost every host does this for you).
- **Always running.** The weekly market watch runs inside the app. Hosts that put idle apps to sleep delay the summaries until the next request wakes the app; choose a plan that keeps it running.
- **One instance only.** Rate limits and running analyses live in the process memory, and SQLite is a single file. Two copies of the app would not share them. One small instance is plenty for the first hundreds of users.

Typical options are a container host with volumes (for example Fly.io, Railway or Render) or a small virtual server (for example Hetzner or DigitalOcean). Prices change; check each one's current price page. Expect roughly $5–10 per month at the start, plus the AI cost per analysis.

## Settings on the host (environment variables)
| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (already set in the Dockerfile) |
| `APP_URL` | `https://your-domain.com` |
| `APP_SECRET` | 64 random characters: `openssl rand -hex 32`. Keep it secret; never change it without reason (it invalidates open reset links) |
| `TRUST_PROXY` | `1` (the host's proxy sends the visitor's IP in `X-Forwarded-For`) |
| `MAIL_PROVIDER` | `resend` |
| `RESEND_API_KEY` | from resend.com (free tier exists; check current limits) |
| `MAIL_FROM` | `Nexora <no-reply@your-domain.com>`, on a domain verified at Resend |
| `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `AI_MODEL` | as in `.env.example`, only after `npm run ai:check` and `npm run sample-run` have passed locally |
| `AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK` | so costs are tracked (see `.env.example`) |
| `WATCH_CHECK_MINUTES` | optional; how often the app looks for weekly market watches that are due (default 60) |

Secrets go into the host's secret settings, never into git.

The app refuses to start in production when `APP_SECRET` is missing or when `MAIL_PROVIDER` is still `log`, so a half-configured server fails loudly instead of quietly.

## Checklist before inviting people
1. `npm test` passes.
2. The real AI checks passed locally (`docs/STATUS.md`, "How to do the first real check").
3. Deployed; `https://your-domain.com/api/v1/health` answers `{"ok":true,...}`.
4. Register, analyse one idea, use "Forgot password?" and receive the email, download your data, delete the test account.
5. Set a spending limit in the Anthropic console. `GLOBAL_DAILY_TOKEN_LIMIT` caps tokens per day inside the app as a second guard.
6. Backups: copy `/data/nexora.db` daily (many hosts offer volume snapshots). While the app runs, copy with `sqlite3 /data/nexora.db ".backup /data/backup.db"` rather than a plain file copy.
7. A short privacy notice that says what is stored (email, ideas, analyses, notes, investor-grill answers, the Pro waiting list, and emails that landing-page visitors leave for the founder), that ideas are sent to the AI provider for analysis, and that users can download or delete everything under **Account**. Have it checked for KVKK / GDPR before a public launch.

## Usage numbers
On the server (or on a copy of the database): `npm run stats`. It prints sign-ups, the funnel (idea → analysis → checks → evidence → update), landing pages, market watch and next-steps use, how many people came back 7 and 30 days after signing up, failed analyses and the AI cost this month. It only counts; it never prints emails or idea text.
