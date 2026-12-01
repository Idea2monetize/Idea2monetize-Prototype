# Decisions

Current decisions, with reasons. Edit here when a decision changes and say what it replaces. See [README.md](README.md) for precedence.

## Governance
| # | Decision | Date |
|---|---|---|
| G1 | `docs/` is the single source of truth. The Word PRD is archived vision background and loses any conflict. | 2026-11-20 |
| G2 | Database migrations and changes to the business entity are proposed to the founder and approved before they are made. | 2026-11-20 |
| G3 | No real AI request is made, and no API cost incurred, without the founder's explicit approval. Only the founder runs real requests. | 2026-11-20 |
| G4 | Work proceeds one small phase at a time. Phase 1b and Phase 2 have not been started. | 2026-11-20 |

## Founder decisions still in force (from the earlier PRD work)
Smaller MVP scope; English default with Turkish at launch; solo developer; no fixed budget yet (costs estimated before services are recommended); separate API only if there is a clear long-term benefit; managed authentication preferred if migration stays possible; one credit per new full analysis with a separate limited allowance for minor refinements. (The refinement allowance is not built yet.)

## Technical choices
| # | Choice | Why | Revisit when |
|---|---|---|---|
| P1 | TypeScript on Node 22 with **zero dependencies** (native TypeScript, `node:sqlite`) | Smallest thing one person can run; verifiable in the offline build environment | Before production: `node:sqlite` is still experimental |
| P2 | SQLite behind plain SQL | Zero setup; portable queries | When moving to PostgreSQL |
| P3 | Single process; analyses run in an in-process job runner with state in the database | No worker to operate | Scheduled and long jobs (Phases 2 to 4) |
| P4 | JSON API under `/api/v1`; the web UI is one client; cookie or Bearer auth | Mobile can reuse the API | Mobile phase |
| P5 | Local email and password auth (scrypt, server-side sessions) in `modules/identity` | Needed for private workspaces. **Temporary**: managed authentication is preferred | Before any external user |
| P6 | AI gateway with adapters (`mock`, `anthropic`); Anthropic is the first real provider | Keys server-side; provider swap is a new adapter | Additional providers |
| P7 | One credit = one new full analysis; calendar month (UTC); default 3 (not final) | Founder's example value | Real cost data |
| P8 | A failed analysis returns its credit | Failures are on our side | Credit ledger (Phase 2) |
| P9 | One running analysis per user; per-analysis output-token cap; global daily token limit; request rate limits | Cost-control foundations | Real cost data |
| P10 | One AI call returns a validated JSON structure | Smallest end-to-end flow | When research and citation checks are added |
| P11 | ~~No web research yet, so every claim is "Assumed"~~ Replaced by P23 (2026-11-30) | | |
| P12 | Without research the prompt forbids statistics and financial figures. With research, a figure is allowed only when a cited source states it. Unsourced figures get a visible warning | No fabricated numbers | Finance engine |
| P13 | An analysis stores a snapshot of the idea as analysed | Later edits do not rewrite history | n/a |
| P14 | Deleting an idea is a soft delete | History kept; hidden from the user | Data-deletion policy |

## Phase 1a decisions (new)
| # | Choice | Why |
|---|---|---|
| P15 | **Model tiers**: `AI_MODEL_LIGHT`, `AI_MODEL_STANDARD`, `AI_MODEL_STRONG`; each falls back to `AI_MODEL`; if nothing is set the provider's own default model is used. Which tier a task uses is a table in code (`TASK_TIERS`); today only `analysis` exists and runs on **standard**. | Lets cheaper models handle simple tasks later without changing callers. Only one tier is used today. |
| P16 | **Prices per tier**: `AI_PRICE_{INPUT,OUTPUT}_PER_MTOK[_<TIER>]`. If either price is missing the cost is stored as unknown (`NULL`), never guessed. | Honest cost tracking. |
| P17 | **Truncated output**: when the provider says the answer hit the output-token limit, the analysis **fails with `output_truncated`, is not retried, the credit is refunded, and the real token usage is recorded** (usage outcome `truncated`). | A cut-off JSON cannot be trusted or repaired. Retrying with the same limit is pointless, and retrying with a larger one is a cost decision to make with real data (Phase 1b). |
| P18 | `npm run ai:check`: with a real provider it **sends nothing unless `--yes` is given**; requests are tiny (at most 64 output tokens; 8 for the truncation test). It calls the provider directly, writes nothing to the database and is never given the API key to print. | Safe first contact with a real provider; implements G3. |
| P19 | The mock provider now stops at the output-token limit and reports it, like a real model. | Lets truncation be tested end to end without cost. |
| P20 | **No database change was made in Phase 1a.** The `usage_events.outcome` column is plain text, so the new `truncated` value needed no migration. | Rule G2. |

