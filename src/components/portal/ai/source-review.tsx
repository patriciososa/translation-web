'use client'

import { Check, Circle, CircleAlert, LoaderCircle, Merge, Scissors } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PortalClient } from '@/services/portal'
import type { Emphasis, SourceSegment, SourceView, StretchEstimate } from '@/types/portal-ai'
import { applyStyle, coversWholeText, wholeFace } from './emphasis'
import { DecoratedText } from './text'
import { RowSkeleton, ToolButton } from './pieces'

/**
 * The review of the source's segmentation, before it is confirmed (spec
 * portal-source-document): every segment beside its page of the PDF, with the
 * flags the check against the PDF's own text raised. The translator edits,
 * merges, splits and excludes segments, clears each flag once checked, and
 * confirms — after which the source is frozen.
 */
export function SourceReview({
  client,
  documentId,
  version,
  onConfirmed,
  onError,
}: {
  client: PortalClient
  documentId: string
  /** Bumped when the source changes on the server (extraction finished). */
  version: number
  onConfirmed: () => void
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const [source, setSource] = useState<SourceView | null>(null)
  const [missing, setMissing] = useState(false)
  const [pdf, setPdf] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const load = useCallback(async () => {
    try {
      setSource(await client.sourceView(documentId))
      setMissing(false)
    } catch (error) {
      setMissing(true)
      onError(error)
    }
  }, [client, documentId, onError])

  useEffect(() => {
    let current = true
    client
      .sourceView(documentId)
      .then((view) => {
        if (!current) return
        setSource(view)
        setMissing(false)
      })
      .catch((error: unknown) => {
        if (!current) return
        setMissing(true)
        onError(error)
      })
    return () => {
      current = false
    }
  }, [client, documentId, onError, version])

  // The PDF is fetched with the link token in a header and shown from an
  // object URL: the token is never part of an address.
  const sourceId = source?.id ?? null
  useEffect(() => {
    if (sourceId === null) return
    let url: string | null = null
    let current = true
    client
      .sourcePdfUrl(documentId)
      .then((created) => {
        if (current) {
          url = created
          setPdf(created)
        } else URL.revokeObjectURL(created)
      })
      .catch(() => undefined)
    return () => {
      current = false
      if (url !== null) URL.revokeObjectURL(url)
    }
  }, [client, documentId, sourceId])

  const run = async (work: () => Promise<SourceView>) => {
    setBusy(true)
    try {
      setSource(await work())
    } catch (error) {
      onError(error)
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (missing) return <p className="rounded-lg border border-border bg-surface p-6 text-center text-foreground-secondary">{t('sourceMissing')}</p>
  if (source === null) return <RowSkeleton rows={8} label={t('loadingSource')} />

  const start = (range: { from?: number; to: number }) => run(() => client.startStretch(documentId, range))
  const header = <Stretches source={source} />

  if (source.status === 'uploaded') {
    return (
      <div className="space-y-3">
        {header}
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-foreground-secondary">{t('nothingPrepared', { pages: source.pages })}</p>
        <StretchForm client={client} documentId={documentId} source={source} busy={busy} onStart={start} onError={onError} />
      </div>
    )
  }
  if (source.status === 'extracting') {
    const open = source.stretches.at(-1)
    return (
      <div className="space-y-3">
        {header}
        <div role="status" className="rounded-lg border border-border bg-surface p-6 text-center">
          {open !== undefined && <p className="text-sm text-foreground-secondary">{t('stretchPages', { from: open.from, to: open.to })}</p>}
          <p className="font-semibold text-foreground">{t('extracting', { done: source.extraction.done, total: source.extraction.ranges, pages: open === undefined ? source.pages : open.to - open.from + 1 })}</p>
          <div className="mx-auto mt-3 h-2 max-w-sm overflow-hidden rounded-full bg-surface-secondary">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${(source.extraction.done / Math.max(1, source.extraction.ranges)) * 100}%` }} />
          </div>
          <button type="button" onClick={() => void load()} className="mt-3 cursor-pointer text-xs text-primary underline underline-offset-2">
            {t('refresh')}
          </button>
        </div>
      </div>
    )
  }
  if (source.status === 'failed') {
    return (
      <div className="space-y-3">
        {header}
        <p role="alert" className="rounded-lg border border-error/40 bg-error/10 p-6 text-foreground">
          {t('extractionFailed', { reason: source.error ?? '' })}
        </p>
      </div>
    )
  }

  const confirmed = source.status === 'confirmed'
  // The stretch in review is the work to do: the confirmed pages before it are frozen, and shown only on request.
  const open = confirmed ? null : (source.stretches.at(-1) ?? null)
  const inOpen = (segment: SourceSegment) => open === null || (segment.stretch ?? 1) === open.n
  const listed = showAll || open === null ? source.segments : source.segments.filter(inOpen)
  const shown = onlyFlagged ? listed.filter((segment) => segment.flags.length > 0 && !segment.excluded) : listed
  const lastOfOpen = source.segments.at(-1)?.id

  return (
    <div className="space-y-3">
      {header}
      {confirmed && source.canStartStretch && <StretchForm client={client} documentId={documentId} source={source} busy={busy} onStart={start} onError={onError} />}
      <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-soft">
        <span className="font-semibold text-foreground">
          {confirmed ? t('sourceConfirmed', { by: source.confirmedBy ?? '' }) : open !== null && source.stretches.length > 1 ? t('stretchInReview', { from: open.from, to: open.to }) : t('sourceInReview')}
        </span>
        <span className="text-foreground-secondary">{t('sourceCounts', { segments: source.segments.length, words: source.words, total: source.originalTotalWords })}</span>
        {source.skipped.length > 0 && (
          <span className="text-foreground-secondary">{t('skippedItems', { items: source.skipped.map((item) => t('skippedItem', { what: item.what, page: item.page })).join('; ') })}</span>
        )}
        <span className="flex-1" />
        {!confirmed && source.stretches.length > 1 && (
          <label className="flex items-center gap-2 text-foreground-secondary">
            <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
            {t('showAllSegments')}
          </label>
        )}
        {!confirmed && (
          <>
            <label className="flex items-center gap-2 text-foreground-secondary">
              <input type="checkbox" checked={onlyFlagged} onChange={(event) => setOnlyFlagged(event.target.checked)} />
              {t('onlyFlagged', { count: source.flagged })}
            </label>
            <ToolButton
              primary
              // Confirmation is refused while a segment that is to be translated still carries a flag.
              disabled={busy || source.flagged > 0}
              title={source.flagged > 0 ? t('confirmBlocked', { count: source.flagged }) : undefined}
              onClick={() =>
                void run(async () => {
                  const view = await client.confirmSource(documentId)
                  onConfirmed()
                  return view
                })
              }
            >
              <Check aria-hidden="true" className="size-4" />
              {source.stretches.length > 1 ? t('confirmStretch') : t('confirmSource')}
            </ToolButton>
          </>
        )}
      </section>
      {(() => {
        // What the extraction corrected by itself in the segments listed: shown, so nothing changes unseen.
        const ids = new Set(listed.map((segment) => segment.id))
        const made = source.corrections.filter((correction) => ids.has(correction.segmentId))
        return made.length === 0 ? null : (
          <details className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground-secondary">
            <summary className="cursor-pointer">{t('corrections', { count: made.length })}</summary>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {made.map((correction, index) => (
                <li key={index}>{t('correctionItem', { from: correction.from, to: correction.to, id: correction.segmentId })}</li>
              ))}
            </ul>
          </details>
        )
      })()}
      {!confirmed && source.flagged > 0 && <p className="text-sm text-warning">{t('confirmBlocked', { count: source.flagged })}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <ol className="space-y-2">
          {shown.length === 0 && <li className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">{t('noFlagged')}</li>}
          {shown.map((segment) => (
            <SegmentRow
              key={segment.id}
              segment={segment}
              last={segment.id === lastOfOpen}
              editable={!confirmed && inOpen(segment)}
              busy={busy}
              active={segment.id === selected}
              onSelect={() => {
                setSelected(segment.id)
                setPage(segment.page)
              }}
              onEdit={(text) => void run(() => client.editSourceSegment(documentId, segment.id, { text }))}
              onSpans={(spans) => void run(() => client.editSourceSegment(documentId, segment.id, { spans }))}
              onExclude={(excluded) => void run(() => client.editSourceSegment(documentId, segment.id, { excluded }))}
              onMerge={() => void run(() => client.sourceSegmentAction(documentId, segment.id, 'merge'))}
              onSplit={(position) => void run(() => client.sourceSegmentAction(documentId, segment.id, 'split', { position }))}
              onClear={() => void run(() => client.sourceSegmentAction(documentId, segment.id, 'clear-flags'))}
            />
          ))}
        </ol>
        <div className="lg:sticky lg:top-44 lg:self-start">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('pdfPage', { page, pages: source.pages })}</p>
          {pdf === null ? (
            <div className="grid h-[70vh] place-items-center rounded-lg border border-border bg-surface text-sm text-muted">{t('loadingPdf')}</div>
          ) : (
            // The browser's own PDF viewer, at the segment's page. The key makes it follow the page.
            <iframe key={page} title={t('pdfPage', { page, pages: source.pages })} src={`${pdf}#page=${page}`} className="h-[70vh] w-full rounded-lg border border-border bg-surface" />
          )}
        </div>
      </div>
    </div>
  )
}

function SegmentRow({
  segment,
  last,
  editable,
  busy,
  active,
  onSelect,
  onEdit,
  onSpans,
  onExclude,
  onMerge,
  onSplit,
  onClear,
}: {
  segment: SourceSegment
  last: boolean
  editable: boolean
  busy: boolean
  active: boolean
  onSelect: () => void
  onEdit: (text: string) => void
  onSpans: (spans: Emphasis[]) => void
  onExclude: (excluded: boolean) => void
  onMerge: () => void
  onSplit: (position: number) => void
  onClear: () => void
}) {
  const t = useTranslations('portal.ai')
  const [text, setText] = useState(segment.text)
  const [seen, setSeen] = useState(segment.text)
  // Set when the translator tried to mark the whole segment: that is its style, not emphasis.
  const [wholeRefused, setWholeRefused] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const textareaRef = field
  // The server's text replaces the field's when it changed there (a merge, a split).
  if (seen !== segment.text) {
    setSeen(segment.text)
    setText(segment.text)
  }
  const flagged = segment.flags.length > 0 && !segment.excluded
  // The face the whole segment is set in, which no emphasis records: «párrafo · cursiva».
  const face = wholeFace(segment)
  return (
    <li
      className={`rounded-lg border bg-surface p-3 shadow-soft [contain-intrinsic-size:auto_140px] [content-visibility:auto] ${
        flagged ? 'border-warning/60' : active ? 'border-primary' : 'border-border'
      } ${segment.excluded ? 'opacity-60' : ''}`}
    >
      <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs">
        <button type="button" onClick={onSelect} className="cursor-pointer font-semibold text-primary underline underline-offset-2">
          {t('segmentPage', { id: segment.id, page: segment.page })}
        </button>
        <span className="text-muted">
          {t(`kind.${segment.kind}`)}
          {face !== null && ` · ${t(`segmentFace.${face}`)}`}
        </span>
        <span className="text-muted">{t('wordCount', { count: segment.words })}</span>
        {segment.excluded && <span className="font-semibold text-foreground-secondary">{t('excluded')}</span>}
      </div>
      {editable ? (
        <textarea
          ref={field}
          value={text}
          aria-label={t('segmentPage', { id: segment.id, page: segment.page })}
          onFocus={onSelect}
          onChange={(event) => setText(event.target.value)}
          rows={Math.max(2, Math.ceil(text.length / 80))}
          className="block w-full resize-y rounded-md border border-border-strong bg-surface p-2 text-sm leading-6 text-foreground"
        />
      ) : (
        <DecoratedText text={segment.text} decorations={[]} emphasis={segment.spans ?? []} className="text-sm leading-6 text-foreground" />
      )}
      {(segment.spans ?? []).length > 0 && (
        // The emphasis read from the PDF: shown as it is set, each removable before the stretch is confirmed.
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-foreground-secondary">
          <span>{t('emphasisCount', { count: segment.spans!.length })}</span>
          {segment.spans!.map((span, index) => (
            <span key={index} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5">
              <DecoratedText text={segment.text.slice(span.start, span.end)} decorations={[]} emphasis={[{ ...span, start: 0, end: span.end - span.start }]} className="inline max-w-[16rem] truncate" />
              {editable && (
                <button type="button" disabled={busy} className="cursor-pointer text-muted hover:text-foreground" aria-label={t('emphasisRemove')} onClick={() => onSpans(segment.spans!.filter((_, at) => at !== index))}>
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {editable && text === segment.text && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">{t('emphasisSelection')}</span>
          {(['italic', 'bold'] as const).map((style) => (
            <button
              key={style}
              type="button"
              disabled={busy}
              className={`inline-flex min-h-8 cursor-pointer items-center rounded-md border border-border-strong px-2 text-foreground-secondary ${style === 'italic' ? 'italic' : 'font-semibold'}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const field = textareaRef.current
                if (field === null) return
                const next = applyStyle(segment.text, segment.spans ?? [], field.selectionStart, field.selectionEnd, style)
                if (next === (segment.spans ?? [])) return
                if (coversWholeText(segment.text, next)) {
                  setWholeRefused(true)
                  return
                }
                setWholeRefused(false)
                onSpans(next)
              }}
            >
              {t(style === 'italic' ? 'emphasisItalic' : 'emphasisBold')}
            </button>
          ))}
          {wholeRefused && <span className="text-muted">{t('emphasisWholeSegment')}</span>}
        </div>
      )}
      {segment.flags.map((flag, index) => (
        <div key={index} className="mt-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-foreground">
          <p className="font-semibold text-warning">{t(`sourceFlag.${flag.type}`)}</p>
          {flag.repeats !== undefined && <p>{t('repeats', { id: flag.repeats })}</p>}
          {(flag.replaced ?? []).map((pair, at) => (
            <p key={`replaced-${at}`}>{t('replacedInPdf', { segment: pair.segment, pdf: pair.pdf })}</p>
          ))}
          {flag.notInPdf.length > 0 && <p>{t('notInPdf', { words: flag.notInPdf.join(' ') })}</p>}
          {flag.notInSegments.map((missing) => (
            <p key={missing}>{t('notInSegments', { text: missing })}</p>
          ))}
        </div>
      ))}
      {editable && (
        <div className="mt-2 flex flex-wrap gap-2">
          {text.trim() !== segment.text && text.trim() !== '' && (
            <ToolButton primary disabled={busy} onClick={() => onEdit(text)}>
              {t('saveText')}
            </ToolButton>
          )}
          {!last && (
            <ToolButton disabled={busy} onClick={onMerge} title={t('mergeHint')}>
              <Merge aria-hidden="true" className="size-4" />
              {t('merge')}
            </ToolButton>
          )}
          <ToolButton
            disabled={busy || text !== segment.text}
            title={t('splitHint')}
            onClick={() => {
              const position = field.current?.selectionStart ?? 0
              if (position > 0 && position < segment.text.length) onSplit(position)
            }}
          >
            <Scissors aria-hidden="true" className="size-4" />
            {t('split')}
          </ToolButton>
          <ToolButton disabled={busy} onClick={() => onExclude(!segment.excluded)}>
            {segment.excluded ? t('include') : t('exclude')}
          </ToolButton>
          {segment.flags.length > 0 && (
            <ToolButton disabled={busy} onClick={onClear}>
              <Check aria-hidden="true" className="size-4" />
              {t('clearFlag')}
            </ToolButton>
          )}
        </div>
      )}
    </li>
  )
}

/** The document's stretches, and how far it is prepared. */
function Stretches({ source }: { source: SourceView }) {
  const t = useTranslations('portal.ai')
  if (source.stretches.length === 0 && source.leftOutBefore === 0) return null
  const tone = { confirmed: 'border-success/40 bg-success/10 text-success', review: 'border-warning/50 bg-warning/10 text-warning', extracting: 'border-border-strong text-foreground-secondary', failed: 'border-error/50 bg-error/10 text-error' } as const
  return (
    <section aria-label={t('stretches')} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-soft">
      <span className="font-semibold text-foreground">{t('preparedShare', { pages: source.prepared.pages, of: source.prepared.of })}</span>
      {source.leftOutBefore > 0 && <span className="text-muted">{t('leftOut', { pages: source.leftOutBefore })}</span>}
      <ul className="flex flex-wrap gap-1.5">
        {source.stretches.map((stretch) => {
          // The state is in the color and the icon; in words, it is in the tooltip and read out by screen readers.
          const label = t('stretchChipLabel', { pages: t('stretchPages', { from: stretch.from, to: stretch.to }), state: t(`stretchState.${stretch.status}`) })
          return (
            <li key={stretch.n} title={label} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${tone[stretch.status]}`}>
              <StretchIcon status={stretch.status} />
              <span aria-hidden="true">{t('stretchPagesShort', { single: stretch.from === stretch.to ? 'yes' : 'no', from: stretch.from, to: stretch.to })}</span>
              <span className="sr-only">{label}</span>
            </li>
          )
        })}
      </ul>
      {source.nextFrom === null && source.status === 'confirmed' && <span className="text-muted">{t('allPrepared')}</span>}
    </section>
  )
}

/** A stretch's state as a small icon, so it is not told by color alone. */
function StretchIcon({ status }: { status: SourceView['stretches'][number]['status'] }) {
  const className = 'size-3 shrink-0'
  switch (status) {
    case 'confirmed':
      return <Check aria-hidden="true" className={className} />
    case 'review':
      return <Circle aria-hidden="true" className={`${className} fill-current`} />
    case 'extracting':
      return <LoaderCircle aria-hidden="true" className={`${className} motion-safe:animate-spin`} />
    case 'failed':
      return <CircleAlert aria-hidden="true" className={className} />
  }
}

/**
 * Choosing the next stretch: where it ends (and, for the first one, where it
 * starts), with what it would read and cost shown before anything is extracted.
 */
function StretchForm({
  client,
  documentId,
  source,
  busy,
  onStart,
  onError,
}: {
  client: PortalClient
  documentId: string
  source: SourceView
  busy: boolean
  onStart: (range: { from?: number; to: number }) => Promise<void>
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const format = useFormatter()
  const first = source.stretches.length === 0
  const next = source.nextFrom ?? 1
  const [from, setFrom] = useState(next)
  const [to, setTo] = useState(Math.min(source.pages, next + Math.min(20, source.maxStretchPages) - 1))
  const [estimate, setEstimate] = useState<StretchEstimate | null>(null)
  const [asking, setAsking] = useState(false)
  const range = first ? { from, to } : { to }
  const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= (first ? from : next) && to <= source.pages
  const usd = (value: number) => format.number(value, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
  const over = estimate !== null && estimate.remainingUsd !== null && estimate.estimatedUsd > estimate.remainingUsd
  const field = 'h-9 w-20 rounded-md border border-border-strong bg-surface px-2 text-sm text-foreground'
  return (
    <form
      className="space-y-2 rounded-lg border border-border bg-surface px-3 py-3 text-sm shadow-soft"
      onSubmit={(event) => event.preventDefault()}
    >
      <p className="font-semibold text-foreground">{t('nextStretch')}</p>
      <div className="flex flex-wrap items-center gap-2 text-foreground-secondary">
        {first ? (
          <label className="flex items-center gap-2">
            {t('stretchFrom')}
            <input type="number" min={1} max={source.pages} value={from} className={field} onChange={(event) => { setFrom(Number(event.target.value)); setEstimate(null) }} />
          </label>
        ) : (
          <span>{t('stretchFromFixed', { from: next })}</span>
        )}
        <label className="flex items-center gap-2">
          {t('stretchTo')}
          <input type="number" min={first ? from : next} max={source.pages} value={to} className={field} onChange={(event) => { setTo(Number(event.target.value)); setEstimate(null) }} />
        </label>
        <span className="text-muted">{t('stretchLimit', { max: source.maxStretchPages })}</span>
      </div>
      {estimate !== null && (
        <p role="status" className={over ? 'text-error' : 'text-foreground-secondary'}>
          {estimate.remainingUsd === null
            ? t('estimateResultNoBudget', { pages: estimate.pages, read: estimate.pagesRead, cost: usd(estimate.estimatedUsd) })
            : t('estimateResult', { pages: estimate.pages, read: estimate.pagesRead, cost: usd(estimate.estimatedUsd), remaining: usd(estimate.remainingUsd) })}
          {over && ` ${t('estimateOver')}`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <ToolButton
          disabled={!valid || asking || busy}
          onClick={() => {
            setAsking(true)
            client
              .estimateStretch(documentId, range)
              .then(setEstimate)
              .catch(onError)
              .finally(() => setAsking(false))
          }}
        >
          {t('estimate')}
        </ToolButton>
        {/* The estimate comes first: nothing is extracted before its cost has been shown. */}
        <ToolButton primary disabled={!valid || busy || estimate === null || over} onClick={() => void onStart(range)}>
          {t('startStretch')}
        </ToolButton>
      </div>
    </form>
  )
}
