# Human evaluation workflow

EvidenceOS has **no human-labelled evaluation yet**. These tools make one practical; none of them create labels.

```bash
# 1. Write claims, one per line (lines starting with # are ignored), then build tasks from live checks:
node eval/annotate/make-tasks.ts my-claims.txt > tasks.jsonl
# 2. Each annotator opens eval/annotate/annotate.html in a browser (straight from disk, works offline),
#    loads tasks.jsonl, labels, and exports annotations-<id>.jsonl.
# 3. Agreement, and EvidenceOS against the human majority:
node eval/annotate/agreement.ts tasks.jsonl annotations-a.jsonl annotations-b.jsonl
```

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
When unsure, choose `nei` and write why in the notes. EvidenceOS's own reading is hidden by default; keep it
hidden while labelling, so it does not anchor you.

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
