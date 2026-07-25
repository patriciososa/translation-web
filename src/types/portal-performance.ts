/** A translator's performance report, as the backend serves it (api/src/portal/performance/types.ts). */

/** In the order the report shows them: the kinds that correct an error, then those of style. */
export const CHANGE_KINDS = ['meaning', 'grammar', 'terminology', 'native voice', 'preference'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]
export const ERROR_KINDS: readonly ChangeKind[] = ['meaning', 'grammar', 'terminology']

export type KindCounts = Record<ChangeKind, number>
export interface WordShare {
  changedWords: number
  words: number
}

export interface PerformanceFigures {
  measured: { from: number; to: number; paragraphs: number; adaptation: number; reviewerTranslated: number }
  kept: WordShare
  along: Array<WordShare & { from: number; to: number }>
  /** Paragraphs by share changed: 0, up to 10 %, up to 20 %, up to 40 %, more. */
  spread: number[]
  kinds: { counts: KindCounts; unclassified: number }
  focus: { translator: KindCounts; unclassified: number }
  /** `day`: `YYYY-MM-DD` on the agency's clock. */
  days: Array<{ day: string; edited: number; unchanged: number }>
}

export interface PerformanceReport {
  version: number
  publishedAt: number
  dataAt: number
  figures: PerformanceFigures
  written: {
    conclusions: Record<'kept' | 'along' | 'spread' | 'kinds' | 'focus' | 'days', string>
    examples: Array<{ paragraph: number; kind: ChangeKind; before: string; after: string; reason: string }>
    recommendations: Array<{ kind: ChangeKind; title: string; text: string }>
  }
}
