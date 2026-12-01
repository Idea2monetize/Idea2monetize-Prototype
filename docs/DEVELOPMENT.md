# Nexora: developer guide

Submit a business idea, get an AI analysis backed by web research with links to its sources, and keep everything in a private workspace.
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
AI_MODEL=claude-opus-5-5
# optional: AI_MODEL_LIGHT / AI_MODEL_STANDARD / AI_MODEL_STRONG, and price variables (see .env.example)
```
Then, in this order:
1. `npm run ai:check` shows the plan and sends nothing.
2. `npm run ai:check -- --yes --test-truncation --test-search` sends 3 tiny requests (a few cents).
3. `npm run sample-run -- --yes` runs 8 sample ideas (5 English, 3 Turkish) through the full flow and prints time, tokens, cost and sources per idea. Expect roughly $0.30 to $0.60 per idea with `claude-opus-5-5`; try `-- --limit=1` first. Read the saved results in `data/samples/`.

The Anthropic adapter is unit-tested with a fake HTTP client only. **It has not been run against the live API yet**; see `docs/STATUS.md`.

### How an analysis works
1. **Research** (web search, up to `RESEARCH_MAX_SEARCHES` searches): finds competitors, customer evidence, trends and regulations. The pages come from the search API itself, never from text the model wrote.
2. **Analysis** (structured output: the answer is constrained to a JSON schema and validated again by code). Each claim may cite source ids. **Code** labels a claim *Sourced* only if it cites a page the research really returned; everything else is *Assumed*. Confidence is computed by code and is at most *Medium* without founder-verified evidence.
If research fails, the analysis still runs without sources. Turn research off with `RESEARCH_ENABLED=0`.

### After the analysis: validation
Each analysis ends with the riskiest questions, each with a way to test it (who to ask, how many) and an interview script. In the idea's workspace they become a checklist: record what you learned, mark whether it supports or contradicts the idea, then **Update my analysis**. Claims backed by your own evidence become *Verified* and the scores show what changed. One update per idea per month is free.

**Survey link**: any check can become a public link (questions pre-filled from the interview script, editable). People answer on their phone without an account, anonymously; answers appear under the check and count as evidence for the update. Copy the link or share it on WhatsApp; close it any time.

**Landing-page test**: a check with the method "landing page" (or **+ Landing-page test** under the checklist) gets a one-page site at `#/l/<token>`. Visits and presses of the button are counted (not your own); after pressing, visitors learn the product is not ready yet and can leave an email after ticking a consent box. The numbers (never the emails) count as evidence for the update.

### Next steps and market watch
**First-customers plan**: in the idea workspace, one free plan per finished analysis (AI task `customer-plan`). **Costs and profit**: the founder's guesses, saved per idea; the projection is computed by `public/calc.js`. **Weekly market watch**: one idea per account; the first summary comes right away, then weekly (AI task `market-watch`, one web-search call). The server checks for due watches every `WATCH_CHECK_MINUTES` (default 60); the summary is also emailed.

### Stress-test, idea battle and pricing
**Investor grill** (`#/grill/<id>`, AI task `grill`): 5 questions from a sceptical investor, each answer rated 1-5, then a scorecard; the score is computed by code. **Pivot explorer** (AI task `pivots`, background job): 3-4 changed versions of an analysed idea with quick scores; one can be turned into a new idea. Both use one monthly credit, shared with analyses. **Idea battle** (`#/battle`): compares 2-3 analysed ideas without AI. **Pricing** (`#/pricing`): "Get Pro" only joins a waiting list (`pro_interest`); there are no payments yet. The planned Pro price is `PRO_PRICE` in `public/app.js`.

### Accounts
**Forgot password?** on the sign-in page emails a link that works once, for 60 minutes. Locally (`MAIL_PROVIDER=log`) the email is printed in the terminal where `npm start` runs instead of being sent. Under **Account**: change password, download all your data (JSON), delete the account with everything in it.

### Usage numbers
`npm run stats` prints sign-ups, the funnel (idea → analysis → checks → evidence → update), how many people came back after 7 and 30 days, failures and the AI cost this month. Counts only; no emails or idea text.

### Going online
See [docs/DEPLOY.md](DEPLOY.md): a `Dockerfile`, the settings a server needs, and a checklist before inviting people.

## Tests
```bash
npm test                     # 74 unit and API tests, no network needed, never calls a real AI provider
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
    identity/           sign-up, sign-in, sessions, password reset and change (prototype; to be replaced by managed auth)
    account/            download all of a user's data, delete the account
    mail/               outgoing email: "log" (prints, local) or "resend"
    validation/         checks, evidence, survey links and landing pages (the validation tracker)
    watch/              weekly market watch (scheduled web search + email)
    nextsteps/          first-customers plan and the saved calculator numbers
    grill/              investor grill (practice questions, ratings, scorecard)
    pivots/             pivot explorer (other versions of an idea with quick scores)
    pricing/            "Get Pro" waiting list (no payments)
    sharing/            read-only report links
    ideas/              create, read, update, delete ideas (always scoped to the owner)
    analysis/           prompt, result schema + validation, job runner
    ai/                 gateway + provider adapters (mock, anthropic): the only code that talks to AI
    usage/              monthly credits, global token limit, usage log
    i18n/               supported languages
public/                 the web UI (plain JavaScript), calc.js (cost/profit math, shared with the tests), icons.js (Lucide icons, ISC),
                        fonts/ (Inter, OFL) and translation files (locales/*.json)
tests/                  node:test suites
docs/                   SPEC.md (product), DECISIONS.md, STATUS.md: the source of truth
scripts/ai-check.ts     safe check of a real AI provider (see docs/STATUS.md)
scripts/sample-run.ts   Phase 1b measurement: sample ideas through the real flow
scripts/stats.ts        usage numbers (read-only)
Dockerfile              container image for hosting (DEPLOY.md)
```

## API (v1, JSON): the same one a mobile app will use
`POST /api/v1/auth/register|login|logout|forgot|reset` · `GET /session` · `GET|PATCH /me` · `POST /me/password` · `GET /me/export` · `POST /me/delete` · `GET|POST /ideas` · `GET|PUT|DELETE /ideas/:id` ·
`GET|POST|DELETE /analyses/:id/share` · `GET|POST|PATCH /checks/:id/survey` · `GET|POST|PATCH /checks/:id/landing` · `GET|POST|PATCH|DELETE /ideas/:id/watch` · `GET|POST /ideas/:id/customer-plan` · `GET|PUT /ideas/:id/numbers` · `GET|POST /ideas/:id/grill` · `GET /grill/:id` · `POST /grill/:id/answers` · `GET|POST /ideas/:id/pivots` · `GET|POST|DELETE /pro-interest` ·
public: `GET /public/reports/:token`, `GET /public/surveys/:token`, `POST /public/surveys/:token/responses`, `GET /public/landing/:token`, `POST /public/landing/:token/click|signups` ·
`POST /ideas/:id/analyses` (returns 202, the analysis runs in the background) · `GET /ideas/:id/analyses` · `GET /analyses/:id` · `GET /usage` · `GET /health`

Auth: HttpOnly cookie for the web UI, or `Authorization: Bearer <token>` for other clients.

## Add a language
Copy `public/locales/en.json` to `<code>.json`, translate it, and add the code to `SUPPORTED_LOCALES` (`src/modules/i18n/index.ts`) and `LOCALES` (`public/app.js`). A test fails if any language is missing a key.
