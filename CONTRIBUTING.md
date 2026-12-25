# Contributing to EvidenceOS

Thanks for your interest. EvidenceOS 1.0 is a research aid with documented limits. Please read `docs/METHODOLOGY.md` and `docs/EVALUATION.md` first.

## Setup

Install Node.js 24.2+ and Google Chrome.

```bash
npm install     # dev tools only (TypeScript, Wrangler, Playwright, axe-core)
npx playwright install firefox   # Firefox tests; stored in .playwright-browsers/ inside the project
npm run check   # must pass before every pull request (Chrome, Firefox, mobile, static build, accessibility)
npm run dev     # http://127.0.0.1:8787
```

**Changing scoring, matching or finding rules?**
1. Look at errors only on the SciFact **train** split (`npm run eval:train`).
2. Bump `METHODOLOGY_VERSION` and update `docs/METHODOLOGY.md`.
3. Commit, then run both splits and `node eval/publish.ts`.

Never tune on dev.

If you change `src/server/headers.ts`, run `npm run gen:headers` (a test fails if `web/_headers` is stale).

## Ground rules

1. **No verdicts without evidence.** Do not add features that state a claim is true or false without
   showing the records and reasoning. See `docs/DECISIONS.md` (D2).
2. **No credibility scores** for people, outlets, journals or publishers.
3. **Every signal states its basis.** Scoring changes must update `docs/METHODOLOGY.md` and bump
   `METHODOLOGY_VERSION`.
4. **Security:** never use `innerHTML` or similar sinks; every outbound host goes in the allow-list in
   `src/connectors/http.ts`; every external URL passes the protocol check; no third-party scripts.
5. **Privacy:** never log claim text; no trackers or cookies.
6. **Dependencies:** runtime dependencies are not accepted without discussion. Propose any new dependency in an issue first, with the reason and an alternative considered. Dev dependencies are pinned to exact versions.
7. **TypeScript:** Node runs it by stripping types, so use only erasable syntax (no `enum`, `namespace`,
   parameter properties) and include `.ts` in import paths.

## Adding a source connector

1. Add `src/connectors/<name>.ts` exporting a pure `parse<Name>(json)` and a `Connector`.
2. Parse only through the helpers in `parse.ts`.
3. Add the host to `ALLOWED_HOSTS`.
4. Add fixtures, including junk or hostile rows, and tests.
5. Register it in `src/server/app.ts` and document it in the README sources table.

## Commits and pull requests

Small, focused pull requests with tests. Describe what changed and why. By contributing you agree your work is
licensed under the project license.
