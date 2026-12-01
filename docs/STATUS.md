# Status

Last updated: 2026-12-01 (accounts, usage numbers and hosting preparation; still before the first live AI run and not deployed). Words are defined in [README.md](README.md).

## Phase 1 checklist
| Step | State |
|---|---|
| 1a. `ai:check`, truncated-output handling, configurable models, tests | **Implemented and tested** with the mock provider and fake HTTP clients. **Not yet run against the real API** (needs the founder's approval and key) |
| 1a+. Structured output (JSON schema), refusal handling and fallback, web research with sources, `Origin: null` fix | **Implemented and tested** with the mock provider and fake HTTP clients. **Not yet run against the real API** |
| 1b. Cost and quality measurement on sample ideas (English and Turkish) | Tool implemented (`npm run sample-run`), tested with the mock. **Not yet run** (needs the founder's key and approval) |
| 1c. Retry for temporary provider errors; tier use beyond `analysis` | Not implemented |
| 1d. Cleanup (committed screenshots, expired sessions), module-boundary test | Not implemented (account deletion done 2026-12-01) |

## Product status against the spec
| Area | State | Notes |
|---|---|---|
| Idea create, edit, delete, private workspace, history | Implemented, **tested** | Automated API tests and a browser test |
| Idea analysis (six dimensions, SWOT, risks, uncertainties, questions, code-derived confidence) | Implemented, **tested with the mock only** | Real AI quality unknown |
| Web research step (web search, sources) | Implemented, **tested with the mock and a fake HTTP client** | Real search quality, cost and speed unknown. If it fails, the analysis runs without sources |
| Sourced / assumed labels | Implemented, **tested** | "Sourced" = cites a page the search returned (checked by code). A source is not proof: nobody checks that the page really supports the claim. "Verified" is reserved for founder-confirmed evidence and is never set yet |
| Financial assumptions in analysis | Not implemented | Figures allowed only when a cited source states them |
| AI gateway: validation, failure handling, credit reservation and refund, token and cost logging, output limits, prompt version | Implemented, **tested with mock and fake providers** | |
| Anthropic adapter | Partially implemented | Structured output (`output_config.format`), effort, web search (`web_search_20260209`), `pause_turn` continuation, refusal mapping and `fallbacks: "default"` tested against a fake HTTP client only |
| Model tiers and per-tier prices | Implemented, **tested** | Only the `standard` tier is used by any task |
| Truncated-output handling | Implemented, **tested** (mock and fake provider) | Mapping of the provider's `max_tokens` stop reason is **unverified against the live API**. The output cap is now 16000 because the model's thinking counts toward it |
| Refusals | Implemented, **tested** (fake provider) | A declined request fails as `refused`, no retry, credit refunded. On current models the API first retries on its recommended fallback model |
| English and Turkish interface and analysis language | Implemented, **tested** | Real AI output quality in Turkish untested |
| Authentication, user isolation | Implemented, **tested** | No email verification |
| Password reset, password change | Implemented, **tested** (API tests and a Chrome run with the log mailer) | Real email delivery (Resend) tested against a fake HTTP client only; needs a verified sending domain |
| Account deletion, data download | Implemented, **tested** (API tests and a Chrome run) | |
| Survey link (public answer page, anonymous answers, answers as evidence) | Implemented, **tested** (API tests and a Chrome run: desktop founder, phone respondent) | How the real model weighs survey answers is unverified |
| Shared report links (read-only, counts-only validation progress, view count, turn off) | Implemented, **tested** (API tests and a Chrome run: owner desktop, visitor desktop and phone) | |
| Design system v2: Inter font, Lucide icons, sidebar app layout, page headers with breadcrumbs, icon section headings, skeleton loading | Implemented, **tested** (Chrome tour of every signed-in page on desktop 1440px and phone 390px, including the phone menu; no console errors, no sideways scroll) | |
| Investor grill, pivot explorer, idea battle, pricing page with "Get Pro" waiting list; credits shared by analyses, grills and pivots (migration 6) | Implemented, **tested** with the offline stand-in (API tests; Chrome runs on desktop and phone: grill round to scorecard, pivots to a new idea, battle with tooltip and table, waiting list) | Real AI quality of grill questions and pivots unverified; Pro price is a placeholder |
| Home page: animated example analysis in the hero (marked "Example"; still picture with reduced motion), big-number strip, "How it works" with small app pictures, sections fade in on scroll | Implemented, **tested** (Chrome run: desktop and phone, reduced-motion check, no sideways scroll, no console errors) | |
| Report page redesign (summary card with average and evidence mix, section menu, score tiles, coloured SWOT, risk cards sorted by level, numbered questions); same layout on shared links | Implemented, **tested** (Chrome run: owner and shared view, desktop and phone, no sideways scroll, no console errors) | |
| Dashboard and idea page redesign (summary tiles, idea cards with verdict, scores and a "Next:" hint; step bar and latest-analysis card on the idea page) | Implemented, **tested** (API test for the list data; Chrome run: desktop and phone, no sideways scroll) | |
| Home page reachable when signed in ("Home" in the top bar and the logo; its buttons lead to New idea and the dashboard) | Implemented, **tested** (Chrome run: desktop and phone) | |
| Landing-page test (public one-page site, visit and button counts, emails with consent, numbers as evidence) | Implemented, **tested** (API tests and a Chrome run: owner desktop, visitor desktop and phone) | How the real model weighs the numbers is unverified |
| Weekly market watch (one idea per account, page + email) | Implemented, **tested with the mock** | Real search quality and cost per run unknown; the email goes out only with a real mailer (`resend`) |
| First-customers plan (free, one per analysis) | Implemented, **tested with the mock** | Real plan quality unknown |
| Cost/profit calculator | Implemented, **tested** (math unit tests and a Chrome run) | |
| Usage numbers (`npm run stats`) | Implemented, **tested** | Retention counts start from 2026-12-01 (daily activity rows did not exist before) |
| Hosting | **Prepared, not deployed** | `Dockerfile` not built (no Docker on the development machine); production mode checked locally. Provider not chosen |
| Business-level isolation | Partially implemented | Ideas and analyses are isolated between users; there is no "business" entity yet |
| Dashboard | Partially implemented | Ideas and usage only |
| Validation tracker (checks, interview scripts, evidence notes, outcomes, progress) | Implemented, **tested** (API tests and a Chrome run with the mock) | Real quality of the AI's actions and scripts unknown |
| Evidence update (re-analysis with evidence, Verified claims, score changes, free monthly update) | Implemented, **tested with the mock** | Whether the real model uses evidence well is unverified |
| Roadmap, automation, advisor, memory, proactive AI, notifications | Not implemented | Phases 2 to 4 |
| Payments, subscriptions | Not implemented | Intentionally postponed |

## Automated checks (run on 2026-11-20 in the build environment)
- 2026-12-01 (investor grill, pivots, idea battle, pricing): `npm test` **74 of 74 passed** (one new test checks the page script for syntax errors); type-check passed; Chrome runs on a separate test server (port 3001, own database, higher request limit) passed twice on desktop and phone with no console errors and no sideways scroll. Fixed during the run: equal-score dots overlapped, the grill button stayed enabled after the last credit was used, a slow page could draw over the next page, the empty chart tooltip was always visible. Migration 6 applied to the local development database (backup taken first). The normal request limit (120 per minute per address) was hit by fast automated runs, as intended.
- 2026-12-01 (redesign of the dashboard and idea page): `npm test` **66 of 66 passed**; type-check passed; in Chrome on desktop and phone: empty dashboard, dashboard with an analysed and an unanalysed idea, idea page with and without an analysis; no sideways scroll, no console errors; the earlier landing-page/plan/calculator/watch journey re-run and passed.
- 2026-12-01 (landing page, market watch, next steps): `npm test` **65 of 65 passed**; type-check passed; in Chrome: landing-page test made from the checklist, visitor on desktop and phone, consent required, email received, counts shown to the owner; first-customers plan; calculator saved and reloaded with chart tooltip; market watch turned on with a first summary. Phone width has no sideways scroll (the top bar and the outcome buttons were also fixed for phones). Migration 5 applied to the local development database (backup taken first).
- 2026-12-01 (shared reports): `npm test` **57 of 57 passed**; type-check passed; in Chrome: share panel, create and copy link, visitor view on desktop and phone without notes or email, counts-only progress, view count, turn off. Migration 4 applied to the local development database (backup taken first).
- 2026-12-01 (survey link): `npm test` **56 of 56 passed**; type-check passed; in Chrome: create link with pre-filled questions, copy, WhatsApp link, three anonymous answers from a phone, empty form refused, answers grouped under the check, close and reopen, update the analysis with the answers, unknown link. Migration 3 applied to the local development database (backup taken first).
- 2026-12-01 (accounts and hosting preparation): `npm test` **55 of 55 passed**; type-check passed; in Chrome: change password, data download, forgot → emailed link → reset → signed in, used link refused, delete account, Turkish at phone width; the validation journey re-run with no console errors. Production mode refused to start without `APP_SECRET` and with the log mailer, and set `Secure` cookies.
- 2026-11-30 (validation tracker): `npm test` **47 of 47 passed**; type-check passed; the full journey (analyse → checklist → evidence → outcome → update → score changes → dashboard progress) passed in Chrome with no console errors. Migration 2 was applied to the local development database (backup taken first).
- 2026-11-30: `npm test` **41 of 41 passed**; type-check passed. New tests cover structured output, effort and fallback request shape, web search source extraction (URLs only from API blocks, never from model text; non-http URLs dropped), `pause_turn` continuation, refusals, sourced labelling (unknown source ids dropped), confidence cap, research failure, search cost, `Origin: null` → 403. The browser smoke test was **not** re-run (Playwright not installed here); the UI changes (source links, labels) were not checked in a browser.
- 2026-11-20: `npm test`: **31 of 31 passed**. Covers authentication, user isolation, idea CRUD, the full analysis flow with the mock, Turkish output, monthly credits, the one-running-analysis guard, credit refunds, invalid-output retry, **truncated output**, **model tier routing and fallback**, **per-tier cost estimates**, global limit, request-origin check, rate limit, static serving and path traversal, translation parity and key coverage, result validation, the Anthropic adapter (fake HTTP), configuration, and **`ai:check`** (no request without `--yes`, exact requests with it, key never printed, failure hints).
- Type-check (`tsc --noEmit`, including `scripts/`): passed.
- Browser smoke test (`node tests/e2e/smoke.cjs`, Playwright): passed (full flow in English and Turkish, no console or CSP errors).

## Not verified
- **Anything against the real Anthropic API**: headers, request shape, structured output, web search, fallbacks, model names, the `stop_reason` values, real token counts.
- Whether the output caps (16000 analysis, 8000 research) are enough for a real analysis in English and in Turkish.
- Whether the model cites sources correctly (a cited page may not really support the claim).
- Whether 500,000 tokens per day (`GLOBAL_DAILY_TOKEN_LIMIT`) is sensible now that research reads web pages.
- Real cost, speed and quality of analyses.
- Behaviour under real load; PostgreSQL; deployment.
- The market watch's weekly timing on a real server (it runs inside the app process; a restart simply checks again), and its real cost per run.

## How to do the first real check (founder runs this; it costs a few cents at most)
1. In `.env` set `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=...`, `AI_MODEL=<model name from your console>`. Optionally add the price variables for cost estimates.
2. `npm run ai:check` shows the plan and **sends nothing**.
3. `npm run ai:check -- --yes --test-truncation --test-search` sends 3 tiny requests (limits 1024, 8 and 2048 output tokens; 1 web search) and reports PASS or FAIL per check.
4. Optional: `-- --tier=all` to also test other tier models if you have set them.
5. Phase 1b: `npm run sample-run -- --yes --limit=1`, then without `--limit` for all 8 sample ideas. Read the JSON files it saves in `data/samples/`.
6. Send the output back. Never paste the key.
