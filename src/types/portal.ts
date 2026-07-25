/**
 * Translation status portal payloads, mirroring api/src/portal/types.ts and
 * the PortalSnapshot served by GET /api/portal/me. Times are epoch millis.
 */

export type PortalRole = 'client' | 'translator' | 'reviewer'
export type PortalLocale = 'es' | 'en' | 'fr'
export type ParagraphState = 'translated' | 'reviewed'

export interface PortalParagraph {
  index: number
  originalText: string
  originalWords: number
  currentText: string
  present: boolean
  translated: boolean
  translatedAt: number | null
  translatedBy: string | null
  reviewed: boolean
  reviewedAt: number | null
  reviewedBy: string | null
  /**
   * Hidden from the client by the translator. A client link receives only its
   * position (empty text) and does not show it; the other roles see it marked.
   */
  hidden?: boolean
}

export interface PortalProgress {
  totalWords: number
  translatedWords: number
  reviewedWords: number
}

export interface PortalComment {
  id: string
  paragraphIndex: number
  start: number
  end: number
  quote: string
  text: string
  authorAlias: string
  authorRole: PortalRole
  mine: boolean
  createdAt: number
  editedAt: number | null
  anchorStatus: 'ok' | 'changed'
  /** Null while open; set when the translator or reviewer marks it done. */
  resolvedAt: number | null
  resolvedByAlias: string | null
  resolvedByRole: PortalRole | null
  resolution: string | null
}

export type CommentEventKind = 'created' | 'edited' | 'deleted' | 'resolved' | 'reopened'

export type AuditAction =
  | 'comment.created'
  | 'comment.edited'
  | 'comment.deleted'
  | 'comment.resolved'
  | 'comment.reopened'
  | 'paragraph.translated'
  | 'paragraph.reviewed'
  /** The system cancelled a review because the paragraph's text changed. */
  | 'paragraph.review-cleared'

export interface PortalAuditEntry {
  id: string
  action: AuditAction
  target: { kind: 'comment'; id: string } | { kind: 'paragraph'; index: number }
  before: unknown
  after: unknown
  actorAlias: string
  actorRole: PortalRole | 'operator' | 'system'
  at: number
}

export interface PortalSnapshot {
  viewer: { role: PortalRole; alias: string; locale: PortalLocale }
  document: {
    id: string
    title: string
    lastSyncedAt: number
    syncError: boolean
    /** The linked project's delivery date (on the agency's clock), or null. Absent from older backends. */
    dueDate?: number | null
    /**
     * The translator's daily word target (translator links only; null without a
     * delivery date or a prepared source; absent for other roles and older backends).
     * Today's words are `progress.translatedWords - baselineWords`.
     */
    dailyTarget?: PortalDailyTarget | null
    paragraphs: PortalParagraph[]
  }
  progress: PortalProgress
  comments: PortalComment[]
  /** AI translation, for the translator's link only. Absent for the other roles and from older backends. */
  ai?: import('./portal-ai').PortalAiInfo
}

/** A paragraph in the Google Doc is translated text; the reviewer marks it reviewed. */
export function paragraphState(paragraph: PortalParagraph): ParagraphState {
  return paragraph.reviewed ? 'reviewed' : 'translated'
}

/** Today's word target on the agency's clock, fixed for the day (change add-translator-daily-target). */
export interface PortalDailyTarget {
  targetWords: number
  /** Words counted as translated before today. */
  baselineWords: number
  /** The day the translation should be finished (delivery date minus the review days), YYYY-MM-DD. */
  targetDay: string
  /** When today ends: the portal reloads its figures then. */
  dayEndsAt: number
  /** Of today's words, the viewing translator's own; only on a document with several translators. */
  mine?: number
}