## Decisions of 2026-11-30 (structured output and research)
| # | Choice | Why |
|---|---|---|
| P21 | **Structured output**: the analysis request sends the result JSON schema as `output_config.format`, so the provider must answer in that shape. Code still validates and clamps everything (`validateAnalysis`). | Fewer `invalid_output` failures and retries. The schema cannot express lengths or ranges, so validation stays. |
| P22 | **Research is a separate first request** (web search tool, at most `RESEARCH_MAX_SEARCHES`, default 5), then the structured analysis. | The API does not allow citations together with structured output, and web search always returns citations. Two calls keep both. |
| P23 | **Labels**: a claim is **Sourced** only if it cites the id of a page the search API really returned (code drops unknown ids; URLs written by the model are never sources). Otherwise **Assumed**. **Verified** stays reserved for founder-confirmed evidence. Confidence: Medium when at least half the claims are sourced, else Low; High only with verified evidence. | A web page supports a claim; it does not prove it. |
| P24 | **A failed research step does not fail the analysis**: it runs without sources and the UI says so. Exception: the global capacity limit. | The user still gets value; the credit is charged because an analysis was delivered. |
| P25 | **Refusals**: `stop_reason: "refusal"` fails the analysis as `refused`, no retry, credit refunded. Current models send `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) so the API first retries a decline on its recommended model. | A benign idea flagged by mistake should not become an error for the user. |
| P26 | **Thinking and effort**: current models always think, and thinking counts toward the output cap, so the analysis cap is 16000 (was 4000) and research 8000. `AI_EFFORT` (default `medium`) controls thinking depth. | Avoid truncated answers. To be tuned with `sample-run` data. |
| P27 | **Web search cost** (`AI_PRICE_PER_WEB_SEARCH`, default $0.01) is added to `cost_estimate`. Searches have no column of their own. | No database migration (G2). |
| P28 | The adapter keeps plain `fetch` instead of the official Anthropic SDK. | P1 (zero dependencies). Revisit together with P1 before production. |
| P29 | `npm run sample-run` (Phase 1b tool): runs 8 sample ideas (5 English, 3 Turkish) in an in-memory database; sends nothing without `--yes`. | Measure real cost, speed and quality before choosing models and limits. |
| P30 | **Low-effort start** (2026-11-30): a description of 15 characters is enough (was 30); the title is made from the first sentence when left empty; other fields are optional and folded away; one button saves and starts the analysis; an idea typed on the home page is kept in the browser tab (sessionStorage) through sign-up and pre-filled. | Most visitors will not fill in a long form. The analysis states its uncertainty when the input is thin. |
| P31 | **Validation tracker** (2026-11-30, migration 2 approved by the founder): new tables `checks` and `evidence`; no existing table changed. Each analysis now returns its questions to validate with a method, a concrete action and an interview script (no extra AI call). The founder turns them into checks, records what they learned and marks the outcome (supports / contradicts / mixed). | Gives people a reason to come back after the first analysis. |
| P32 | **Evidence update**: "Update my analysis" runs a new analysis with the founder's evidence (E1, E2...) and the previous analysis as input, **without a new web search** (the previous sources are reused). A claim is **Verified** only if it cites an evidence id that exists (checked by code). Confidence can reach High only with mostly verified claims. | Cheap, and the first label that rests on the founder's own facts. |
| P33 | **Credits**: one free evidence update per idea per calendar month (founder decision 2026-11-30), even when the monthly credits are used up; further updates cost a normal credit; a failed update does not use the free one. Stored as `evidenceUpdate` inside `analyses.idea_snapshot` (JSON) instead of a new column (G2). | Rewards doing the validation work while keeping AI cost bounded. |

## Decisions of 2026-12-01 (getting ready for real users)
| # | Choice | Why |
|---|---|---|
| P34 | **No database change** for any of the items below (G2). | Everything fits the existing tables. |
| P35 | **Password reset without a token table**: the emailed link carries the user id, an expiry (60 minutes) and an HMAC signed with `APP_SECRET` over those plus the current password hash. Changing the password makes the link invalid, so it works once. Same `204` answer whether or not the email has an account; the email is sent without waiting so timing does not reveal it either. Limits: 5 requests per minute per IP, 3 emails per address per hour. A reset or password change signs out every session. | Secure one-time links with no migration. |
| P36 | **Email**: `MAIL_PROVIDER=log` prints emails in the server console (local only); `resend` sends through the Resend HTTP API with plain `fetch` (P1). Production refuses to start with `log`. | Smallest working setup; another provider is one function. The provider choice is provisional. |
| P37 | **Account deletion** (Account page, password required, refused while an analysis runs) permanently deletes the user and, by cascade, sessions, ideas (including soft-deleted ones, P14), analyses, checks and evidence; the user's activity rows are deleted. **AI usage rows are kept for cost accounting with `user_id` replaced by `deleted`.** **Data download**: one JSON file with the account, ideas, analyses, checks, evidence and activity (no password hash or session tokens). | KVKK / GDPR rights of access and erasure, required before real people sign up. |
| P38 | **Usage numbers** (`npm run stats`, read-only): counts from the existing tables. To measure returning users, an authenticated request writes one `active` row per user per UTC day into `audit_log`. | Shows whether the validation tracker brings people back. No analytics service, no tracking of visitors who are not signed in. |
| P39 | **Production mode** (`NODE_ENV=production`): requires `APP_SECRET` (32+ characters) and a real mailer; cookies are `Secure` by default. `TRUST_PROXY=1` takes the client IP from the last `X-Forwarded-For` entry (the one the host's proxy adds), so rate limits work behind a proxy. `Dockerfile` (Node 24, database on a volume at `/data`). Hosting provider: **not chosen** (founder decision; see `docs/DEPLOY.md`). | A half-configured server should fail loudly. |

## Decisions of 2026-12-01 (survey link)
| # | Choice | Why |
|---|---|---|
| P40 | **Shareable survey link** (migration 3 approved by the founder): new tables `surveys` (one per check) and `survey_responses`; no existing table changed. Questions are copied from the check's interview script and can be edited before the link is created (up to 8). The public page `#/s/<token>` (random 16-character token) shows only the questions and an optional note from the founder, never the idea or the founder. | Validation without the effort of interviews; every answer is also a visit to Nexora ("Made with Nexora"). |
| P41 | **Respondents are anonymous** (founder decision): no name, email or other personal data is asked; the page asks people not to write any. | Simpler privacy (KVKK / GDPR) and more honest answers. A contact field can be added later with consent text. |
| P42 | **Spam limits**: hidden trap field (bots are told it worked, nothing is stored), 20 answers per minute per IP on the endpoint, 20 answers per survey per IP per hour (a class on school Wi-Fi shares one address), 300 answers per survey, 1000 characters per answer, at least one answer. The founder can close and reopen the link. Deleting the idea hides the page; deleting the account deletes the answers. | Enough to stop casual abuse without blocking real groups. |
| P43 | **Survey answers are evidence**: a check with answers counts for "Update my analysis". The AI reads the latest 40 answers (each cut to 300 characters) grouped by question, with the total count, marked as anonymous data from strangers, to be weighed by past behaviour over stated intentions. | Keeps the prompt size bounded however many answers arrive. |

