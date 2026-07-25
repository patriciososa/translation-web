'use client'

import { Check, CheckCheck, EyeOff, MessageSquare, PenLine } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { memo, useRef, useState } from 'react'
import { PortalApiError } from '@/services/portal'
import { paragraphState } from '@/types/portal'
import type { ParagraphState, PortalComment, PortalParagraph, PortalRole } from '@/types/portal'
import type { Emphasis } from '@/types/portal-ai'
import { applyStyle, reanchor } from './ai/emphasis'
import { EmphasisBar } from './ai/segment-editor'
import { DecoratedTextarea } from './ai/text'
import { useParagraphNumber } from './paragraph-number'
import { segmentText } from './text-ranges'

/**
 * Per-state look. Reviewed is green and translated blue — never the same hue —
 * and every state also carries its label and icon, so color is not the only
 * signal.
 */
const STATE_STYLE: Record<ParagraphState, { card: string; badge: string }> = {
  translated: {
    card: 'border-primary/40 bg-primary-soft/60 border-l-4 border-l-primary',
    badge: 'bg-primary text-on-primary',
  },
  reviewed: {
    card: 'border-success/40 bg-success/10 border-l-4 border-l-success',
    badge: 'bg-success text-white dark:text-background',
  },
}

// One check for translated, two for reviewed.
const STATE_ICON: Record<ParagraphState, typeof Check> = {
  translated: Check,
  reviewed: CheckCheck,
}

interface ParagraphCardProps {
  paragraph: PortalParagraph
  comments: PortalComment[]
  role: PortalRole
  busy: boolean
  activeCommentIds: string[]
  /** Reviewer only: there is no manual "translated" (the Google Doc is the translation). */
  onToggle: (index: number, change: { reviewed: boolean }) => void
  /**
   * The source segment this paragraph's translation belongs to, when one is
   * linked to it, and how to read its text (translator and reviewer only).
   */
  sourceSegmentId?: string | undefined
  onLoadSource?: ((segmentId: string) => Promise<{ page: number; text: string }>) | undefined
  /**
   * Reviewer only, on a paragraph written from a translated segment: the text her correction starts from, and saving it,
   * which replaces the paragraph in the Google Doc (change record-reviewer-lessons).
   */
  onLoadCorrection?: ((index: number) => Promise<{ text: string; spans: Emphasis[] }>) | undefined
  onSaveCorrection?: ((index: number, text: string, spans: Emphasis[]) => Promise<void>) | undefined
  /** Pointer over / click on a highlight: the comments covering it and where it is. */
  onHighlightHover: (commentIds: string[] | null, rect: DOMRect | null) => void
  onHighlightOpen: (commentIds: string[], rect: DOMRect) => void
}

/**
 * Memoised: the document re-renders on every hover, popover and live event,
 * and a long one has hundreds of these. Its parent passes stable callbacks and
 * stable empty arrays so that only the cards a change touches render again.
 */
