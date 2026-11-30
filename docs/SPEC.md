# Product specification (current)

Condensed from the founder's master prompt. Authoritative for scope and order of work.

## Vision
**"From Idea to Business Growth."** A comprehensive, international, AI-powered business development platform that supports people from idea discovery and validation through planning, launch, management and growth. It is not only an idea analyzer and not an AI wrapper.
Audience: aspiring entrepreneurs, founders, students, freelancers, small-business owners, existing operators. Global. English default, Turkish supported, more languages easy to add. Web first; mobile later on the same backend.

## Modules (long-term)
- **Dashboard**: all businesses (each managed independently), progress, roadmaps, tasks, recent analyses, notifications, recommendations, usage and credits.
- **Business idea analysis**: potential, feasibility, originality, market potential, demand, competition, scalability, audience, competitors, trends, SWOT, risks, financial assumptions, missing information, validation questions. Verified facts, assumptions and unknowns must be clearly distinguished; no invented statistics or figures; sources when external research is used; uncertainty and confidence explained.
- **Business roadmap**: personalised, adaptable stages (idea validation, market research, business planning, product development, launch preparation, launch, management, growth). Not every business gets the same roadmap.
- **Smart automation**: AI creates, prioritises and re-dates ordinary tasks and recommends next steps. **Strategic changes (business model, target market, primary customer segment, major direction) need user approval and are never applied silently. Tasks are never marked completed without user confirmation.**
- **AI advisor**: business-specific, uses analyses, decisions, roadmap and user data. Not a generic chatbot.
- **Business memory**: a separate memory per business, never mixed. Users can view, correct and delete it. No unnecessary indefinite storage.
- **Proactive AI**: relevant, useful, configurable. No engagement-padding notifications.
- **Notifications**: in-app; email optional and user-controlled by category and frequency; never sent unless the user enabled it. If no email service is configured, email stays disabled.
- **Later**: financial center, market intelligence, tasks and goals, collaboration, investor and marketplace ecosystem, reporting, mobile app.

## AI architecture rules
Provider-independent gateway with adapters; keys server-side only; validated structured outputs; failed and incomplete responses handled; token and cost tracking; output limits; rate limits; credit reservation and refund; logged operations; versioned prompts; business context separated from unrelated data. **Anthropic is the first provider.** Model tiers (light, standard, strong); do not use an expensive model for everything; avoid unnecessary AI calls; deterministic code for calculations.

## Monetization
Subscription-based eventually (Free / Pro / Business). No unlimited AI usage. Quotas enforced on the backend. Track real AI cost. No final prices before real usage and cost data. **No payment infrastructure in the prototype phase.**

## Security and privacy
Authentication, authorization, business-level isolation, server-side validation, secure sessions, rate limiting, secret management, logging, user data deletion. Never trust client-side permissions. Managed authentication if practical.

## Phases (do not build ahead)
1. **Existing prototype and real AI**: real Anthropic integration, English and Turkish tests, structured-output validation, measured real costs, better error handling.
2. **Business development system**: roadmap, AI-generated tasks, smart automation, task management, milestones, progress.
3. **AI advisor and memory**: business-specific advisor, per-business memory, history, memory management, proactive recommendations.
4. **Dashboard and notifications**: improved dashboard, summaries, in-app notifications, optional email, preferences.
5. **Business management**: financial center, market intelligence, analytics.
6. **Commercial and ecosystem**: subscriptions, teams, investors, marketplace, mobile.

## Engineering rules
Small, testable steps. Inspect before changing. Preserve working features and user data. No unnecessary dependencies, infrastructure or technology migrations. Do not silently change architectural decisions. **Database migrations and changes to the business entity structure are presented and approved before they are made.** Every phase includes tests (authentication, user and business isolation, AI validation and failure handling, credits, concurrency, roadmap, tasks, automation, strategic approval, memory isolation, notification preferences, English and Turkish).
