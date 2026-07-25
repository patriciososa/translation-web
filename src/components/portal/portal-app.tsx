'use client'

import { CalendarClock, CircleAlert, FileText, Link2Off, PanelRightClose, PanelRightOpen, Radio, RadioOff, RefreshCw, Target } from 'lucide-react'
import { NextIntlClientProvider, useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { connectionFailed, connectPortal, forgetToken, PortalApiError, PortalClient, queuedRefusal, takeToken } from '@/services/portal'
import type { LiveStatus } from '@/services/portal'
import type { PortalComment, PortalLocale, PortalParagraph, PortalSnapshot } from '@/types/portal'
import type { Emphasis, GlossaryTerm, TranslatorWords } from '@/types/portal-ai'
import { SourceReview } from './ai/source-review'
import { FinalPdf } from './ai/final-pdf'
import { Workspace } from './ai/workspace'
import { CommentComposer } from './comment-composer'
import type { PendingSelection } from './comment-composer'
import { CommentPopover } from './comment-popover'
import type { CommentActions } from './comment-popover'
import { ParagraphCard } from './paragraph-card'
import type { ParagraphSource } from './paragraph-card'
import { useReviewerSidePanel, useSourcesBeside } from './stored-switch'
import { ParagraphNumber } from './paragraph-number'
import { PerformanceView } from './performance/performance-view'
import { ProgressBar } from './progress-bar'
import { SidePanel } from './side-panel'
import { readSelection } from './text-ranges'

type PortalNamespace = (typeof import('../../../messages/en.json'))['portal']
export type PortalMessages = Record<PortalLocale, { portal: PortalNamespace }>

/** Before the link is verified, the browser's language decides; Spanish otherwise. */
function guessLocale(): PortalLocale {
  const lang = typeof navigator === 'undefined' ? '' : navigator.language.slice(0, 2)
  return lang === 'en' || lang === 'fr' ? lang : 'es'
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; snapshot: PortalSnapshot }

/**
 * The translation status portal. Reads the link token (stripping it from the
 * URL), loads the document, then keeps it live over the /portal socket.
 */
async function fetchPhase(client: PortalClient): Promise<Phase> {
  try {
    return { kind: 'ready', snapshot: await client.snapshot() }
  } catch (error) {
    if (error instanceof PortalApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
      forgetToken()
      return { kind: 'invalid' }
    }
    return { kind: 'unavailable' }
  }
}

/**
 * The translation status portal. Reads the link token (stripping it from the
 * URL), loads the document, then keeps it live over the /portal socket.
 *
 * Rendered in the browser only (see portal-root.tsx): the token, the language
 * guess and the time zone are all browser facts, read once on mount.
 */
export function PortalApp({ messages }: { messages: PortalMessages }) {
  const [token] = useState<string | null>(() => takeToken())
  const [phase, setPhase] = useState<Phase>(() => (token === null ? { kind: 'missing' } : { kind: 'loading' }))
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  const [guessedLocale] = useState(guessLocale)
  const locale = phase.kind === 'ready' ? phase.snapshot.viewer.locale : guessedLocale

  // Stable, or the socket effect below would reconnect on every render.
  const onRevoked = useCallback(() => {
    forgetToken()
    setPhase({ kind: 'invalid' })
  }, [])

  const client = useMemo(() => (token === null ? null : new PortalClient(token, onRevoked)), [token, onRevoked])

  const apply = useCallback((next: Phase) => {
    // A failed refresh keeps the document already on screen.
    setPhase((current) => (next.kind === 'unavailable' && current.kind === 'ready' ? current : next))
  }, [])

  const load = useCallback(async () => {
    if (client !== null) apply(await fetchPhase(client))
  }, [client, apply])

  useEffect(() => {
    if (client !== null) void fetchPhase(client).then(apply)
  }, [client, apply])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  return (
    <NextIntlClientProvider locale={locale} messages={messages[locale]} timeZone={timeZone}>
      <PortalTitle />
      {phase.kind === 'ready' && client !== null && token !== null ? (
        <PortalDocument
          token={token}
          client={client}
          initial={phase.snapshot}
          onRevoked={onRevoked}
          onResync={load}
        />
      ) : (
        <StatusScreen phase={phase.kind === 'ready' ? 'loading' : phase.kind} onRetry={() => void load()} />
      )}
    </NextIntlClientProvider>
  )
}

function PortalTitle() {
  const t = useTranslations('portal')
  useEffect(() => {
    document.title = `${t('metaTitle')} · Bluelab Translations`
  }, [t])
  return null
}

function StatusScreen({
  phase,
  onRetry,
}: {
  phase: 'loading' | 'missing' | 'invalid' | 'unavailable'
  onRetry: () => void
}) {
  const t = useTranslations('portal')
  if (phase === 'loading') {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <Spinner label={t('loading')} />
      </main>
    )
  }
  const copy = {
    missing: { title: t('missingTitle'), body: t('missingBody'), Icon: FileText },
    invalid: { title: t('invalidTitle'), body: t('invalidBody'), Icon: Link2Off },
    unavailable: { title: t('unavailableTitle'), body: t('unavailableBody'), Icon: CircleAlert },
  }[phase]
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="max-w-md rounded-xl border border-border bg-surface p-8 text-center shadow-raised">
        <copy.Icon aria-hidden="true" className="mx-auto mb-4 size-10 text-muted" />
        <h1 className="mb-2 font-display text-xl font-semibold text-foreground">{copy.title}</h1>
        <p className="text-foreground-secondary">{copy.body}</p>
        {phase === 'unavailable' && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-6 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md bg-primary px-5 font-semibold text-on-primary hover:bg-primary-hover"
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            {t('retry')}
          </button>
        )}
      </div>
    </main>
  )
}

