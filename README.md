<p align="center">
  <img src="public/logo-512.png" alt="Nexora logo" width="88">
</p>

<h1 align="center">Nexora</h1>

<p align="center">
  <b>Find out if your business idea holds up, before you spend a year on it.</b><br>
  An honest AI analysis backed by web research, then a simple way to test the idea with real people.
</p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Nexora home page" width="800">
</p>

> **Prototype.** Nexora is in early development and not online yet. It runs on your own computer, and without an AI key it uses an offline stand-in that writes placeholder text (see [Run it](#run-it)).

## Why
Most new founders never check whether anyone wants their idea. They either ask friends who are too polite to say no, or they skip straight to building. Nexora gives a critical second opinion in minutes and then walks you through checking the riskiest parts with real people, so you learn from evidence instead of guessing.

## What it does

**1. Describe your idea in one sentence.** No long forms. Pick an example if you are stuck.

<p align="center"><img src="docs/screenshots/new-idea.png" alt="New idea page" width="720"></p>

**2. Get an honest analysis.** Nexora first searches the web for competitors, customers, trends and regulations, then writes:
- a verdict (*promising*, *needs work* or *high risk*) and why,
- scores on six dimensions: feasibility, originality, market potential, customer demand, competition, scalability,
- the market, a SWOT and the main risks with ways to reduce them,
- the questions you should answer first, each with a concrete way to test it and an interview script.

<p align="center"><img src="docs/screenshots/report.png" alt="Analysis report with verdict, average score and where the statements come from" width="760"></p>

Every statement is labelled: **Sourced** (linked to a page the search found), **Assumed** (the AI's own reasoning) or **Verified** (backed by your own evidence). The labels are checked by code, not left to the AI, and numbers are only allowed when a source states them.

**3. Test it with real people.** The questions become a checklist. For each one you can:
- create a **survey link** and share it on WhatsApp or in group chats; people answer anonymously on their phone, without an account,
- write down what you learned from conversations,
- mark whether it **supports** or **contradicts** the idea.

<p align="center">
  <img src="docs/screenshots/validate.png" alt="Validation checklist with survey answers" width="560">
  &nbsp;
  <img src="docs/screenshots/survey-phone.png" alt="Public survey page on a phone" width="230">
</p>
<p align="center"><sub>Screenshots from the offline stand-in AI, so the questions are placeholders.</sub></p>

**4. Update the analysis with your evidence.** Nexora re-scores the idea using what you found and shows what changed. Claims backed by your evidence become *Verified*. One update per idea per month is free.

**5. Share the report.** One click makes a read-only link for a co-founder, teacher, mentor or investor. They see the analysis and how much you tested it (counts only), never your email, notes or survey answers. You can see how often it was opened and turn the link off at any time.

**Your dashboard** shows every idea with its verdict, scores, test progress and what to do next.

<p align="center"><img src="docs/screenshots/dashboard.png" alt="Dashboard with idea cards" width="760"></p>

**6. Test with a landing page.** Make a one-page site for the idea with an "I want this" button. Nexora counts visits and button presses; interested visitors can leave their email (only with their consent), so you know who to contact first.

**7. Next steps.** When the tests look good: a **first-customers plan** (where to find your first 10 customers, what to say, what price to test; free with every analysis) and a **cost and profit calculator** that shows when the idea could pay for itself.

**8. Weekly market watch.** Turn it on for one idea, and every week Nexora searches the web for news about your competitors and market and sends you a short summary with sources.

**9. Stress-test it.** The **investor grill** is a practice round with a sceptical investor: five hard questions, one at a time, each answer rated, then a scorecard with your weak spots. The **pivot explorer** shows 3-4 other versions of your idea (another customer, a smaller start, another way to earn), each with quick scores, and turns any of them into a new idea in one click.

**10. Idea battle.** Put 2-3 analysed ideas side by side: scores on one chart, the biggest risks next to each other, and which one to test first and why.

**Also:** English and Turkish; private workspaces (only you see your ideas); password reset; download all your data or delete your account at any time.

## Run it
You need [Node.js](https://nodejs.org) 22.18 or newer. Nothing else to install.

```bash
git clone https://github.com/Idea2monetize/Idea2monetize-Prototype.git
cd Idea2monetize-Prototype
npm start
```
Then open http://localhost:3000.

Without an AI key everything works with an **offline stand-in** that writes placeholder text instead of a real analysis. To use real AI, add an Anthropic API key as described in the [developer guide](docs/DEVELOPMENT.md#use-a-real-ai-provider).

## Status
| | |
|---|---|
| Idea analysis with web research and sources | Built; tested with the offline stand-in only |
| Validation checklist, survey links, evidence updates | Built and tested |
| Shareable read-only reports | Built and tested |
| Landing-page test, first-customers plan, cost/profit calculator, weekly market watch | Built; AI parts tested with the offline stand-in only |
| Investor grill, pivot explorer, idea battle | Built; AI parts tested with the offline stand-in only |
| Accounts, password reset, data download and deletion | Built and tested |
| English and Turkish | Built and tested |
| Real AI quality and cost | Not measured yet |
| Online hosting | Prepared ([docs/DEPLOY.md](docs/DEPLOY.md)), not deployed |
| Payments | Not started; a pricing page with a "Get Pro" waiting list tests interest first (nobody is charged) |

Details: [docs/STATUS.md](docs/STATUS.md).

## How it is built
Plain Node.js with TypeScript, SQLite and a plain JavaScript web page, with **no external packages**. The AI provider (Anthropic Claude) sits behind one module, so it can be swapped. Ideas are private to their owner; the API key never reaches the browser.

- [Developer guide](docs/DEVELOPMENT.md): run, test, configure, API list
- [Decisions](docs/DECISIONS.md): what was decided and why
- [Deploying](docs/DEPLOY.md): putting it online

## License
[MIT](LICENSE)
