'use client'

import { Check, CheckCheck, EyeOff, MessageSquare, PenLine } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { PortalApiError } from '@/services/portal'
import { paragraphState } from '@/types/portal'
import type { ParagraphState, PortalComment, PortalParagraph, PortalRole } from '@/types/portal'
import type { Emphasis, GlossaryTerm } from '@/types/portal-ai'
import { applyStyle, reanchor } from './ai/emphasis'
import { checkCorrection } from './correction-check'
import { CorrectionCheckPanel } from './correction-check-panel'
import { EmphasisBar } from './ai/segment-editor'
import { DecoratedText, DecoratedTextarea, GLOSSARY_CLASS, glossaryDecorations } from './ai/text'
import type { Decoration } from './ai/text'
import { useParagraphNumber } from './paragraph-number'
import { segmentText } from './text-ranges'

/**
 * A slice of the paragraph's text (starting at `start` in it) with the glossary underlines that fall in it, as inner
 * elements only: the characters, and so the offsets comments are counted by, stay the same (design D3).
 */
function withGlossary(text: string, start: number, terms: Decoration[]): ReactNode {
  const end = start + text.length
  const inside = terms.filter((term) => term.start < end && term.end > start)
  if (inside.length === 0) return text
  const cuts = [...new Set([start, end, ...inside.flatMap((term) => [term.start, term.end])])].filter((at) => at >= start && at <= end).sort((a, b) => a - b)
  return cuts.slice(0, -1).map((at, i) => {
    const next = cuts[i + 1]!
    const piece = text.slice(at - start, next - start)
    // Longest first: where two entries overlap, the longer one names the words.
    const term = inside.find((candidate) => candidate.start <= at && candidate.end >= next)
    return term === undefined ? (
      <Fragment key={at}>{piece}</Fragment>
    ) : (
      <span key={at} title={term.title} className={GLOSSARY_CLASS}>
        {piece}
      </span>
    )
  })
}

/** How long a saved correction shows as pending before the card says the Doc has not shown it yet (design D4). */
const PENDING_CORRECTION_MS = 60_000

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

