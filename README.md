# Idea Platform: working prototype

Submit a business idea, run an AI analysis, read structured results, and keep everything in a private workspace.
English by default, Turkish supported. One modular monolith, no external dependencies.

## Run it

Requirements: **Node.js 22.18 or newer** (developed and tested on 22.23.4). Nothing to install.

```bash
cp .env.example .env     # optional; defaults work
npm start                # then open http://localhost:3000
```

With the default `AI_PROVIDER=mock` the whole flow works offline. The mock returns **generic sample text, not a real analysis**; the UI says so on every mock result.

### Use a real AI provider
Edit `.env`:
```
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=...        # stays on the server; the browser never sees it
AI_MODEL=<model name from your provider console>
# optional: AI_MODEL_LIGHT / AI_MODEL_STANDARD / AI_MODEL_STRONG, and price variables (see .env.example)
```
Then run the safe first check: `npm run ai:check` (sends nothing) and `npm run ai:check -- --yes --test-truncation` (sends up to 2 tiny requests).
The Anthropic adapter is unit-tested with a fake HTTP client only. **It has not been run against the live API yet**; see `docs/STATUS.md`.

## Tests
```bash
npm test                     # 31 unit and API tests, no network needed, never calls a real AI provider
node tests/e2e/smoke.cjs     # optional browser test (needs Playwright; see the file header)
```

## Layout
```
src/
  app.ts                composition root: the only place modules are wired together
  server.ts             starts the HTTP server
  config.ts             environment-based settings and provisional limits
  db/                   SQLite (node:sqlite) + migrations; portable SQL
  http/                 router, security headers, rate limiting, static files
  modules/
    identity/           sign-up, sign-in, sessions (prototype; to be replaced by managed auth)
    ideas/              create, read, update, delete ideas (always scoped to the owner)
    analysis/           prompt, result schema + validation, job runner
    ai/                 gateway + provider adapters (mock, anthropic): the only code that talks to AI
    usage/              monthly credits, global token limit, usage log
    i18n/               supported languages
public/                 the web UI (plain JavaScript) and translation files (locales/*.json)
tests/                  node:test suites
docs/                   SPEC.md (product), DECISIONS.md, STATUS.md: the source of truth
scripts/ai-check.ts     safe check of a real AI provider (see docs/STATUS.md)
```

## API (v1, JSON): the same one a mobile app will use
`POST /api/v1/auth/register|login|logout` · `GET /session` · `GET|PATCH /me` · `GET|POST /ideas` · `GET|PUT|DELETE /ideas/:id` ·
`POST /ideas/:id/analyses` (returns 202, the analysis runs in the background) · `GET /ideas/:id/analyses` · `GET /analyses/:id` · `GET /usage` · `GET /health`

Auth: HttpOnly cookie for the web UI, or `Authorization: Bearer <token>` for other clients.

## Add a language
Copy `public/locales/en.json` to `<code>.json`, translate it, and add the code to `SUPPORTED_LOCALES` (`src/modules/i18n/index.ts`) and `LOCALES` (`public/app.js`). A test fails if any language is missing a key.
