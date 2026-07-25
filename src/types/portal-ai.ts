/**
 * AI translation payloads of the portal, mirroring the views the backend
 * serves under /api/portal/documents/:id/source and …/translation
 * (api/src/portal/source, api/src/portal/translate). Translator only, apart
 * from the paragraph–segment links and a segment's source text, which the
 * reviewer also reads. Times are epoch millis.
 */

/** `uploaded`: no stretch of the source has been started yet. Otherwise the state of its latest stretch. */
export type SourceStatus = 'uploaded' | 'extracting' | 'review' | 'confirmed' | 'failed'
export type SegmentKind = 'heading' | 'paragraph' | 'list-item' | 'footnote' | 'table-cell' | 'toc-entry'

/** What the translator's snapshot says about AI translation. Absent for the other roles and from older backends. */
/**
 * A glossary entry a linked paragraph uses, as translator and reviewer links get it with the paragraph links (change
 * show-glossary-terms-to-reviewer): no note or anything else of the analysis.
 */
export interface GlossaryTerm {
  id: string
  source: string
  variants: string[]
  target: string
  required: boolean
}

export interface PortalAiInfo {
  enabled: boolean
  source: SourceStatus | null
  /** A stretch of the source is confirmed: there is something to translate, also while a later stretch is open. */
  workable?: boolean
}

export interface SegmentFlag {
  type: 'ocr' | 'text-mismatch' | 'duplicate'
  notInPdf: string[]
  notInSegments: string[]
  /** `text-mismatch`: the segment's words that stand where the PDF has others. Missing on flags stored before it: none. */
  replaced?: Array<{ segment: string; pdf: string }>
  /** `duplicate`: the earlier segment this one repeats, when known. */
  repeats?: string
}

export interface SourceSegment {
  id: string
  order: number
  page: number
  kind: SegmentKind
  level: number | null
  text: string
  words: number
  flags: SegmentFlag[]
  excluded: boolean
  /** The stretch the segment was prepared in; missing on sources from before stretches (1). */
  stretch?: number
  /** Italics, bold and footnote marks read from the PDF; missing on segments extracted before. */
  spans?: Emphasis[]
  /** Where the segment sits on its pages, one part per block, with the face of each; missing on older sources. Only the face is read here. */
  layout?: Array<{ italic: boolean; bold: boolean }>
}

export interface SourceStretch {
  n: number
  from: number
  to: number
  status: Exclude<SourceStatus, 'uploaded'>
  confirmedAt: number | null
  confirmedBy: string | null
}

/** What starting a stretch would read and cost, shown before anything is extracted. */
export interface StretchEstimate {
  from: number
  to: number
  pages: number
  pagesRead: number
  estimatedUsd: number
  remainingUsd: number | null
  maxPages: number
}

export interface SourceView {
  id: string
  status: SourceStatus
  error: string | null
  pages: number
  extraction: { ranges: number; done: number }
  /** The source is prepared in consecutive stretches of pages, each extracted, reviewed and confirmed on its own. */
  stretches: SourceStretch[]
  leftOutBefore: number
  prepared: { pages: number; of: number }
  /** The page the next stretch starts at; null when every page is prepared. */
  nextFrom: number | null
  canStartStretch: boolean
  maxStretchPages: number
  segments: SourceSegment[]
  skipped: Array<{ page: number; what: string }>
  /** Words corrected from the PDF's own text at extraction: ligature miscopies only, each listed. */
  corrections: Array<{ segmentId: string; page: number; from: string; to: string }>
  pagesWithoutText: number[]
  flagged: number
  words: number
  originalTotalWords: number
  confirmedAt: number | null
  confirmedBy: string | null
}

export type FlagLevel = 'critical' | 'warning' | 'notice'
export const FLAG_LEVELS: readonly FlagLevel[] = ['critical', 'warning', 'notice']

export interface Flag {
  type: string
  level: FlagLevel
  detail: string
  source: string[]
  target: string[]
}

