# Accessibility

Target: WCAG 2.2 level AA.

## Automated checks (run with `npm run test:e2e`, project `a11y`)

| Check | Scope | Result |
|---|---|---|
| axe-core 4.14 (via @axe-core/playwright), rule tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa | Every page (index, methodology, evaluation, privacy, terms, security, contribute, reviewer guide, 404) in **light and dark** colour schemes | No violations |
| Same, results view with every disclosure opened (records, findings, record details, abstracts, claim reading, AI panel) | Light and dark | No violations |
| Landmarks (one banner, main, contentinfo), one `h1`, no skipped heading levels among visible headings, `aria-live` status, every link and button named | Results view | Pass |
| Reflow (WCAG 1.4.10): no horizontal scrolling at 320 CSS px | Results view | Pass |
| Keyboard: form, chips, Ctrl+Enter submit, tab order, focus moved to the overview after a check | `app.spec.ts` | Pass (Chrome desktop and mobile, Firefox) |

| Finding filter: pressed state exposed, focus kept, change announced | `results-ui.spec.ts` | Pass |
| Placeholders stop moving when reduced motion is requested | CSS review | Not covered by a test |

Automated tools find only part of all accessibility problems.

## Design choices

- Native HTML controls only: `details`/`summary` disclosures, `button`, `label`, `textarea`. There are no
  custom widgets or ARIA role re-implementations.
- Agreement labels are written out as text ("Finding appears to agree with the claim"). Both directions
  use the same border colour on purpose, so no meaning depends on colour, and colour does not suggest a
  verdict.
- Status updates (searching, results found, errors) are announced through a polite live region.
- System light and dark themes, with contrast checked by axe in both.
- A skip link, and visible focus outlines on every interactive element.

## Not yet tested

- Manual screen-reader passes (NVDA or JAWS on Windows, VoiceOver on macOS/iOS, TalkBack on Android).
- Safari/WebKit.
- Windows High Contrast / forced-colors mode.
- Cognitive-accessibility review of the result wording with real users.
