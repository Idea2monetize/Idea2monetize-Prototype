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
| P11 | No web research yet, so **every claim is labelled "Assumed" by code** and confidence is "Low" | We cannot verify anything yet | Evidence step |
| P12 | The prompt forbids statistics and financial figures; claims with unsourced figures get a visible warning | No fabricated numbers | Finance engine |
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

## Open decisions (not blocking Phase 1a)
Before Phase 2 (a migration proposal will be presented first, per G2): whether "idea" becomes "business" with a stage; credit rules for roadmaps and advisor messages (a credit ledger); the fixed list of ordinary versus strategic changes. Later: which Anthropic model per tier; timing of managed authentication and an email service.