export type AiEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Engine = 'deepl' | 'anthropic' | 'google' | 'memory' | 'deterministic' | 'translator' | 'system'
export type StepStage =
  | 'memory' | 'draft' | 'draft-check' | 'critique' | 'revision' | 'polish' | 'grammar' | 'correction' | 'qa' | 'judge'
  | 'translator-edit' | 'accept' | 'reject' | 'regenerate' | 'mark-complex' | 'unmark-complex' | 'undo' | 'deliver' | 'discard' | 'reviewer-edit' | 'join'

export interface MemoryMatch {
  kind: 'exact' | 'fuzzy' | 'structural'
  score: number
  source: string
  target: string
  reviewed: boolean
  documentId: string
  segmentId: string
  values?: { memory: string[]; sentence: string[] }
}

export interface Score {
  score: number
  reason: string
}

/** In the order the judgment line shows them; fidelity and correctness are missing from judgments made before they existed. */
export const JUDGE_CRITERIA = ['accuracy', 'fidelity', 'terminology', 'register', 'fluency', 'correctness'] as const
export type JudgeCriterion = (typeof JUDGE_CRITERIA)[number]

export interface Judgment {
  model: string
  judgments: { accuracy: Score; fidelity?: Score; terminology: Score; register: Score; fluency: Score; correctness?: Score } | null
  notJudged: string | null
  at: number
}

export interface ProposalOrigin {
  draftEngine: 'deepl' | 'anthropic' | 'memory'
  draftReason: string | null
  stage: StepStage
  engine: Engine
  model: string | null
  effort: AiEffort | null
  note: string | null
  mode: TranslationMode
}

export type TranslationMode = 'quick' | 'normal' | 'refined'
export type SegmentStatus =
  | 'no-proposal' | 'generating' | 'proposed' | 'failed' | 'rejected'
  | 'queued' | 'waiting' | 'delivered' | 'in-document' | 'skipped'

export interface Span {
  start: number
  end: number
}

/** Italics, bold and footnote marks inside a text: characters `start`..`end` (design D11 of add-portal-final-pdf). */
export type EmphasisStyle = 'italic' | 'bold' | 'bold-italic' | 'superscript'
export interface Emphasis extends Span {
  style: EmphasisStyle
}

export interface ComplexMark {
  reason: string
  by: 'analysis' | 'draft-check' | 'critique' | 'judge' | 'translator'
  at: number
}

export interface SegmentView {
  id: string
  order: number
  page: number
  kind: SegmentKind
  text: string
  /** The source's italics, bold and footnote marks. */
  spans: Emphasis[]
  words: number
  status: SegmentStatus
  stage: StepStage | null
  /** A new version is being generated, whatever the delivery state; missing from an older backend (change show-regeneration-of-delivered-segments). */
  generating?: boolean
  /** The judge's follow-up of the current version, queued or under way: the version stays usable meanwhile. Missing from older servers. */
  followUp?: { why: string | null; queuedAt: number } | null
  proposal: {
    version: number
    text: string | null
    spans?: Emphasis[]
    origin: ProposalOrigin | null
    versionReason: string | null
    judgment: Judgment | null
    matches: Array<{ sentence: string; matches: MemoryMatch[] }>
    reinforced: 'no' | 'auto' | 'translator'
    refined: boolean
    failure: { reason: string; stage: StepStage | null; at: number } | null
    stale: { reason: string; at: number } | null
  } | null
  complex: ComplexMark | null
  flags: Flag[]
  level: FlagLevel | null
  /** The current version's critique findings its text does not answer, most severe first; missing from an older backend. */
  openFindings?: OpenFinding[]
  updated: { seenVersion: number; reason: string | null } | null
  editDraft: { text: string; spans?: Emphasis[]; baseVersion: number; updatedAt: number } | null
  accepted: { text: string; spans?: Emphasis[]; at: number; by: string; version: number } | null
  delivery: { state: 'none' | 'queued' | 'writing' | 'delivered' | 'in-document' | 'skipped'; dueAt: number | null; waitingFor: string | null; replacing: boolean }
  link: { paragraphIndex: number; by: 'delivery' | 'detected' | 'manual' } | null
  /** Whether the client's portal shows this segment's paragraph. */
  clientVisible: boolean
  /**
   * Who is working on it now and who sent it (change add-parallel-translators); `mine` for the viewer's own. Held or
   * sent by another translator, it opens read-only. Missing from an older backend.
   */
  claim?: PersonRef | null
  owner?: PersonRef | null
  suggestion: { text: string; reason: string; kind: 'substitution' | 'regeneration'; at: number } | null
  highlights: {
    glossary: Array<{ entryId: string; source: string; target: string; required: boolean; inSource: Span[]; inProposal: Span[] }>
    memory: Array<{ kind: string; score: number; inSource: Span[]; inProposal: Span[] }>
    values: { inSource: Span[]; inProposal: Span[] }
  }
}