function upsert(list: PortalComment[], comment: PortalComment): PortalComment[] {
  const at = list.findIndex((c) => c.id === comment.id)
  if (at === -1) return [...list, comment].sort((a, b) => a.paragraphIndex - b.paragraphIndex || a.start - b.start)
  const next = [...list]
  next[at] = comment
  return next
}

function mergeParagraphs(current: PortalParagraph[], changed: PortalParagraph[]): PortalParagraph[] {
  const byIndex = new Map(current.map((p) => [p.index, p]))
  for (const paragraph of changed) byIndex.set(paragraph.index, paragraph)
  return [...byIndex.values()].sort((a, b) => a.index - b.index)
}

/** The agency's clock, on which projects' delivery dates are agreed (America/Santiago). */
const AGENCY_TIME_ZONE = 'America/Santiago'

const LIVE_LABEL = { connected: 'live', connecting: 'connecting', offline: 'offline' } as const

/** Green broadcast waves when live, yellow turning arrows while connecting, red crossed-out when offline. */
function LiveIcon({ status }: { status: LiveStatus }) {
  if (status === 'connected') return <Radio aria-hidden="true" className="size-3.5 text-success" />
  if (status === 'connecting') return <RefreshCw aria-hidden="true" className="size-3.5 animate-spin text-warning" />
  return <RadioOff aria-hidden="true" className="size-3.5 text-error" />
}

// Stable references for "nothing here", so memoised cards do not re-render.
const NO_COMMENTS: PortalComment[] = []
const NO_TERMS: GlossaryTerm[] = []
const NO_SOURCES: ParagraphSource[] = []
const NO_IDS: string[] = []

type Floating =
  | { kind: 'composer'; selection: PendingSelection }
  | { kind: 'cross'; rect: DOMRect }
  | { kind: 'open'; commentIds: string[]; rect: DOMRect }
  | null

