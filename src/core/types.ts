// Core domain types for EvidenceOS.
// Note: this codebase runs on Node's native TypeScript type stripping, so only
// erasable syntax is allowed (no enums, namespaces or parameter properties).

export type SourceId = 'openalex' | 'europepmc' | 'semanticscholar' | 'wikipedia' | 'factcheck' | 'crossref';

/** A retraction, expression of concern or correction published about a record (from Crossref). */
export interface EditorialNotice {
  kind: 'retraction' | 'concern' | 'correction';
  /** Crossref's update type in words, e.g. "Retraction", "Expression of concern". */
  label: string;
  /** DOI of the notice itself. */
  noticeDoi: string;
  date: string | null;
  /** Who recorded the link: "Retraction Watch" or "publisher". */
  via: string;
}

/** One provider's record behind a (possibly merged) evidence item. */
export interface SourceRecord {
  source: SourceId;
  /** The provider's own identifier (OpenAlex W-id, Europe PMC source/id, Semantic Scholar paperId). */
  id: string;
  /** Link to the record on the provider's site, when it can be built safely. */
  url: string | null;
  /** 1-based position in that provider's own result list for this search, when known. */
  rank?: number;
}

/** Two or more providers report different values for the same field. */
export interface MetadataConflict {
  field: 'year' | 'retraction' | 'preprint';
  values: Array<{ source: SourceId; value: string }>;
  resolution: string;
}

/** A record with the same title that was deliberately NOT merged. */
export interface SimilarRecord {
  id: string;
  title: string;
  reason: string;
}

/** A scholarly record as normalised from one or more sources. */
export interface EvidenceItem {
  /** Stable key: `doi:<doi>` when a DOI exists, otherwise `<source>:<native id>`. */
  id: string;
  title: string;
  abstract: string | null;
  /** Which provider supplied the abstract text (quotes come from it verbatim). */
  abstractSource: SourceId | null;
  year: number | null;
  doi: string | null;
  /** PubMed ID (digits only). */
  pmid: string | null;
  /** PubMed Central ID ("PMC" + digits). */
  pmcid: string | null;
  url: string | null;
  venue: string | null;
  authors: string[];
  citationCount: number | null;
  isOpenAccess: boolean | null;
  /** Raw publication-type labels reported by the sources (lower-cased). */
  publicationTypes: string[];
  /** true: a source flags it retracted; false: a source that tracks retractions does not flag it; null: no source reports retraction status. */
  isRetracted: boolean | null;
  /** true: preprint; false: a source reports journal publication; null: unknown. */
  isPreprint: boolean | null;
  foundIn: SourceId[];
  /** Notices about this record from Crossref. Absent: not checked (no DOI, check off or failed). */
  editorialNotices?: EditorialNotice[];
  sourceRecords: SourceRecord[];
  conflicts: MetadataConflict[];
  similar: SimilarRecord[];
}

export type StudyDesign =
  | 'meta-analysis'
  | 'systematic-review'
  | 'rct'
  | 'clinical-trial'
  | 'review'
  | 'case-report'
  | 'observational'
  | 'animal-or-lab'
  | 'primary-study'
  | 'unknown';

export type SignalTone = 'positive' | 'neutral' | 'caution' | 'warning';

/** A transparent, non-AI quality signal. `basis` says where it came from. */
export interface QualitySignal {
  key: string;
  label: string;
  tone: SignalTone;
  detail: string;
  basis: string;
}

export type ConceptRoleName = 'exposure' | 'outcome' | 'topic' | 'population' | 'modifier';

/** Where one claim concept was found in a record. */
export interface ConceptMatch {
  label: string;
  role: ConceptRoleName;
  where: 'title' | 'abstract' | null;
  /** The wording that matched, when it differs from the claim's (a listed synonym). */
  via: string | null;
}

/** Why a record was ranked where it is. All of it is lexical; none of it is a probability. */
export interface RelevanceExplanation {
  tier: 'strong' | 'partial' | 'weak';
  /** false: misses the exposure or the outcome (or most topic concepts); shown only after all records that pass, as "possibly related". */
  meetsMinimum: boolean;
  concepts: ConceptMatch[];
  /** Exposure and outcome (or all topic concepts) appear together in one sentence or the title. */
  together: boolean;
  titleOnly: boolean;
  reasons: string[];
}

