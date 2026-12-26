# Human evaluation workflow

EvidenceOS has **no human-labelled evaluation yet**. These tools make one practical; none of them create labels.

**Reviewers:** read the [reviewer guide](https://mostakimkhands.github.io/EvidenceOS/reviewer-guide.html), then use the
[Contribute page](https://mostakimkhands.github.io/EvidenceOS/annotate.html): enter an ID, load the set, label batch 1
(20 papers), export, and attach the file to the GitHub form it links to. Everyone works in the same batch order.

**Maintainers:** check each file came from a real submission, save it as `eval/health-claims/labels/<reviewer-id>.jsonl`, run
`node eval/annotate/progress.ts` to update the progress table, then

```bash
node eval/annotate/agreement.ts web/data/health-claims-tasks.json eval/health-claims/labels/*.jsonl \
  --system eval/health-claims/system-readings.json --csv merged.csv
```

This prints agreement, how often people agree with EvidenceOS's labels (with a 95% interval), every disagreement with notes, and EvidenceOS against the human majority. `merged.csv` has an
empty `adjudicated` column for resolving disagreements by discussion.

**Your own claims:** `node eval/annotate/make-tasks.ts my-claims.txt > tasks.jsonl`, then open that file on the page
(`web/annotate.html` also works straight from disk).

## Files

| File | What it is |
|---|---|
| `tasks.jsonl` | One task per (claim, shown record): `taskId`, `claim`, `rank`, `record` (title, DOI, URL, year, venue, abstract, retraction flag), `sentence` (the sentence EvidenceOS picked out, or null), `system` (EvidenceOS's reading and methodology version), `generatedAt`. |
| `annotations-<id>.jsonl` | One line per labelled task: `taskId`, `annotator`, `label` (`support`, `contradict`, `nei`), `notes`, `at` (time). |

## Label guidelines

Judge **the paper's own findings, as reported in its abstract**, against **the claim as written**:

- **support:** the paper reports a result that agrees with the claim, in the claim's population or a
  reasonable match for it.
- **contradict:** the paper reports a result against the claim. This includes a clear null result when the
  claim asserts an effect.
- **nei** (not enough information): the paper is off-topic, only background, an animal or lab study for a
  human claim, a protocol, or its abstract does not state a result about the relationship.

Do not judge whether the claim is true in general, and do not use the paper's citation count or journal.
When unsure, choose `nei` and write why in the notes. EvidenceOS's own reading is never shown for the bundled set; for
your own task files it can be opened only after every paper is labelled.

## Agreement and reporting

- **Agreement:** two annotators give Cohen's κ, three or more give Fleiss' κ. Only items that every
  annotator labelled count.
- **System comparison:** EvidenceOS's reading (`supports`, `contradicts`, else `nei`) is compared with
  the human majority label. Items without a majority (ties) are excluded and counted.
- **Reporting:**
  - Report κ next to any system score: a system score is not meaningful if the humans disagree.
  - Keep the claims file and the exports, so the result can be checked.
  - Annotators should use pseudonymous IDs, not real names, in public files.
- **Licence of the task text:** titles and abstracts come from the research databases under their own
  terms. Publish your labels and task IDs freely, but think before republishing abstracts in bulk.
