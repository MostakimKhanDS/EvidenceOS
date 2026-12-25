# Installing and deploying EvidenceOS

All options below are free. None needs a payment method.

## 1. Run it locally

Requires Node.js 24.2 or later.

```bash
git clone https://github.com/MostakimKhanDS/EvidenceOS.git
cd EvidenceOS
npm run dev                 # server version on http://127.0.0.1:8787 (no install needed to run)
# or the static version, exactly as published:
npm run build:site && npm run serve:site   # http://127.0.0.1:8792
```

`npm install` is needed only for development: type checking, tests and Wrangler.

## 2. Static site on GitHub Pages (how the public site is deployed)

The static build has no server and no secrets. The browser queries the research APIs directly.

```bash
npm run build:site                  # writes ./site (git-ignored)
node scripts/publish-pages.ts       # commits ./site to the local gh-pages branch (does not push)
git push origin gh-pages            # publish
```

Then, once, in the repository: **Settings → Pages → Source: Deploy from a branch → `gh-pages` / root.**
The site appears at `https://<user>.github.io/<repo>/`. Any static host works the same way, for example
Codeberg Pages or Netlify's free plan; upload the contents of `site/`.

Limits of the static version:
- the fact-check source is unavailable, because it needs a server-side key;
- no shared abuse protection is needed, because each visitor uses their own IP's free API allowance;
- the CSP comes from a `<meta>` tag, and framing is blocked by script (see `docs/SECURITY_REVIEW.md`).

## 3. Server version on Cloudflare Workers (optional, experimental)

**Status in 1.0.0: experimental.** It has been tested locally (unit tests, workerd with two Worker processes
and a Durable Object restart), but it has never been deployed to Cloudflare. Two residual risks are rated
High in `docs/SECURITY_REVIEW.md`:
- R1: request floods can exhaust the free quotas, which takes the service down but costs nothing;
- R2: it has been verified only locally.

The public site does not use it.

This version adds the Google Fact Check source, server-side API keys, a shared result cache and abuse
protection. It needs a Cloudflare account, which the repository owner creates and controls; the free plan
is enough.

1. `npx wrangler login` (in a browser; the owner does this personally).
2. Create a Turnstile widget (free) and set the secrets. Never commit them:
   `npx wrangler secret put TURNSTILE_SECRET_KEY`, `EVIDENCEOS_PASS_SECRET`, and optionally
   `OPENALEX_API_KEY`, `S2_API_KEY`, `FACTCHECK_API_KEY`.
3. Set `TURNSTILE_SITE_KEY` and `EVIDENCEOS_CHALLENGE=required` in `wrangler.jsonc` vars.
4. `npx wrangler deploy`.
5. Verify the items listed in `docs/SECURITY_REVIEW.md` (R2, F4: CPU time, Durable Object behaviour).

## 4. Continuous integration

`docs/ci/github-actions.yml` is the GitHub Actions workflow. It runs on every push to main and on every pull
request, on GitHub's free hosted runners, with no secrets:
- the type check;
- the unit tests;
- the static build;
- the browser tests in Chrome and Firefox;
- the local Worker tests;
- `npm audit`.

It becomes `.github/workflows/ci.yml`. Pushing a workflow file needs a GitHub token with the `workflow`
scope, which the repository owner grants: `gh auth refresh -h github.com -s workflow`.

## 5. Evaluation

```bash
npm run eval:fetch && npm run eval:train && npm run eval:dev && node eval/publish.ts
```

See `eval/README.md`.