/** Rule-based reading of what a record reports about the claim. Not a verdict, not entailment. */
export interface FindingCue {
  stance: 'supports' | 'contradicts' | 'unclear';
  /** direct: a finding about the claimed relationship; indirect: different population or animal/lab; related: topic only. */
  directness: 'direct' | 'indirect' | 'related';
  /** Verbatim sentence from the title or abstract, or null. Never generated. */
  sentence: string | null;
  sentenceFrom: 'title' | 'abstract' | null;
  section: 'conclusion' | 'results' | 'title' | 'other' | null;
  /** Provider that supplied the text the sentence was quoted from. */
  source: SourceId | null;
  /** The words that triggered the reading. */
  cue: string | null;
  hedged: boolean;
  reasons: string[];
  method: string;
}

export interface RankedEvidence extends EvidenceItem {
  /** 0..1 ordinal ranking score from lexical matching (not a probability, not a truth score). */
  relevance: number;
  /** Weighted share of claim concepts found in title/abstract. */
  termCoverage: number;
  match: RelevanceExplanation;
  finding: FindingCue;
  design: StudyDesign;
  designBasis: 'publication-type' | 'title-keywords' | 'abstract-keywords' | 'none';
  signals: QualitySignal[];
  /** Plain-language metadata status lines; unknowns say "unknown". */
  facts: { retraction: string; publication: string; openAccess: string; year: string };
}

/** How the claim was read, shown to the user so they can check it. */
export interface ClaimSummary {
  direction: 'decrease' | 'increase' | 'benefit' | 'association' | 'no-effect' | null;
  predicate: string | null;
  concepts: Array<{ label: string; role: ConceptRoleName; synonyms: string[] }>;
  ignored: string[];
  populations: string[];
}

export interface FactCheckItem {
  claimText: string;
  claimant: string | null;
  publisher: string | null;
  rating: string | null;
  url: string | null;
  reviewDate: string | null;
}

export interface ContextItem {
  title: string;
  extract: string;
  url: string | null;
}

export interface SourceStatus {
  source: SourceId;
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
  skipped?: string;
  /** The source answered, but part of its search failed. */
  note?: string;
}

export interface EvidenceOverview {
  total: number;
  retracted: number;
  preprints: number;
  synthesis: number; // systematic reviews + meta-analyses
  trials: number; // RCTs + other clinical trials
  withAbstract: number;
  /** Records shown although they miss key claim concepts (listed last, labelled "possibly related"). */
  possiblyRelated: number;
  /** Rule-based finding cues among records with a direct finding. */
  findings: { supports: number; contradicts: number; unclear: number; direct: number; indirect: number };
  oldestYear: number | null;
  newestYear: number | null;
  notes: string[];
}

export interface CheckResult {
  claim: string;
  query: string;
  terms: string[];
  claimAnalysis: ClaimSummary;
  evidence: RankedEvidence[];
  factChecks: FactCheckItem[];
  context: ContextItem[];
  sources: SourceStatus[];
  overview: EvidenceOverview;
  generatedAt: string;
  methodologyVersion: string;
}

export interface SearchQuery {
  claim: string;
  /** Keyword query sent to search APIs. */
  query: string;
  /** Stemmed content terms used for local relevance scoring. */
  terms: string[];
  /** Concepts with their accepted wordings, for sources that support boolean queries. */
  concepts?: Array<{ wordings: string[]; role?: ConceptRoleName }>;
  limit: number;
}

export type FetchJson = (url: URL, init?: { headers?: Record<string, string> }) => Promise<unknown>;

export interface ConnectorContext {
  fetchJson: FetchJson;
  keys: { openAlex?: string; semanticScholar?: string; factCheck?: string };
}

export interface Connector<T> {
  id: SourceId;
  /** Returns a reason string when the connector must be skipped (e.g. missing key). */
  skipReason?: (ctx: ConnectorContext) => string | null;
  search: (q: SearchQuery, ctx: ConnectorContext) => Promise<T[] | { items: T[]; note: string }>;
}