export interface JobView {
  id: string
  kind: 'session' | 'run'
  status: string
  endReason: string | null
  done: number
  total: number
  current: { segmentIds: string[]; stage: StepStage | null } | null
  queued: string[]
  startedBy: string
  createdAt: number
  finishedAt: number | null
}

export interface DeliveryStatus {
  enabled: boolean
  cursor: string | null
  waiting: string[]
  pending: Array<{ segmentId: string; dueAt: number | null }>
  paused: { reason: string; message: string; at: number } | null
}

export interface TokenSpend {
  inputTokens: number
  outputTokens: number
  usd: number
}

export interface SpendView {
  budgetUsd: number
  spentUsd: number
  remainingUsd: number
  models: Array<{ model: string } & TokenSpend>
  deepl: { characters: number; usd: number }
  judge: TokenSpend
}

/** A translator as another sees them: the alias, and whether it is the viewer. */
export interface PersonRef {
  alias: string
  mine: boolean
}

/** One translator's credited words of the original: total (accepted) and today's (first green today). */
export interface TranslatorWords {
  alias: string
  words: number
  today: number
}

export interface WorkspaceView {
  segments: SegmentView[]
  /** The first segment awaiting a decision that no other translator holds or sent. */
  current: string | null
  /** The viewer's own credited words (change add-parallel-translators); missing from an older backend. */
  myWords?: { words: number; today: number }
  ready: number
  generating: number
  counts: Record<FlagLevel, number>
  job: JobView | null
  delivery: DeliveryStatus
  spend: SpendView
  /** Whether to show the spend (`PORTAL_SHOW_SPEND` on the backend): hidden by default, and when the backend predates the flag. */
  spendVisible?: boolean
  pendingSuggestions: number
  mode: TranslationMode
  /** Drafting waits for the glossary to be confirmed; missing from an older backend, which never waits. */
  needsGlossaryConfirmation?: boolean
  glossaryConfirmation?: GlossaryConfirmation | null
  /** How far the source is prepared: the session ends at the last prepared segment and goes on when the next stretch is confirmed. */
  source: {
    remainingAhead: number
    aheadTarget: number
    nextFrom: number | null
    open: { from: number; to: number; status: 'extracting' | 'review' | 'failed' } | null
    prepared: { pages: number; of: number }
    pages: number
  }
}

export interface Finding {
  findingId: string
  segmentId: string
  category: string
  severity: 'minor' | 'moderate' | 'major' | 'critical'
  issue: string
  fix: string
}

/** A criterion a judge's follow-up scored lower than the version it revised, and whether that counted for the discard. */
export interface ScoreDrop {
  criterion: string
  from: number
  to: number
  counted: boolean
  why: string
  quotes: { both: string[]; followUpOnly: string[]; revisedOnly: string[] }
}

