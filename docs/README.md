# Documentation index

**`docs/` is the single source of truth for current product and technical decisions.**
If anything in `docs/archive/` (including the Word PRD) conflicts with a document here, follow `docs/`.

| File | What it holds |
|---|---|
| [SPEC.md](SPEC.md) | The product vision, modules, phases and non-negotiable rules (condensed from the founder's master prompt) |
| [DECISIONS.md](DECISIONS.md) | Decisions made so far, with reasons, and what is still open |
| [STATUS.md](STATUS.md) | What is implemented and tested, what is not, and what remains unverified |
| [DEVELOPMENT.md](DEVELOPMENT.md) | How to run, test and extend the code; real AI setup; API list |
| [DEPLOY.md](DEPLOY.md) | Putting the app online |
| [archive/](archive/) | Historical documents. Vision background only; **not authoritative** |

## Status words (used everywhere in these docs)
- **Implemented**: the code exists.
- **Tested**: an automated or recorded manual test passed. The test target is always named (for example "with the mock provider").
- **Partially implemented**: some of it exists; the gap is stated.
- **Not implemented**: nothing exists yet.

Nothing is called "working" unless it is Tested, and a test against a fake or mock is never described as a test against the real thing.

## Keeping these docs true
Change code and docs in the same commit. When a decision changes, edit it in DECISIONS.md and say what it replaces; do not leave contradicting text behind.
