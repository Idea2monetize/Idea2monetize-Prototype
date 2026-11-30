# Status

Last updated: 2026-11-20 (after Phase 1a). Words are defined in [README.md](README.md).

## Phase 1 checklist
| Step | State |
|---|---|
| 1a. `ai:check`, truncated-output handling, configurable models, tests | **Implemented and tested** with the mock provider and fake HTTP clients. **Not yet run against the real API** (needs the founder's approval and key) |
| 1b. Cost and quality measurement on sample ideas (English and Turkish) | Not implemented |
| 1c. Retry for temporary provider errors; tier use beyond `analysis` | Not implemented |
| 1d. Cleanup (committed screenshots, expired sessions), module-boundary test, account deletion | Not implemented |

## Product status against the spec
| Area | State | Notes |
|---|---|---|
| Idea create, edit, delete, private workspace, history | Implemented, **tested** | Automated API tests and a browser test |
| Idea analysis (six dimensions, SWOT, risks, uncertainties, questions, code-derived confidence) | Implemented, **tested with the mock only** | Real AI quality unknown |
| Verified / assumed / unknown labels | Partially implemented | Labels exist and are tested, but every claim is "Assumed" because no research or sources exist yet |
| Financial assumptions in analysis; sources and citations | Not implemented | |
| AI gateway: validation, failure handling, credit reservation and refund, token and cost logging, output limits, prompt version | Implemented, **tested with mock and fake providers** | |
| Anthropic adapter | Partially implemented | Request/response handling tested against a fake HTTP client only |
| Model tiers and per-tier prices | Implemented, **tested** | Only the `standard` tier is used by any task |
| Truncated-output handling | Implemented, **tested** (mock and fake provider) | Mapping of the provider's `max_tokens` stop reason is **unverified against the live API** |
| English and Turkish interface and analysis language | Implemented, **tested** | Real AI output quality in Turkish untested |
| Authentication, user isolation | Implemented, **tested** | No email verification, password reset or account deletion |
| Business-level isolation | Partially implemented | Ideas and analyses are isolated between users; there is no "business" entity yet |
| Dashboard | Partially implemented | Ideas and usage only |
| Roadmap, tasks, automation, advisor, memory, proactive AI, notifications | Not implemented | Phases 2 to 4 |
| Payments, subscriptions | Not implemented | Intentionally postponed |

## Automated checks (run on 2026-11-20 in the build environment)
- `npm test`: **31 of 31 passed**. Covers authentication, user isolation, idea CRUD, the full analysis flow with the mock, Turkish output, monthly credits, the one-running-analysis guard, credit refunds, invalid-output retry, **truncated output**, **model tier routing and fallback**, **per-tier cost estimates**, global limit, request-origin check, rate limit, static serving and path traversal, translation parity and key coverage, result validation, the Anthropic adapter (fake HTTP), configuration, and **`ai:check`** (no request without `--yes`, exact requests with it, key never printed, failure hints).
- Type-check (`tsc --noEmit`, including `scripts/`): passed.
- Browser smoke test (`node tests/e2e/smoke.cjs`, Playwright): passed (full flow in English and Turkish, no console or CSP errors).

## Not verified
- **Anything against the real Anthropic API**: headers, request shape, model names, the `stop_reason` values (`max_tokens`, `end_turn`, `stop_sequence`; others are treated as "other", including refusals, which are not specially handled), real token counts.
- Whether the default output cap (4000 tokens) is enough for a real analysis in English and in Turkish.
- Real cost, speed and quality of analyses.
- Behaviour under real load; PostgreSQL; deployment.

## How to do the first real check (founder runs this; it costs a few cents at most)
1. In `.env` set `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=...`, `AI_MODEL=<model name from your console>`. Optionally add the price variables for cost estimates.
2. `npm run ai:check` shows the plan and **sends nothing**.
3. `npm run ai:check -- --yes --test-truncation` sends up to 2 tiny requests (limits 64 and 8 output tokens) and reports PASS or FAIL per check.
4. Optional: `-- --tier=all` to also test other tier models if you have set them.
5. Send the output back. Never paste the key.
