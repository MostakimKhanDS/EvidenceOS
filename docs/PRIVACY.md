# Privacy

This is the developer-facing version of the site's [privacy page](../web/privacy.html), with the code that
backs each statement. If they ever disagree, the code is what happens: please report the difference.

## Public site (static, GitHub Pages)

| What | Where it goes | Code |
|---|---|---|
| The search words of your claim | From your browser directly to OpenAlex, Europe PMC, Semantic Scholar and Wikipedia. They see your IP address and the words, under their own terms. Europe PMC can receive up to three versions of the search. | `src/client/browser.ts`, `src/connectors/` |
| Until when a database asked us to wait | Nowhere: this tab's session storage only (database name and time, no search words). | `src/client/browser.ts` |
| DOIs of the records shown | From your browser to Crossref (`api.crossref.org`), for the retraction check. No claim text is sent. | `src/connectors/crossref.ts` |
| The claim itself | In the page URL (`?claim=`), so it can be shared. GitHub, the host, sees page requests. No referrer is sent anywhere (`no-referrer`). | `web/app.js`, `scripts/build-site.ts` |
| Check history | Off by default. If you turn it on, it is kept in this browser's local storage until you clear it. | `web/app.js` |
| Optional AI key, claim and abstracts | From your browser directly to the AI provider you choose. Never to EvidenceOS. The key is kept for the current tab (session storage) unless you choose "remember" (local storage); "Forget key" deletes it. | `web/llm.js` |
| Markdown download and print | Made in your browser; nothing is uploaded. | `web/export.js` |
| Feedback | Public GitHub issues. Do not include personal information. | links only |

There are no cookies, no analytics, no third-party scripts and no tracking. EvidenceOS has no server in
this mode, so it holds no logs.

## Self-hosted server (optional)

The server forwards the search words to the same databases, keeps a short in-memory result cache, and applies
abuse limits keyed by the client IP (IPv6 grouped by /64), held in memory or in a Durable Object. Its own
logs record path, status and timing only: never claim text, IP addresses, tokens or keys (test: `privacy`
in `tests/abuse.test.ts`). The operator's hosting provider may keep its own access logs.

## Evaluation and annotation tools

The evaluations run on a developer's machine only. The Contribute page (`web/annotate.html`) keeps labels in the
browser's local storage, per reviewer ID, until they are exported. With your own task file it makes no network
requests (browser test). With the bundled set it asks Europe PMC for each abstract by PubMed ID, so Europe PMC sees
which papers are opened. Labels sent through the GitHub form are public. Reviewers should use pseudonymous IDs.