/** A critique finding the revision did not apply: below its threshold, or declined with a reason. */
export interface OpenFinding extends Finding {
  /** `judge`: the judge's reason on a discarded follow-up, about wording this version shares with it (change attribute-follow-up-score-drops). */
  state: 'below-threshold' | 'declined' | 'judge'
  declinedReason: string | null
  /** The judge's verdict on the final text; the backend leaves out resolved ones, so this is "present" or missing. */
  verified?: 'present' | 'resolved'
}

export interface DiffPart {
  op: 'same' | 'removed' | 'added'
  text: string
}

export interface StepView {
  id: string
  segmentId: string
  proposalVersion: number
  seq: number
  stage: StepStage
  engine: Engine
  modelRequested: string | null
  modelServed: string | null
  fallbackRan: boolean
  effort: AiEffort | null
  inputText: string | null
  outputText: string | null
  changed: boolean
  status: 'ok' | 'no-changes' | 'failed' | 'declined-by-model' | 'skipped-budget' | 'retried'
  reason: string | null
  findings: Finding[]
  applied: string[]
  /** `decision`: the decided finding a judge's follow-up declined this one on; missing from an older backend (change keep-declined-findings-in-repair). */
  declined: Array<{ findingId: string; reason: string; decision?: string | null }>
  /** What the version a judge's follow-up revised had declined, as it received it. */
  decisions?: Array<{ findingId: string; stage: 'revision' | 'correction'; issue: string; fix: string; reason: string }>
  /** A judge's follow-up judgment: each criterion scored lower than on the version it revised, and whether the drop counted; missing elsewhere and from an older backend (change attribute-follow-up-score-drops). */
  drops?: ScoreDrop[]
  note: string | null
  /** What a polish change was for; missing on other steps and from an older backend. */
  changeKind?: 'coherence' | 'correctness' | null
  judgment: Judgment['judgments']
  terms: Array<{ source: string; target: string }>
  complexity: { level: 'normal' | 'high'; reason: string } | null
  flags: Flag[]
  actorAlias: string | null
  costUsd: number | null
  /** How many segments shared the request, when several did: `costUsd` is then this segment's share (change cut-pipeline-cost). */
  sharedBy?: number
  startedAt: number
  finishedAt: number
  diff: DiffPart[] | null
}

export interface SegmentHistory {
  versions: Array<{ version: number; steps: StepView[] }>
}

export interface GlossaryEntry {
  id: string
  source: string
  target: string
  note: string
  required: boolean
  variants: string[]
  properNoun: boolean
  origin: 'analysis' | 'translator' | 'operator' | 'suggestion'
  edited: boolean
}

export interface TranslationSettings {
  sourceLanguage: string | null
  targetLanguage: string | null
  mode: TranslationMode
  style: string
  audience: string
  translatorNotes: boolean
  freeRestructuring: boolean
}

export interface SetupView {
  settings: TranslationSettings
  ready: boolean
  analysisStatus: 'none' | 'running' | 'ready' | 'failed'
  analysisError: string | null
  analysis: { summary: string; toneAndStyle: string; challenges: Array<{ passage: string; type: string; approach: string }> } | null
  glossary: GlossaryEntry[]
  complexMarks: Array<{ segmentId: string } & ComplexMark>
  spend: SpendView
  /** Missing from an older backend. */
  glossaryConfirmation?: GlossaryConfirmation | null
  needsGlossaryConfirmation?: boolean
  /** The judge's audit of the latest analysis's glossary; missing from an older backend, null before any. */
  glossaryAudit?: GlossaryAudit | null
}

export interface GlossaryAudit {
  analysisVersion: number
  status: 'running' | 'done' | 'failed' | 'skipped'
  reason: string | null
  model: string | null
  at: number
  doubts: Array<{ entryId: string; concern: string; alternative: string }>
}

/** Who confirmed a document's glossary before its first draft, and when. */
export interface GlossaryConfirmation {
  at: number
  byTokenId: string | null
  byAlias: string
  byRole: 'translator' | 'operator'
  glossaryVersion: number
  entries: number
}