/** A source segment of the paragraph, shown beside it (change show-source-beside-and-check-corrections). */
export interface ParagraphSource {
  page: number
  text: string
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
  /** Who sent the paragraph's segments, each once (translator and reviewer only; change add-parallel-translators). */
  sentBy?: string | undefined
  /** The glossary entries the paragraph's segments use, underlined (translator and reviewer only; change show-glossary-terms-to-reviewer). */
  glossaryTerms?: GlossaryTerm[] | undefined
  onLoadSource?: ((segmentId: string) => Promise<{ page: number; text: string }>) | undefined
  /**
   * The paragraph's segments' sources, in source order, shown beside it without a click (translator and reviewer, when
   * the view shows them; design D2, D3). Undefined when the view does not; empty when the paragraph has none.
   */
  sources?: ParagraphSource[] | undefined
  /**
   * Reviewer only, on a paragraph written from a translated segment: the text her correction starts from, and saving it,
   * which replaces the paragraph in the Google Doc (change record-reviewer-lessons).
   */
  onLoadCorrection?: ((index: number) => Promise<{ text: string; spans: Emphasis[] }>) | undefined
  onSaveCorrection?: ((index: number, text: string, spans: Emphasis[]) => Promise<{ changed: boolean }>) | undefined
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
  sentBy,
  glossaryTerms,
  onLoadSource,
  sources,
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
  // The reviewer's correction: closed, loading, or open on her text, with the text it started from and whether her
  // check before saving is open (change show-source-beside-and-check-corrections).
  const [correction, setCorrection] = useState<
    { text: string; spans: Emphasis[]; saving: boolean; start: { text: string; spans: Emphasis[] }; checking: boolean } | 'loading' | null
  >(null)
  const [correctionError, setCorrectionError] = useState<string | null>(null)
  const correctionField = useRef<HTMLTextAreaElement>(null)
  // A saved correction on its way to the Google Doc (change show-pending-reviewer-correction): the paragraph's text when
  // it was saved, and whether it has waited too long. It ends as soon as the paragraph's text changes in the portal.
  const [pending, setPending] = useState<{ before: string; late: boolean } | null>(null)
  if (pending !== null && paragraph.currentText !== pending.before) setPending(null)
  const waiting = pending !== null && !pending.late
  const skeletonLines = Math.max(2, Math.ceil(paragraph.currentText.length / 90))
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(() => setPending((current) => (current === null ? null : { ...current, late: true })), PENDING_CORRECTION_MS)
    return () => window.clearTimeout(timer)
  }, [waiting])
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
      .then((loaded) => setCorrection({ text: loaded.text, spans: loaded.spans, saving: false, start: loaded, checking: false }))
      .catch((error: unknown) => {
        setCorrection(null)
        setCorrectionError(correctionMessage(error))
      })
  }
  const saveCorrection = () => {
    if (!canCorrect || correction === null || correction === 'loading' || correction.text.trim() === '') return
    const { text, spans } = correction
    const before = paragraph.currentText
    setCorrection({ ...correction, saving: true })
    setCorrectionError(null)
    onSaveCorrection(paragraph.index, text, spans)
      .then(({ changed }) => {
        setCorrection(null)
        // Only a change of the text is waited for: an emphasis-only correction never changes what the portal shows.
        if (changed && text !== before) setPending({ before, late: false })
      })
      .catch((error: unknown) => {
        setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, saving: false }))
        setCorrectionError(correctionMessage(error))
      })
  }

  // The glossary's underlines, with the Workspace's look and tooltip (change show-glossary-terms-to-reviewer).
  const terms = role === 'client' ? undefined : glossaryTerms
  const termTitle = useCallback(
    (entry: GlossaryTerm) => t(entry.required ? 'ai.highlight.glossaryRequired' : 'ai.highlight.glossary', { source: entry.source, target: entry.target }),
    [t],
  )
  const textTerms = useMemo(
    () => (terms === undefined || terms.length === 0 ? [] : glossaryDecorations(paragraph.currentText, terms, 'target', termTitle)),
    [paragraph.currentText, terms, termTitle],
  )
  const correctionText = correction === null || correction === 'loading' ? null : correction.text
  const correctionTerms = useMemo(
    () => (terms === undefined || terms.length === 0 || correctionText === null ? [] : glossaryDecorations(correctionText, terms, 'target', termTitle)),
    [correctionText, terms, termTitle],
  )
  // Beside the paragraph: every source of it, each with its glossary terms underlined.
  const beside = sources !== undefined && sources.length > 0
  const besideTerms = useMemo(
    () => (sources ?? []).map((item) => (terms === undefined || terms.length === 0 ? [] : glossaryDecorations(item.text, terms, 'source', termTitle))),
    [sources, terms, termTitle],
  )
  const sourceText = source.loaded?.text ?? null
  const sourceTerms = useMemo(
    () => (terms === undefined || terms.length === 0 || sourceText === null ? [] : glossaryDecorations(sourceText, terms, 'source', termTitle)),
    [sourceText, terms, termTitle],
  )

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
        {sentBy !== undefined && role !== 'client' && <span className="text-foreground-secondary">{t('sentBy', { alias: sentBy })}</span>}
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

      <div className={beside ? 'grid gap-3 xl:grid-cols-2 xl:gap-6' : undefined}>
        {beside && (
          // Outside the paragraph's text element: comment offsets count only the translation (design D3).
          <aside className="rounded-md border border-dashed border-border-strong bg-surface/70 p-3 text-sm text-foreground-secondary">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
              {sources[0]!.page === sources.at(-1)!.page
                ? t('ai.sourceOfParagraph', { page: sources[0]!.page })
                : t('ai.sourceOfParagraphPages', { from: sources[0]!.page, to: sources.at(-1)!.page })}
            </p>
            {sources.map((item, position) => (
              <div key={position} className={position === 0 ? undefined : 'mt-3'}>
                <DecoratedText text={item.text} decorations={besideTerms[position] ?? []} />
              </div>
            ))}
          </aside>
        )}
        <div className="min-w-0">
        {waiting ? (
          // In place of the old text, so nothing is commented or reviewed on it; about its height, so the page does not jump.
          <div role="status" aria-label={t('correction.pending')}>
            <div aria-hidden="true" className="space-y-2 py-1.5">
              {Array.from({ length: skeletonLines }, (_, line) => (
                <div key={line} className={`h-4 rounded bg-surface-secondary motion-safe:animate-pulse ${line === skeletonLines - 1 ? 'w-2/3' : 'w-full'}`} />
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">{t('correction.pending')}</p>
          </div>
        ) : (
          /* Only the paragraph's text lives in here: selection offsets are counted
              against this element's textContent, which must equal currentText. */
          <p
            data-paragraph-text={paragraph.index}
            className="whitespace-pre-wrap text-[15px] leading-7 text-foreground"
          >
            {segments.map((segment) =>
              segment.commentIds.length === 0 ? (
                <span key={segment.start}>{withGlossary(segment.text, segment.start, textTerms)}</span>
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
                  {withGlossary(segment.text, segment.start, textTerms)}
                </mark>
              ),
            )}
          </p>
        )}
        {pending?.late === true && <p className="mt-2 text-sm text-foreground-secondary">{t('correction.late')}</p>}

        {showOriginal && hasOriginal && (
          <div className="mt-3 rounded-md border border-dashed border-border-strong bg-surface/70 p-3 text-sm text-foreground-secondary">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('original')}</p>
            <p className="whitespace-pre-wrap">{paragraph.originalText}</p>
          </div>
        )}

        {!beside && source.open && (
          <div className="mt-3 rounded-md border border-dashed border-border-strong bg-surface/70 p-3 text-sm text-foreground-secondary">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
              {source.loaded === null ? t('ai.source') : t('ai.sourceOfParagraph', { page: source.loaded.page })}
            </p>
            {source.failed ? (
              <p className="text-error">{t('ai.sourceUnavailable')}</p>
            ) : source.loaded === null ? (
              <div role="status" aria-label={t('loading')} className="h-5 rounded bg-surface-secondary motion-safe:animate-pulse" />
            ) : (
              // The source is text, shown as text, with the glossary's terms underlined.
              <DecoratedText text={source.loaded.text} decorations={sourceTerms} />
            )}
          </div>
        )}

        {correction === 'loading' && <div role="status" aria-label={t('loading')} className="mt-3 h-16 rounded bg-surface-secondary motion-safe:animate-pulse" />}
        {correction !== null && correction !== 'loading' && (
          <div className="mt-3 space-y-2">
            <DecoratedTextarea
              ref={correctionField}
              value={correction.text}
              decorations={correctionTerms}
              emphasis={correction.spans}
              onChange={(value) => setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, spans: reanchor(current.text, value, current.spans), text: value }))}
              label={t('correction.label', { number: numberOf(paragraph.index) })}
              disabled={correction.saving && !correction.checking}
              readOnly={correction.checking}
            />
            {correction.checking ? (
              <CorrectionCheckPanel
                start={correction.start.text}
                text={correction.text}
                saving={correction.saving}
                onFix={(fixed) => setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, spans: reanchor(current.text, fixed, current.spans), text: fixed }))}
                onSave={saveCorrection}
                onBack={() => {
                  setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, checking: false }))
                  correctionField.current?.focus()
                }}
              />
            ) : (
              <>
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
                    onClick={() => {
                      // Saved at once unless her edit introduced a slip (change save-correction-without-review-step).
                      if (checkCorrection(correction.start.text, correction.text).slips.length === 0) {
                        saveCorrection()
                        return
                      }
                      setCorrectionError(null)
                      setCorrection((current) => (current === null || current === 'loading' ? current : { ...current, checking: true }))
                    }}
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
              </>
            )}
          </div>
        )}
        {correctionError !== null && (
          <p role="alert" className="mt-2 text-sm text-error">
            {correctionError}
          </p>
        )}

        </div>
      </div>

      <footer className="mt-3 flex flex-wrap items-center gap-2">
        {!beside && sourceSegmentId !== undefined && onLoadSource !== undefined && (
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
            disabled={busy || waiting}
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
            disabled={busy || waiting}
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
