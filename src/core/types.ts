// Core domain types for EvidenceOS.
// Note: this codebase runs on Node's native TypeScript type stripping, so only
// erasable syntax is allowed (no enums, namespaces or parameter properties).

export type SourceId = 'openalex' | 'europepmc' | 'semanticscholar' | 'wikipedia' | 'factcheck';

/** A scholarly record as normalised from one or more sources. */
export interface EvidenceItem {
  /** Stable key: `doi:<doi>` when a DOI exists, otherwise `<source>:<native id>`. */
  id: string;
  title: string;
  abstract: string | null;
  year: number | null;
  doi: string | null;
  url: string | null;
  venue: string | null;
  authors: string[];
  citationCount: number | null;
  isOpenAccess: boolean | null;
  /** Raw publication-type labels reported by the sources (lower-cased). */
  publicationTypes: string[];
  isRetracted: boolean | null;
  isPreprint: boolean | null;
  foundIn: SourceId[];
}

export type StudyDesign =
  | 'meta-analysis'
  | 'systematic-review'
  | 'rct'
  | 'clinical-trial'
  | 'review'
  | 'case-report'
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

export interface RankedEvidence extends EvidenceItem {
  /** 0..1 lexical relevance to the claim (not a truth score). */
  relevance: number;
  /** Fraction of claim terms found in title/abstract. */
  termCoverage: number;
  design: StudyDesign;
  designBasis: 'publication-type' | 'title-keywords' | 'none';
  signals: QualitySignal[];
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
}

export interface EvidenceOverview {
  total: number;
  retracted: number;
  preprints: number;
  synthesis: number; // systematic reviews + meta-analyses
  trials: number; // RCTs + other clinical trials
  withAbstract: number;
  oldestYear: number | null;
  newestYear: number | null;
  notes: string[];
}

export interface CheckResult {
  claim: string;
  query: string;
  terms: string[];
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
  search: (q: SearchQuery, ctx: ConnectorContext) => Promise<T[]>;
}