export interface TermSuggestion {
  kind: 'new-term' | 'correction'
  target: string
  fromSegmentId: string
  replaced: string | null
  segments: number
  status: 'pending' | 'accepted' | 'rejected'
  at: number
}

export interface TermView {
  id: string
  source: string
  glossary: { id: string; target: string } | null
  renderings: Array<{ target: string; segmentIds: string[] }>
  unresolved: string[]
  drift: boolean
  dismissed: boolean
  suggestion: TermSuggestion | null
}

export interface ActivityEntry {
  id: string
  action: string
  target: { kind: string; id?: string; index?: number }
  before: unknown
  after: unknown
  actorAlias: string
  actorRole: string
  at: number
}

export interface AiEventHandlers {
  /** A segment's proposal, acceptance or delivery changed. */
  onAiSegment: (payload: { segmentId: string; status: string; stage: StepStage | null }) => void
  /** A job started, moved on or ended. */
  onAiJob: (payload: { id: string; kind: string; status: string; stage: StepStage | null; segmentIds: string[]; done: number; total: number }) => void
  /** The source, the analysis, the glossary, the spend, the delivery state or the terminology changed. */
  onAiDocument: (payload: { what: 'source' | 'analysis' | 'glossary' | 'spend' | 'delivery' | 'terminology' | 'build' }) => void
  /** A segment was claimed by a translator (`holder`) or released (null). */
  onAiClaim: (payload: { segmentId: string; holder: PersonRef | null }) => void
  /** The viewer's own credited words changed. */
  onAiMyWords: (payload: { words: number; today: number }) => void
}

// ---------------------------------------------------------------- final PDF

export interface BuildPageReport {
  page: number
  step: { name: 'original' | 'letter-spacing' | 'size' | 'leading'; tracking: number; size: number; leading: number } | null
  overflow: Array<{ lines: number; text: string }>
  /** `code` is what the portal words; reports from before the codes have only the English `reason`. */
  kept: Array<{ code?: BuildKeptCode; reason: string; text: string }>
  /** Contents entries set on more lines than the original's, and how far entries moved down, in points; absent when none. */
  entriesGrown?: number
  entriesShifted?: number
}

export type BuildKeptCode =
  | 'layout-unreadable'
  | 'running-head-waiting'
  | 'no-segment'
  | 'excluded'
  | 'not-accepted'
  | 'no-font'
  | 'word-wider-than-cell'
  | 'word-wider-than-line'

export interface BuildReport {
  pages: BuildPageReport[]
  fonts: Array<{ original: string; family: string | null; face: string | null; ratio: number | null; by: 'measured' | 'operator' | null }>
  untranslated: string[]
  changedInDoc: string[]
  emphasisNotSet: string[]
  runningHeadsWaiting: string[]
  notes: string[]
  /** The notes as codes the portal words; absent in reports from before the codes. */
  noteCodes?: Array<'index-not-sorted'>
  /** Page labels in kept text (a slug line's "Seite 1"), set in the target language or kept; absent in reports from before them. */
  pageLabels?: {
    set: Array<{ from: string; to: string; pages: number }>
    notSet: Array<{ page: number; text: string; code: BuildPageLabelCode }>
  }
  partial: boolean
}

export type BuildPageLabelCode = 'page-label-unknown-language' | 'no-font'

/** A build of the final PDF: the translation set page by page like the original (add-portal-final-pdf). */
export interface BuildView {
  id: string
  status: 'running' | 'done' | 'failed'
  pages: number
  pagesDone: number
  partial: boolean
  startedBy: string
  /** Started with the operator token rather than a portal link. */
  startedByOperator: boolean
  createdAt: number
  finishedAt: number | null
  error: string | null
  report: BuildReport | null
}

export interface FinalPdfSettings {
  fonts: Record<string, string>
  runningHeads: Record<string, string>
  families: Array<{ family: string; class: string }>
}