function PortalDocument({
  token,
  client,
  initial,
  onRevoked,
  onResync,
}: {
  token: string
  client: PortalClient
  initial: PortalSnapshot
  onRevoked: () => void
  onResync: () => Promise<void>
}) {
  const t = useTranslations('portal')
  const format = useFormatter()
  const [snapshot, setSnapshot] = useState(initial)
  const [live, setLive] = useState<LiveStatus>('connecting')
  const [busyIndex, setBusyIndex] = useState<number | null>(null)
  const [floating, setFloating] = useState<Floating>(null)
  const [hover, setHover] = useState<{ commentIds: string[]; rect: DOMRect } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)
  const firstConnect = useRef(true)
  // AI translation: the translator's views, shown only when the backend says it is configured.
  const [view, setView] = useState<'document' | 'workspace' | 'source' | 'final' | 'performance'>('document')
  const [openPage, setOpenPage] = useState<number | null>(null)
  const [aiVersion, setAiVersion] = useState(0)
  // Confirming the source in this tab is known here before the next snapshot says so.
  const [confirmedHere, setConfirmedHere] = useState(false)
  const [links, setLinks] = useState<Map<number, string>>(() => new Map())
  // Who sent each paragraph's segments, each once (translator and reviewer links; change add-parallel-translators).
  const [senders, setSenders] = useState<Map<number, string>>(() => new Map())
  // The glossary entries each paragraph's segments use, to underline them (change show-glossary-terms-to-reviewer).
  const [paragraphTerms, setParagraphTerms] = useState<Map<number, GlossaryTerm[]>>(() => new Map())
  // Each paragraph's segments' sources, in source order (translator and reviewer links; change show-source-beside-and-check-corrections).
  const [paragraphSources, setParagraphSources] = useState<Map<number, ParagraphSource[]>>(() => new Map())
  const [sourcesBesideOn, setSourcesBeside] = useSourcesBeside()
  // The reviewer's side column, collapsed unless she opened it (change save-correction-without-review-step, design D5).
  const [reviewerSideOpen, setReviewerSideOpen] = useReviewerSidePanel()
  // The button that opened or closed the column goes with it: the focus moves to the one that takes its place.
  const sideToggle = useRef<HTMLButtonElement>(null)
  const sideToggled = useRef(false)
  useEffect(() => {
    if (!sideToggled.current) return
    sideToggled.current = false
    sideToggle.current?.focus()
  }, [reviewerSideOpen])
  const toggleReviewerSide = (open: boolean) => {
    sideToggled.current = true
    setReviewerSideOpen(open)
  }

  // A fresh snapshot from the parent (after a reconnect) replaces ours,
  // adjusted during render rather than in an effect.
  const [seenInitial, setSeenInitial] = useState(initial)
  if (seenInitial !== initial) {
    setSeenInitial(initial)
    setSnapshot(initial)
  }

  const { document: doc, viewer, progress, comments } = snapshot
  const documentId = doc.id
  const aiEnabled = viewer.role === 'translator' && snapshot.ai?.enabled === true
  const sourceStatus = confirmedHere ? 'confirmed' : (snapshot.ai?.source ?? null)
  // Something is confirmed and can be translated, also while a later stretch of the source is extracted or reviewed.
  const workable = confirmedHere || snapshot.ai?.workable === true || snapshot.ai?.source === 'confirmed'

  // Which paragraph holds which source segment, for "show source" (every role; a client gets only what is in the Doc).
  const paragraphCount = doc.paragraphs.length
  useEffect(() => {
    let current = true
    client
      .links(documentId)
      .then(({ links: list, glossary }) => {
        if (!current) return
        // «Ver original» opens the paragraph's first segment; the links come in source order.
        const first = new Map<number, string>()
        const sources = new Map<number, ParagraphSource[]>()
        for (const link of list) {
          if (!first.has(link.paragraphIndex)) first.set(link.paragraphIndex, link.segmentId)
          if (link.source === undefined || link.source === null) continue
          const own = sources.get(link.paragraphIndex) ?? []
          own.push(link.source)
          sources.set(link.paragraphIndex, own)
        }
        setLinks(first)
        setParagraphSources(sources)
        // A paragraph written from several segments gets the union of their entries, each once.
        const entries = new Map(glossary.map((entry) => [entry.id, entry]))
        const terms = new Map<number, GlossaryTerm[]>()
        for (const link of list) {
          for (const id of link.terms ?? []) {
            const entry = entries.get(id)
            const own = terms.get(link.paragraphIndex) ?? []
            if (entry === undefined || own.includes(entry)) continue
            own.push(entry)
            terms.set(link.paragraphIndex, own)
          }
        }
        setParagraphTerms(terms)
        const by = new Map<number, string[]>()
        for (const link of list) {
          if (typeof link.sentBy !== 'string') continue
          const names = by.get(link.paragraphIndex) ?? []
          if (!names.includes(link.sentBy)) names.push(link.sentBy)
          by.set(link.paragraphIndex, names)
        }
        setSenders(new Map([...by].map(([index, names]) => [index, names.join(', ')])))
      })
      // An older backend, or AI translation not in use: there is nothing to show.
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [client, documentId, paragraphCount, aiVersion])
  const loadSource = useCallback((segmentId: string) => client.sourceSegment(documentId, segmentId), [client, documentId])
  // The reviewer's correction of a paragraph written from a translated segment (change record-reviewer-lessons).
  const loadCorrection = useCallback(
    async (index: number) => {
      const correction = await client.correctionText(documentId, index)
      return { text: correction.text, spans: correction.spans }
    },
    [client, documentId],
  )
  const saveCorrection = useCallback(
    async (index: number, text: string, spans: Emphasis[]) => {
      // Whether the text changed: the card shows the paragraph as pending until the Doc's new text arrives.
      const { changed } = await client.correctParagraph(documentId, index, text, spans)
      return { changed }
    },
    [client, documentId],
  )

  useEffect(() => {
    const bump = () => setHistoryVersion((v) => v + 1)
    return connectPortal(token, {
      onConnected: () => {
        // Events missed while disconnected are not replayed: catch up.
        if (!firstConnect.current) void onResync()
        firstConnect.current = false
      },
      onStatus: setLive,
      onParagraphs: ({ paragraphs, paragraphCount, progress, lastSyncedAt }) => {
        // A Google Doc read can cancel reviews, which the History records.
        if (paragraphs.length > 0) bump()
        setSnapshot((s) => ({
          ...s,
          progress,
          document: {
            ...s.document,
            lastSyncedAt,
            syncError: false,
            // Paragraphs removed from the Google Doc leave the portal.
            paragraphs: mergeParagraphs(s.document.paragraphs, paragraphs).filter((p) => p.index < paragraphCount),
          },
        }))
      },
      onDocument: ({ title, progress }) =>
        setSnapshot((s) => ({ ...s, progress, document: { ...s.document, title } })),
      onParagraphState: ({ paragraph, progress }) => {
        setSnapshot((s) => ({
          ...s,
          progress,
          document: { ...s.document, paragraphs: mergeParagraphs(s.document.paragraphs, [paragraph]) },
        }))
        bump()
      },
      onComment: ({ kind, comment }) => {
        setSnapshot((s) => ({
          ...s,
          comments: kind === 'deleted' ? s.comments.filter((c) => c.id !== comment.id) : upsert(s.comments, comment),
        }))
        bump()
      },
      onAnchors: ({ comments: moved }) =>
        setSnapshot((s) => ({ ...s, comments: moved.reduce(upsert, s.comments) })),
      onSyncError: ({ lastSyncedAt }) =>
        setSnapshot((s) => ({ ...s, document: { ...s.document, lastSyncedAt, syncError: true } })),
      onRevoked,
      // AI notices say that something changed, not what: the views read it through the API.
      onAiSegment: () => setAiVersion((v) => v + 1),
      onAiJob: () => setAiVersion((v) => v + 1),
      onAiDocument: ({ what }) => {
        setAiVersion((v) => v + 1)
        if (what === 'source') void onResync()
      },
      // Another translator took or left a segment: the Workspace reads the new state.
      onAiClaim: () => setAiVersion((v) => v + 1),
      // This translator's own share of today's words (change add-parallel-translators); kept only where it is shown.
      onAiMyWords: ({ today }) =>
        setSnapshot((s) =>
          s.document.dailyTarget?.mine === undefined ? s : { ...s, document: { ...s.document, dailyTarget: { ...s.document.dailyTarget, mine: today } } },
        ),
    })
  }, [token, onRevoked, onResync])

  // At the end of the day the target and its baseline move to the next day: reload them.
  const dayEndsAt = viewer.role === 'translator' ? (doc.dailyTarget?.dayEndsAt ?? null) : null
  useEffect(() => {
    if (dayEndsAt === null) return
    // A few seconds late, so the server's clock is past midnight too; capped at what setTimeout accepts.
    const wait = Math.min(Math.max(0, dayEndsAt - Date.now()) + 5_000, 2_147_000_000)
    const timer = setTimeout(() => void onResync(), wait)
    return () => clearTimeout(timer)
  }, [dayEndsAt, onResync])

  // Selecting text inside a paragraph offers to comment on it.
  useEffect(() => {
    const onUp = (event: MouseEvent | KeyboardEvent) => {
      const target = event.target as Element | null
      if (target?.closest('[data-portal-floating]')) return
      window.setTimeout(() => {
        const result = readSelection()
        if (result.kind === 'range') {
          setFloating({ kind: 'composer', selection: result })
        } else if (result.kind === 'cross-paragraph') {
          const range = window.getSelection()?.getRangeAt(0)
          if (range) setFloating({ kind: 'cross', rect: range.getBoundingClientRect() })
        } else {
          setFloating((f) => (f?.kind === 'composer' || f?.kind === 'cross' ? null : f))
        }
      }, 0)
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('touchend', onUp as unknown as EventListener)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('touchend', onUp as unknown as EventListener)
    }
  }, [])

  // A segment that already has other work queued is worded here, with the number the workspace shows; every other
  // refusal is shown as the backend words it (change clarify-queued-segment-requests).
  const report = useCallback(
    (e: unknown) => {
      if (connectionFailed(e)) {
        setError(t('connectionFailed'))
        return
      }
      const queued = queuedRefusal(e)
      if (queued !== null) {
        setError(
          queued.task === null
            ? t('segmentBeingGenerated', { number: queued.order })
            : t('segmentQueued', { number: queued.order, task: t(`segmentQueuedTask.${queued.task}`) }),
        )
        return
      }
      setError(e instanceof Error ? e.message : String(e))
    },
    [t],
  )

  // The three callbacks every ParagraphCard receives are stable, or its memo
  // would be defeated on each render.
  const toggle = useCallback(
    async (index: number, change: { reviewed: boolean }) => {
      setBusyIndex(index)
      try {
        const { paragraph, progress } = await client.setParagraphState(documentId, index, change)
        setSnapshot((s) => ({
          ...s,
          progress,
          document: { ...s.document, paragraphs: mergeParagraphs(s.document.paragraphs, [paragraph]) },
        }))
      } catch (e) {
        setError(connectionFailed(e) ? t('connectionFailed') : e instanceof Error ? e.message : String(e))
      } finally {
        setBusyIndex(null)
      }
    },
    [client, documentId, t],
  )

  const onHighlightHover = useCallback((ids: string[] | null, rect: DOMRect | null) => {
    setHover(ids && rect ? { commentIds: ids, rect } : null)
  }, [])

  const onHighlightOpen = useCallback((ids: string[], rect: DOMRect) => {
    setHover(null)
    setFloating({ kind: 'open', commentIds: ids, rect })
  }, [])

  async function createComment(selection: PendingSelection, text: string): Promise<boolean> {
    try {
      const comment = await client.createComment(documentId, {
        paragraphIndex: selection.paragraphIndex,
        start: selection.start,
        end: selection.end,
        quote: selection.quote,
        text,
      })
      setSnapshot((s) => ({ ...s, comments: upsert(s.comments, comment) }))
      window.getSelection()?.removeAllRanges()
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  async function editComment(comment: PortalComment, text: string): Promise<boolean> {
    try {
      const updated = await client.editComment(documentId, comment.id, text)
      setSnapshot((s) => ({ ...s, comments: upsert(s.comments, updated) }))
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  async function deleteComment(comment: PortalComment): Promise<boolean> {
    try {
      await client.deleteComment(documentId, comment.id)
      setSnapshot((s) => ({ ...s, comments: s.comments.filter((c) => c.id !== comment.id) }))
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  async function resolveComment(comment: PortalComment, resolution: string): Promise<boolean> {
    try {
      const updated = await client.resolveComment(documentId, comment.id, resolution)
      setSnapshot((s) => ({ ...s, comments: upsert(s.comments, updated) }))
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  async function reopenComment(comment: PortalComment): Promise<boolean> {
    try {
      const updated = await client.reopenComment(documentId, comment.id)
      setSnapshot((s) => ({ ...s, comments: upsert(s.comments, updated) }))
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  const actions: CommentActions = {
    role: viewer.role,
    onEdit: editComment,
    onDelete: deleteComment,
    onResolve: resolveComment,
    onReopen: reopenComment,
  }

  function jumpTo(comment: PortalComment, rowRect: DOMRect) {
    const card = document.getElementById(`paragraph-${comment.paragraphIndex}`)
    if (card === null) {
      // Its paragraph was removed from the Google Doc: open it beside its row
      // in the list, with the same actions, rather than not at all.
      setFloating({ kind: 'open', commentIds: [comment.id], rect: rowRect })
      return
    }
    card.scrollIntoView({ behavior: 'smooth', block: 'center' })
    // Open on the highlight once it has scrolled into place.
    window.setTimeout(() => {
      // Resolved comments have no highlight: anchor on the paragraph card.
      const marks = comment.resolvedAt === null ? card.querySelectorAll('mark') : []
      const target = [...marks].find((m) => m.textContent !== null && comment.quote.includes(m.textContent))
      setFloating({ kind: 'open', commentIds: [comment.id], rect: (target ?? card).getBoundingClientRect() })
    }, 450)
  }

  // Open comments only: resolved ones are not highlighted or counted on their paragraph.
  const commentsByParagraph = useMemo(() => {
    const map = new Map<number, PortalComment[]>()
    for (const c of comments) if (c.resolvedAt === null) map.set(c.paragraphIndex, [...(map.get(c.paragraphIndex) ?? []), c])
    return map
  }, [comments])

  const pick = (ids: string[]) => comments.filter((c) => ids.includes(c.id))
  const openComments = floating?.kind === 'open' ? pick(floating.commentIds) : []
  const time = (ms: number) => format.dateTime(new Date(ms), { dateStyle: 'short', timeStyle: 'short' })
  // A calendar day agreed on the agency's clock: read there, so the day shown
  // is the agreed one whatever the viewer's time zone.
  const dueDate =
    typeof doc.dueDate === 'number'
      ? format.dateTime(new Date(doc.dueDate), { dateStyle: 'full', timeZone: AGENCY_TIME_ZONE })
      : null
  // The translator's goal for today (change add-translator-daily-target): today's words come from the live bar.
  const dailyTarget = viewer.role === 'translator' ? (doc.dailyTarget ?? null) : null
  const todayWords = dailyTarget === null ? 0 : Math.max(0, progress.translatedWords - dailyTarget.baselineWords)
  const targetReached = dailyTarget !== null && todayWords >= dailyTarget.targetWords
  const words = (n: number) => format.number(n, { useGrouping: 'always' })
  const closeFloating = useCallback(() => setFloating(null), [])
  const activeIds = floating?.kind === 'open' ? floating.commentIds : NO_IDS
  // The workspace on a narrow screen keeps only a strip of the header on screen (change compact-mobile-workspace).
  const compactHeader = aiEnabled && view === 'workspace'

  // A client does not see the paragraphs hidden from them, nor a gap in the numbering.
  const isClientView = viewer.role === 'client'
  const shownParagraphs = isClientView ? doc.paragraphs.filter((paragraph) => paragraph.hidden !== true) : doc.paragraphs
  // The sources beside the paragraphs (design D3, D4): translator and reviewer links, once some paragraph has one.
  const sourcesBesideAvailable = viewer.role !== 'client' && paragraphSources.size > 0
  const sourcesBeside = sourcesBesideAvailable && sourcesBesideOn
  const sideCollapsed = viewer.role === 'reviewer' && !reviewerSideOpen
  const openCommentCount = useMemo(() => comments.filter((comment) => comment.resolvedAt === null).length, [comments])
  const numberOf = (index: number) => {
    if (!isClientView) return index + 1
    const position = shownParagraphs.findIndex((paragraph) => paragraph.index === index)
    return position === -1 ? shownParagraphs.filter((paragraph) => paragraph.index < index).length + 1 : position + 1
  }

  return (
    <ParagraphNumber.Provider value={numberOf}>
      <div className="min-h-dvh bg-background">
        {/* In a narrow workspace only the strip below stays on screen; the header scrolls away (change compact-mobile-workspace). */}
        <header className={`${compactHeader ? 'lg:sticky' : 'sticky'} top-0 z-30 border-b border-border bg-surface/95 backdrop-blur`}>
          <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-primary">Bluelab Translations</p>
                <h1 className="truncate font-display text-xl font-semibold text-foreground sm:text-2xl">{doc.title}</h1>
                {dueDate !== null && (
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground-secondary">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      {t('dueDate', { date: dueDate })}
                    </span>
                    {dailyTarget !== null && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs tabular-nums ${targetReached ? 'text-success' : 'text-muted'}`}
                        title={t(targetReached ? 'dailyTargetReached' : 'dailyTargetHint')}
                      >
                        <Target className="size-3.5 shrink-0" aria-hidden="true" />
                        {t('dailyTarget', { done: words(todayWords), target: words(dailyTarget.targetWords) })}
                        {/* With several translators, how many of today's words are this translator's own. */}
                        {dailyTarget.mine !== undefined && ` · ${t('dailyTargetMine', { mine: words(dailyTarget.mine) })}`}
                        {targetReached && <span className="sr-only">{t('dailyTargetReached')}</span>}
                      </span>
                    )}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-foreground-secondary">
                <span>{t('viewingAs', { alias: viewer.alias, role: t(`role.${viewer.role}`) })}</span>
                <span className="inline-flex items-center gap-1.5 text-foreground-secondary" aria-live="polite">
                  <LiveIcon status={live} />
                  {t(LIVE_LABEL[live])}
                </span>
              </div>
            </div>
            <ProgressBar progress={progress} />
            <p className="mt-2 text-xs text-muted" aria-live="polite">
              {doc.syncError ? (
                <span className="text-warning">{t('syncError', { time: time(doc.lastSyncedAt) })}</span>
              ) : (
                t('lastUpdated', { time: time(doc.lastSyncedAt) })
              )}
            </p>
          </div>
        </header>
        {compactHeader && (
          <div className="sticky top-0 z-30 border-b border-border bg-surface/95 px-4 py-2 backdrop-blur lg:hidden">
            <ProgressBar
              progress={progress}
              compact
              lead={<p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{doc.title}</p>}
              trail={
                <span className="inline-flex shrink-0 items-center">
                  <LiveIcon status={live} />
                  <span className="sr-only">{t(LIVE_LABEL[live])}</span>
                </span>
              }
            />
          </div>
        )}

        {error !== null && (
          <div role="alert" className="mx-auto mt-4 flex max-w-6xl items-center gap-3 px-4 sm:px-6">
            <p className="flex-1 rounded-md bg-error/10 px-3 py-2 text-sm text-error">{t('actionFailed', { message: error })}</p>
            <button type="button" className="cursor-pointer text-sm text-muted underline" onClick={() => setError(null)}>
              {t('dismiss')}
            </button>
          </div>
        )}

        {aiEnabled && sourceStatus !== null && (
          <nav aria-label={t('ai.views')} className="mx-auto mt-4 flex max-w-6xl flex-wrap gap-1 px-4 sm:px-6">
            {(['source', 'document', 'workspace', 'final', 'performance'] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-current={view === id ? 'page' : undefined}
                // The workspace needs a confirmed stretch of the source; until then preparing it is the work to do.
                disabled={(id === 'workspace' || id === 'final') && !workable}
                onClick={() => setView(id)}
                className={`min-h-10 cursor-pointer rounded-md px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  view === id ? 'bg-primary text-on-primary' : 'border border-border-strong bg-surface text-foreground-secondary hover:bg-surface-secondary'
                }`}
              >
                {t(`ai.view.${id}`)}
                {id === 'source' && sourceStatus !== 'confirmed' && ` · ${t(`ai.sourceStatus.${sourceStatus}`)}`}
              </button>
            ))}
          </nav>
        )}

        {aiEnabled && view === 'workspace' && (
          <div className="mx-auto max-w-[96rem] px-4 py-4 sm:px-6">
            <Workspace client={client} documentId={documentId} paragraphs={doc.paragraphs} comments={comments} aiVersion={aiVersion} onError={report} onPrepare={() => setView('source')} openPage={openPage} />
          </div>
        )}
        {aiEnabled && view === 'final' && (
          <div className="mx-auto max-w-4xl px-4 py-4 sm:px-6">
            <FinalPdf
              client={client}
              documentId={documentId}
              version={aiVersion}
              onError={report}
              onOpenPage={(page) => {
                setOpenPage(page)
                setView('workspace')
              }}
            />
          </div>
        )}

        {/* The translator's own report (change add-translator-performance-module). */}
        {aiEnabled && view === 'performance' && (
          <div className="mx-auto max-w-4xl px-4 py-4 sm:px-6">
            <PerformanceView client={client} documentId={documentId} />
          </div>
        )}

        {aiEnabled && view === 'source' && (
          <div className="mx-auto max-w-[96rem] px-4 py-4 sm:px-6">
            <SourceReview client={client} documentId={documentId} version={aiVersion} onConfirmed={() => setConfirmedHere(true)} onError={report} />
          </div>
        )}

        <main
          hidden={view !== 'document'}
          className={`mx-auto grid ${sourcesBeside ? 'max-w-[96rem]' : 'max-w-6xl'} grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-6 ${sideCollapsed ? 'lg:grid-cols-[minmax(0,1fr)_auto]' : 'lg:grid-cols-[minmax(0,1fr)_320px]'}`}
        >
          <section className="space-y-3">
            {sourcesBesideAvailable && (
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-foreground-secondary">
                <input
                  type="checkbox"
                  role="switch"
                  checked={sourcesBesideOn}
                  onChange={(event) => setSourcesBeside(event.target.checked)}
                  className="size-4 cursor-pointer accent-primary"
                />
                {t('sourcesBeside')}
              </label>
            )}
            {shownParagraphs.length === 0 && (
              <div className="flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-muted shadow-soft sm:p-5">
                <FileText aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                <p>{t('emptyDocument')}</p>
              </div>
            )}
            {shownParagraphs.map((paragraph) => {
              const own = commentsByParagraph.get(paragraph.index) ?? NO_COMMENTS
              return (
                <ParagraphCard
                  key={paragraph.index}
                  paragraph={paragraph}
                  comments={own}
                  role={viewer.role}
                  busy={busyIndex === paragraph.index}
                  // Only the paragraph the open popover belongs to is told about it.
                  activeCommentIds={own.some((c) => activeIds.includes(c.id)) ? activeIds : NO_IDS}
                  onToggle={toggle}
                  sourceSegmentId={links.get(paragraph.index)}
                  sentBy={senders.get(paragraph.index)}
                  glossaryTerms={paragraphTerms.get(paragraph.index) ?? NO_TERMS}
                  sources={sourcesBeside ? (paragraphSources.get(paragraph.index) ?? NO_SOURCES) : undefined}
                  onLoadSource={loadSource}
                  onLoadCorrection={viewer.role === 'reviewer' ? loadCorrection : undefined}
                  onSaveCorrection={viewer.role === 'reviewer' ? saveCorrection : undefined}
                  onHighlightHover={onHighlightHover}
                  onHighlightOpen={onHighlightOpen}
                />
              )
            })}
          </section>
          {sideCollapsed ? (
            <div className="lg:sticky lg:top-44 lg:self-start">
              <button
                ref={sideToggle}
                type="button"
                onClick={() => toggleReviewerSide(true)}
                aria-label={`${t('sidePanel.show')} · ${t('sidePanel.openComments', { count: openCommentCount })}`}
                title={t('sidePanel.show')}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm text-foreground-secondary shadow-soft hover:text-foreground lg:w-11 lg:flex-col lg:justify-center lg:gap-1 lg:px-0 lg:py-3"
              >
                <PanelRightOpen aria-hidden="true" className="size-5 shrink-0" />
                <span className="lg:hidden">{t('sidePanel.show')}</span>
                {openCommentCount > 0 && (
                  <span aria-hidden="true" className="ml-auto rounded-full bg-highlight px-1.5 text-xs font-semibold text-on-highlight lg:ml-0">
                    {openCommentCount}
                  </span>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-4 lg:sticky lg:top-44 lg:self-start">
              {viewer.role === 'reviewer' && (
                <div className="flex justify-end">
                  <button
                    ref={sideToggle}
                    type="button"
                    onClick={() => toggleReviewerSide(false)}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm text-muted hover:text-foreground"
                  >
                    <PanelRightClose aria-hidden="true" className="size-4" />
                    {t('sidePanel.hide')}
                  </button>
                </div>
              )}
              {viewer.role === 'reviewer' && <TranslatorWordsPanel client={client} documentId={documentId} version={progress.translatedWords} />}
              <SidePanel
                comments={comments}
                client={client}
                documentId={documentId}
                historyVersion={historyVersion}
                onJump={jumpTo}
              />
            </div>
          )}
        </main>

        <div data-portal-floating>
          {hover !== null && floating?.kind !== 'open' && (
            <CommentPopover
              preview
              comments={pick(hover.commentIds)}
              rect={hover.rect}
              onClose={() => setHover(null)}
              actions={actions}
            />
          )}
          {floating?.kind === 'open' && openComments.length > 0 && (
            <CommentPopover
              comments={openComments}
              rect={floating.rect}
              onClose={closeFloating}
              actions={actions}
            />
          )}
          {floating?.kind === 'composer' && (
            <CommentComposer
              key={`${floating.selection.paragraphIndex}:${floating.selection.start}:${floating.selection.end}`}
              selection={floating.selection}
              onSubmit={(text) => createComment(floating.selection, text)}
              onCancel={closeFloating}
            />
          )}
          {floating?.kind === 'cross' && (
            <div
              role="status"
              style={{ position: 'fixed', left: Math.max(8, floating.rect.left), top: floating.rect.bottom + 8, maxWidth: 340 }}
              className="z-40 rounded-md border border-warning/40 bg-surface p-3 text-sm text-warning shadow-raised"
            >
              {t('selectWithinParagraph')}
            </div>
          )}
        </div>
      </div>
    </ParagraphNumber.Provider>
  )
}

/**
 * The reviewer's view of each translator's credited words of the original, total and today's (change
 * add-parallel-translators). Read again whenever the bar moves; hidden without AI translation or on an older backend.
 */
function TranslatorWordsPanel({ client, documentId, version }: { client: PortalClient; documentId: string; version: number }) {
  const t = useTranslations('portal')
  const format = useFormatter()
  const [rows, setRows] = useState<TranslatorWords[] | null>(null)
  useEffect(() => {
    let current = true
    client
      .translatorWords(documentId)
      .then((list) => {
        if (current) setRows(list)
      })
      .catch(() => {
        if (current) setRows(null)
      })
    return () => {
      current = false
    }
  }, [client, documentId, version])
  if (rows === null || rows.length === 0) return null
  const words = (n: number) => format.number(n, { useGrouping: 'always' })
  return (
    <section aria-labelledby="translator-words" className="rounded-lg border border-border bg-surface p-4 shadow-soft">
      <h2 id="translator-words" className="mb-2 font-display text-base font-semibold text-foreground">
        {t('translatorWords.title')}
      </h2>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th scope="col" className="pb-1 font-medium">{t('translatorWords.translator')}</th>
            <th scope="col" className="pb-1 text-right font-medium">{t('translatorWords.today')}</th>
            <th scope="col" className="pb-1 text-right font-medium">{t('translatorWords.total')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.alias} className="border-t border-border">
              <th scope="row" className="py-1 text-left font-medium text-foreground">{row.alias}</th>
              <td className="py-1 text-right tabular-nums text-foreground-secondary">{words(row.today)}</td>
              <td className="py-1 text-right tabular-nums text-foreground">{words(row.words)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">{t('translatorWords.hint')}</p>
    </section>
  )
}