export const ParagraphCard = memo(function ParagraphCard({
  paragraph,
  comments,
  role,
  busy,
  activeCommentIds,
  onToggle,
  sourceSegmentId,
  onLoadSource,
  onLoadCorrection,
  onSaveCorrection,
  onHighlightHover,
  onHighlightOpen,
}: ParagraphCardProps) {
  const t = useTranslations('portal')
  const numberOf = useParagraphNumber()
  const [showOriginal, setShowOriginal] = useState(false)
  // The linked source segment, read only when asked for.
  const [source, setSource] = useState<{ open: boolean; loaded: { page: number; text: string } | null; failed: boolean }>({ open: false, loaded: null, failed: false })
  const toggleSource = () => {
    if (sourceSegmentId === undefined || onLoadSource === undefined) return
    if (source.open) {
      setSource((current) => ({ ...current, open: false }))
      return
    }
    setSource((current) => ({ ...current, open: true, failed: false }))
    if (source.loaded === null) {
      onLoadSource(sourceSegmentId)
        .then((loaded) => setSource((current) => ({ ...current, loaded })))
        .catch(() => setSource((current) => ({ ...current, failed: true })))
    }
  }
  // The reviewer's correction: closed, loading, or open on her text.
  const [correction, setCorrection] = useState<{ text: string; spans: Emphasis[]; saving: boolean } | 'loading' | null>(null)
  const [correctionError, setCorrectionError] = useState<string | null>(null)
  const correctionField = useRef<HTMLTextAreaElement>(null)
  const canCorrect = role === 'reviewer' && sourceSegmentId !== undefined && onLoadCorrection !== undefined && onSaveCorrection !== undefined
  const correctionMessage = (error: unknown) => {
    if (error instanceof PortalApiError && error.status === 409) {
      if (/reload/i.test(error.message)) return t('correction.reload')
      if (/Google Doc/.test(error.message)) return t('correction.notCorrectable')
      if (/being written/.test(error.message)) return t('correction.writing')
    }
    return t('correction.failed')
  }
  const openCorrection = () => {
    if (!canCorrect) return
    setCorrection('loading')
    setCorrectionError(null)
    onLoadCorrection(paragraph.index)
      .then((loaded) => setCorrection({ text: loaded.text, spans: loaded.spans, saving: false }))
      .catch((error: unknown) => {
        setCorrection(null)
        setCorrectionError(correctionMessage(error))
      })
  }
  const saveCorrection = () => {
    if (!canCorrect || correction === null || correction === 'loading' || correction.text.trim() === '') return
    const { text, spans } = correction
    setCorrection({ text, spans, saving: true })
    setCorrectionError(null)
    onSaveCorrection(paragraph.index, text, spans)
      .then(() => setCorrection(null))
      .catch((error: unknown) => {
        setCorrection({ text, spans, saving: false })
        setCorrectionError(correctionMessage(error))
      })
  }

  // Everything shown is in the Google Doc, so it is translated or reviewed.
  const state: ParagraphState = paragraphState(paragraph)
  const Icon = STATE_ICON[state]
  const segments = segmentText(paragraph.currentText, comments)
  const changed = comments.filter((c) => c.anchorStatus === 'changed').length
  const hasOriginal = paragraph.originalText !== '' && paragraph.originalText !== paragraph.currentText

  return (
    <article
      id={`paragraph-${paragraph.index}`}
      aria-label={t('paragraphLabel', { number: numberOf(paragraph.index) })}
      // content-visibility: off-screen cards skip layout and paint; the
      // intrinsic size is a first guess, then the browser remembers the real one.
      className={`rounded-lg border p-4 shadow-soft transition-colors [contain-intrinsic-size:auto_160px] [content-visibility:auto] sm:p-5 ${STATE_STYLE[state].card}`}
    >
      <header className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-muted">{t('paragraphLabel', { number: numberOf(paragraph.index) })}</span>
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${STATE_STYLE[state].badge}`}>
          <Icon aria-hidden="true" className="size-3.5" />
          {t(`state.${state}`)}
        </span>
        {paragraph.hidden === true && (
          // Only translator and reviewer get here: a client's portal does not show the paragraph.
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-secondary px-2 py-0.5 font-semibold text-foreground-secondary">
            <EyeOff aria-hidden="true" className="size-3.5" />
            {t('hiddenFromClient')}
          </span>
        )}
        {comments.length > 0 && (
          // Same pastel as the highlighted text it counts.
          <span className="inline-flex items-center gap-1 rounded-full bg-highlight px-2 py-0.5 font-medium text-on-highlight">
            <MessageSquare aria-hidden="true" className="size-3.5" />
            {t('commentCount', { count: comments.length })}
          </span>
        )}
        {changed > 0 && (
          <span className="text-warning" title={t('textChangedHint')}>
            · {t('textChanged')} ({changed})
          </span>
        )}
      </header>

      {/* Only the paragraph's text lives in here: selection offsets are counted
          against this element's textContent, which must equal currentText. */}
      <p
        data-paragraph-text={paragraph.index}
        className="whitespace-pre-wrap text-[15px] leading-7 text-foreground"
      >
        {segments.map((segment) =>
          segment.commentIds.length === 0 ? (
            <span key={segment.start}>{segment.text}</span>
          ) : (
            <mark
              key={segment.start}
              tabIndex={0}
              role="button"
              aria-label={t('commentCount', { count: segment.commentIds.length })}
              className={`cursor-pointer rounded-[3px] px-px text-on-highlight decoration-on-highlight/70 underline-offset-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent ${
                segment.commentIds.length > 1 ? 'bg-highlight-strong' : 'bg-highlight'
              } ${segment.commentIds.some((id) => activeCommentIds.includes(id)) ? 'underline decoration-2' : ''}`}
              onMouseEnter={(event) => onHighlightHover(segment.commentIds, event.currentTarget.getBoundingClientRect())}
              onMouseLeave={() => onHighlightHover(null, null)}
              onClick={(event) => onHighlightOpen(segment.commentIds, event.currentTarget.getBoundingClientRect())}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onHighlightOpen(segment.commentIds, event.currentTarget.getBoundingClientRect())
                }
              }}
            >
              {segment.text}
            </mark>
          ),
        )}
      </p>

      {showOriginal && hasOriginal && (
        <div className="mt-3 rounded-md border border-dashed border-border-strong bg-surface/70 p-3 text-sm text-foreground-secondary">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('original')}</p>
          <p className="whitespace-pre-wrap">{paragraph.originalText}</p>
        </div>
      )}

      {source.open && (
        <div className="mt-3 rounded-md border border-dashed border-border-strong bg-surface/70 p-3 text-sm text-foreground-secondary">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
            {source.loaded === null ? t('ai.source') : t('ai.sourceOfParagraph', { page: source.loaded.page })}
          </p>
          {source.failed ? (
            <p className="text-error">{t('ai.sourceUnavailable')}</p>
          ) : source.loaded === null ? (
            <div role="status" aria-label={t('loading')} className="h-5 rounded bg-surface-secondary motion-safe:animate-pulse" />
          ) : (
            // The source is text, shown as text.
            <p className="whitespace-pre-wrap">{source.loaded.text}</p>
          )}
        </div>
      )}

      {correction === 'loading' && <div role="status" aria-label={t('loading')} className="mt-3 h-16 rounded bg-surface-secondary motion-safe:animate-pulse" />}
      {correction !== null && correction !== 'loading' && (
        <div className="mt-3 space-y-2">
          <DecoratedTextarea
            ref={correctionField}
            value={correction.text}
            decorations={[]}
            emphasis={correction.spans}
            onChange={(value) => setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, spans: reanchor(current.text, value, current.spans), text: value }))}
            label={t('correction.label', { number: numberOf(paragraph.index) })}
            disabled={correction.saving}
          />
          <EmphasisBar
            lost={0}
            onStyle={(style) => {
              const field = correctionField.current
              if (field === null) return
              setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, spans: applyStyle(current.text, current.spans, field.selectionStart, field.selectionEnd, style) }))
            }}
          />
          <p className="text-xs text-muted">{t('correction.hint')}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={correction.saving || correction.text.trim() === ''}
              onClick={saveCorrection}
              className="inline-flex min-h-9 cursor-pointer items-center rounded-md bg-primary px-3 text-sm font-semibold text-on-primary shadow-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              {correction.saving ? t('correction.saving') : t('correction.save')}
            </button>
            <button
              type="button"
              disabled={correction.saving}
              onClick={() => {
                setCorrection(null)
                setCorrectionError(null)
              }}
              className="inline-flex min-h-9 cursor-pointer items-center rounded-md border border-border-strong bg-surface px-3 text-sm text-foreground-secondary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('correction.cancel')}
            </button>
          </div>
        </div>
      )}
      {correctionError !== null && (
        <p role="alert" className="mt-2 text-sm text-error">
          {correctionError}
        </p>
      )}

      <footer className="mt-3 flex flex-wrap items-center gap-2">
        {sourceSegmentId !== undefined && onLoadSource !== undefined && (
          <button
            type="button"
            className="min-h-9 cursor-pointer rounded-md px-2 text-sm text-foreground-secondary underline-offset-4 hover:underline"
            onClick={toggleSource}
            aria-expanded={source.open}
          >
            {source.open ? t('ai.hideSource') : t('ai.showSource')}
          </button>
        )}
        {hasOriginal && (
          <button
            type="button"
            className="min-h-9 cursor-pointer rounded-md px-2 text-sm text-foreground-secondary underline-offset-4 hover:underline"
            onClick={() => setShowOriginal((v) => !v)}
            aria-expanded={showOriginal}
          >
            {showOriginal ? t('hideOriginal') : t('showOriginal')}
          </button>
        )}
        <span className="flex-1" />
        {canCorrect && correction === null && (
          <button
            type="button"
            disabled={busy}
            onClick={openCorrection}
            className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-border-strong bg-surface px-3 text-sm font-semibold text-foreground-secondary shadow-soft hover:bg-surface-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PenLine aria-hidden="true" className="size-4" />
            {t('correction.correct')}
          </button>
        )}
        {role === 'reviewer' && (
          <ToggleButton
            pressed={paragraph.reviewed}
            disabled={busy}
            onClick={() => onToggle(paragraph.index, { reviewed: !paragraph.reviewed })}
            label={paragraph.reviewed ? t('unmarkReviewed') : t('markReviewed')}
            tone="success"
          />
        )}
      </footer>
    </article>
  )
})

function ToggleButton({
  pressed,
  disabled,
  onClick,
  label,
  tone,
}: {
  pressed: boolean
  disabled: boolean
  onClick: () => void
  label: string
  tone: 'success'
}) {
  const on = tone === 'success' ? 'border-success text-success' : ''
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-9 cursor-pointer items-center rounded-md border bg-surface px-3 text-sm font-semibold shadow-soft transition-colors hover:bg-surface-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 ${
        pressed ? 'border-border-strong text-foreground-secondary' : on
      }`}
    >
      {label}
    </button>
  )
}