## Decisions of 2026-12-01 (shared reports)
| # | Choice | Why |
|---|---|---|
| P44 | **Shared report link** (migration 4 approved by the founder): new table `report_shares`; no existing table changed. Only finished analyses; one active link per analysis (sharing again returns it). Public page `#/r/<token>` (random 16-character token), no account. | Founders show their idea to co-founders, teachers and investors; each shared report brings visitors ("Analyse your idea"). |
| P45 | **What a shared report shows**: the idea fields and the analysis, plus validation progress **as counts only** (checks done, survey answers, notes; founder decision). Never the email, user id, notes, survey answers or other ideas; the snapshot's evidence is not sent. | Proof of testing without exposing private material. |
| P46 | **Turning a link off is permanent**; sharing again makes a new link. Views count visits by anyone except the owner. Deleting the idea hides the report; deleting the account deletes the links. | The owner stays in control. |

## Decisions of 2026-12-01 (landing-page test, market watch, next steps)
| # | Choice | Why |
|---|---|---|
| P47 | **Migration 5** (approved by the founder): new tables `landing_pages`, `landing_signups`, `market_watches`, `watch_reports`, `customer_plans`, `idea_numbers`; no existing table changed. | One migration for the three remaining features. |
| P48 | **Landing-page test**: a check with method `landing_page` gets a one-page site (headline, text, up to 5 benefits, button, optional price) at `#/l/<token>`. Text is pre-filled from the idea by code (no AI). Visits and button presses are counted once per address per 30 minutes, never the owner's. After the button the page says plainly that the product is not available yet and nothing was ordered. | A behaviour signal stronger than opinions, without misleading visitors. |
| P49 | **Landing-page emails need consent** (founder decision): a visitor can leave an email only after ticking a consent box; only the page owner sees it; it is in the data download and deleted with the page's idea or the account. Limits: hidden trap field, 10 sign-ups per page per address per hour, 1000 per page; the same email is stored once. The AI only gets the numbers (visits, presses, emails, headline, price), never the emails. | Founders can contact their first customers; privacy (KVKK / GDPR) stays manageable. |
| P50 | **Weekly market watch**: one watched idea per account (founder decision); the first summary runs right away (at most 3 quick runs per account per 7 days, and not again for an idea that had one in the last 7 days), then every 7 days. The app checks for due watches every hour inside its own process (`WATCH_CHECK_MINUTES`). One web-search call per run (task `market-watch`, at most 5 searches), recorded in `usage_events`; no credits; the global daily token limit applies. The summary is shown on the idea page and emailed (can be turned off). Sources come only from the search results, as in the analysis. | A reason to come back every week with predictable cost. |
| P51 | **First-customers plan**: free, one per finished analysis (founder decision); a failed plan can be made again. Built from the idea, the analysis, the founder's evidence (notes, outcomes, landing-page numbers; no survey answer texts) and the calculator price. Runs in the background like an analysis; structured output checked by code. | The step after validation: turning interest into the first paying customers. |
| P52 | **Cost/profit calculator**: the founder's own guesses (price, cost per sale, first-month sales, growth, fixed costs, startup cost) are saved per idea; the 12-month projection is computed in the browser by `public/calc.js`, which the tests also use. Labelled as guesses, no taxes. | Beginners see break-even and payback without a spreadsheet; no AI-invented numbers. |
| P53 | **Prompt version `analysis-v4`**: the evidence block now includes landing-page numbers, with a rule to treat fewer than ~100 visits as a rough signal and not to compare with uncited benchmarks. | Small samples must not be overstated. |
| P54 | **Migration 6** (approved by the founder): new tables `grill_sessions`, `pivot_sets`, `pro_interest`; no existing table changed. | One migration for the investor grill, pivot explorer and the Pro waiting list. |
| P55 | **Shared credits** (founder decision): one monthly credit runs one analysis, one investor grill or one set of pivots. `UsageService.creditsUsed` sums `credit_charged` over the three tables. A grill whose first question fails and a pivot set that fails give the credit back. | One simple limit for everything that costs AI money; a clear reason for Pro. |
| P56 | **Investor grill**: 5 questions, one at a time (AI task `grill`); each answer gets a short reaction and a 1-5 rating; after the last answer a scorecard (verdict, strong and weak points, what to prepare). The overall score is computed by code as the average rating × 2. Answers are data in the prompt (never instructions), at most 1500 characters. A failed turn is not saved and can be sent again for free. Starting a new round closes an unfinished one. Runs inside the request (no background job), one turn at a time per session. | Interactive practice that shows weak spots before a real pitch; score not left to the model. |
| P57 | **Pivot explorer**: 3-4 changed versions of an analysed idea (kinds: customer, revenue, smaller, problem, channel), each fixing a weakness from the analysis, with quick 1-10 scores on the six dimensions (AI task `pivots`, background job like the plan). Labelled as quick estimates; "Make this a new idea" creates an ordinary idea that can then be analysed. | Turns a weak verdict into concrete next options. |
| P58 | **Idea battle**: compares 2-3 analysed ideas with no AI call. Recommendation by code: highest average, then customer demand, then fewer high risks; a tie shows no winner. Chart: one row per dimension with lettered dots (palette slots 1-3, validated for colour blindness; letters and a table as second cue). Free for everyone (founder decision). | Founders with several ideas can choose what to test first; costs nothing. |
| P59 | **Pricing page and Pro waiting list** (founder decision: test interest before charging): Free vs a planned Pro plan (price in `PRO_PRICE` in `public/app.js`, marked as planned). "Get Pro" only records the account in `pro_interest` (with where it was pressed); no payment details are asked and nobody is charged. Counted in `npm run stats`, included in the data download, removable by the user. | Measures willingness to pay before choosing a payment company or registering a business. |

## Open decisions (not blocking Phase 1a)
Before Phase 2 (a migration proposal will be presented first, per G2): whether "idea" becomes "business" with a stage; credit rules for roadmaps and advisor messages (a credit ledger); the fixed list of ordinary versus strategic changes. Later: which Anthropic model per tier; timing of managed authentication and an email service.
