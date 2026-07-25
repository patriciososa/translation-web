'use client'

import { BookOpen, EyeOff, Keyboard, Lock, ListTree, PanelLeft, ScrollText, Settings2, Square, X } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isNarrowNow } from '@/hooks/use-is-narrow'
import { connectionFailed, PortalApiError, takenBy } from '@/services/portal'
import type { PortalClient } from '@/services/portal'
import type { PortalComment, PortalParagraph } from '@/types/portal'
import type { ActivityEntry, FlagLevel, SegmentView, SetupView, WorkspaceView } from '@/types/portal-ai'
import { FLAG_LEVELS } from '@/types/portal-ai'
import { AuditLine, DoubtLine, LEVEL_STYLE, LevelBadge, RowSkeleton, ToolButton } from './pieces'
import { SegmentEditor } from './segment-editor'
import type { EditorActions, EditorHandle, SegmentLock } from './segment-editor'
import { shownStatus } from './segment-view'
import { TerminologyPanel } from './terminology-panel'

/** Live events arrive in bursts (a batch finishing touches several segments): one refresh per burst. */
const REFRESH_DEBOUNCE_MS = 350

/** A held segment's claim is renewed at most this often, and only after activity on the page (design D4). */
const CLAIM_RENEW_MS = 60_000
/** How long a segment stays selected before it is claimed. */
const CLAIM_SETTLE_MS = 150

type Side = 'activity' | 'terminology' | 'setup' | 'shortcuts' | null

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl/⌘ + Enter', 'acceptNext'],
  ['Alt + ↓ / ↑', 'nextPrevious'],
  ['Alt + R', 'regenerateWithNote'],
  ['Alt + 1…5', 'insertMatch'],
  ['Alt + Z', 'undoLast'],
  ['?', 'showShortcuts'],
]

function needsDecision(segment: SegmentView): boolean {
  return segment.delivery.state === 'none' && segment.status !== 'rejected'
}

/** Another translator holds or sent it (change add-parallel-translators). */
function takenByOther(segment: SegmentView): boolean {
  return segment.claim?.mine === false || segment.owner?.mine === false
}

/**
 * The translator's workspace (design D16): one current segment, its source
 * beside its proposal, worked through in order and mostly from the keyboard.
 * The translator decides everything that reaches the document, and the status
 * line and the activity list say what the system is doing and what it did.
 */
export function Workspace({
  client,
  documentId,
  paragraphs,
  comments,
  aiVersion,
  onError,
  onPrepare,
  openPage,
}: {
  client: PortalClient
  documentId: string
  paragraphs: PortalParagraph[]
  comments: PortalComment[]
  /** Bumped by every AI event on the socket. */
  aiVersion: number
  onError: (error: unknown) => void
  /** Opens the source view, where the next stretch of pages is prepared. */
  onPrepare: () => void
  /** A page of the original to open on: its first segment is selected (from the final PDF's flagged pages). */
  openPage?: number | null
}) {
  const t = useTranslations('portal.ai')
  const tPortal = useTranslations('portal')
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null)
  const [setup, setSetup] = useState<SetupView | null>(null)
  const [unavailable, setUnavailable] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<FlagLevel | 'all'>('all')
  const [side, setSide] = useState<Side>(null)
  const [listOpen, setListOpen] = useState(false)
  const [lastAccepted, setLastAccepted] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const editor = useRef<EditorHandle>(null)
  const focusNext = useRef(false)

  const apply = useCallback((view: WorkspaceView) => {
    setWorkspace(view)
    setRevision((value) => value + 1)
    // Stay where the translator is; start on the first segment that needs a decision.
    setSelected((current) => (current !== null && view.segments.some((segment) => segment.id === current) ? current : (view.current ?? view.segments[0]?.id ?? null)))
  }, [])

  // Opened from a flagged page of the final PDF: its first segment, once the segments are known.
  const [openedPage, setOpenedPage] = useState<number | null>(null)
  if (openPage != null && openPage !== openedPage && workspace !== null) {
    setOpenedPage(openPage)
    const first = workspace.segments.find((segment) => segment.page >= openPage)
    if (first !== undefined) setSelected(first.id)
  }

  const refresh = useCallback(async () => {
    try {
      const view = await client.workspace(documentId)
      apply(view)
      // While the glossary waits for confirmation, the analysis may finish: its state and glossary come with the settings.
      if (view.needsGlossaryConfirmation === true) setSetup(await client.setup(documentId))
    } catch (error) {
      onError(error)
    }
  }, [client, documentId, apply, onError])

  // Opening the workspace starts the work session: the first batch, when nothing is ready.
  useEffect(() => {
    let current = true
    Promise.all([client.openSession(documentId), client.setup(documentId)])
      .then(([view, settings]) => {
        if (!current) return
        apply(view)
        setSetup(settings)
      })
      .catch((error: unknown) => {
        if (current) setUnavailable(connectionFailed(error) ? tPortal('connectionFailed') : error instanceof Error ? error.message : String(error))
      })
    return () => {
      current = false
    }
  }, [client, documentId, apply, tPortal])

  useEffect(() => {
    if (aiVersion === 0) return
    const timer = window.setTimeout(() => void refresh(), REFRESH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [aiVersion, refresh])

  // The countdown of a pending write ticks only while one is pending.
  const pendingWrites = workspace?.delivery.pending.length ?? 0
  useEffect(() => {
    if (pendingWrites === 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [pendingWrites])

  // After a decision the cursor lands in the next proposal's editor. On a narrow screen the segment is shown from its
  // top instead, and no field takes the cursor, so the keyboard does not open (change compact-mobile-workspace).
  useEffect(() => {
    if (!focusNext.current) return
    focusNext.current = false
    window.requestAnimationFrame(() => (isNarrowNow() ? editor.current?.reveal() : editor.current?.focus()))
  }, [selected, revision])

  const segments = useMemo(() => workspace?.segments ?? [], [workspace])
  const current = segments.find((segment) => segment.id === selected) ?? null

  // ------------------------------------------------- claims (change add-parallel-translators)
  // The segment open on this screen is claimed, so no other translator works on it meanwhile. One held or sent by
  // someone else opens read-only; one this screen held and lost (idle, or the connection gone) waits for "Retomar".
  // The lock is derived from the view: only what this screen holds, and a refusal the view does not show yet, are kept.
  const [held, setHeld] = useState<string | null>(null)
  const [refused, setRefused] = useState<(SegmentLock & { segmentId: string }) | null>(null)
  // An older backend has no claims: nothing is locked, and nothing is asked again.
  const [claimsSupported, setClaimsSupported] = useState(true)
  const heldNow = useRef<string | null>(null)
  const lastActivity = useRef(0)
  const lastRenewal = useRef(0)
  useEffect(() => {
    heldNow.current = held
  }, [held])

  const take = useCallback(
    async (segmentId: string) => {
      try {
        await client.claim(documentId, segmentId)
        lastRenewal.current = Date.now()
        setHeld(segmentId)
        setRefused(null)
        // Shown at once; the claim event's refresh confirms it.
        setWorkspace((view) =>
          view === null ? view : { ...view, segments: view.segments.map((item) => (item.id === segmentId ? { ...item, claim: { alias: item.claim?.alias ?? '', mine: true } } : item)) },
        )
      } catch (error) {
        const who = takenBy(error)
        if (who !== null) {
          setHeld((value) => (value === segmentId ? null : value))
          setRefused({ segmentId, kind: who.reason, alias: who.alias })
        } else if (error instanceof PortalApiError && error.status === 404) {
          setClaimsSupported(false)
        }
      }
    },
    [client, documentId],
  )

  const lockOf = (segment: SegmentView): SegmentLock | null => {
    if (!claimsSupported) return null
    if (segment.owner?.mine === false) return { kind: 'owned', alias: segment.owner.alias }
    if (segment.claim?.mine === false) return { kind: 'held', alias: segment.claim.alias }
    // This screen held it, and the server let it go (idle, or no connection for a while).
    if (held === segment.id && segment.claim?.mine !== true) return { kind: 'released', alias: null }
    if (refused?.segmentId === segment.id) return { kind: refused.kind, alias: refused.alias }
    return null
  }

  const claimMine = current?.claim?.mine
  const ownerMine = current?.owner?.mine
  const currentId = current?.id ?? null
  useEffect(() => {
    if (currentId === null || !claimsSupported) return
    if (ownerMine === false || claimMine === false) return
    // This screen's already; or released meanwhile, when it waits for "Retomar".
    if (held === currentId) return
    // Claimed once the translator stays on it: passing through segments with Alt+↓ claims none of them.
    const timer = window.setTimeout(() => void take(currentId), CLAIM_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [currentId, claimMine, ownerMine, held, claimsSupported, take])

  // Activity on the page renews the claim, at most once a minute; an idle screen lets it go after the server's limit.
  useEffect(() => {
    const active = () => {
      lastActivity.current = Date.now()
    }
    const events = ['keydown', 'pointerdown', 'input', 'scroll', 'wheel'] as const
    for (const name of events) window.addEventListener(name, active, { passive: true, capture: true })
    const timer = window.setInterval(() => {
      const segmentId = heldNow.current
      if (segmentId === null || lastActivity.current <= lastRenewal.current) return
      lastRenewal.current = Date.now()
      void take(segmentId)
    }, CLAIM_RENEW_MS / 4)
    return () => {
      for (const name of events) window.removeEventListener(name, active, { capture: true })
      window.clearInterval(timer)
    }
  }, [take])

  // Leaving the Workspace, or the page, lets the segment go.
  useEffect(() => {
    const onPageHide = () => {
      if (heldNow.current !== null) client.releaseClaimOnExit(documentId, heldNow.current)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      if (heldNow.current !== null) void client.releaseClaim(documentId, heldNow.current).catch(() => undefined)
    }
  }, [client, documentId])

  const move = useCallback(
    (step: 1 | -1) => {
      const at = segments.findIndex((segment) => segment.id === selected)
      const next = segments[at + step]
      if (next !== undefined) {
        focusNext.current = true
        setSelected(next.id)
      }
    },
    [segments, selected],
  )

  /** The next segment, after this one, that needs a decision. */
  const advance = useCallback(
    (from: SegmentView) => {
      const open = (segment: SegmentView) => needsDecision(segment) && !takenByOther(segment)
      const next = segments.find((segment) => segment.order > from.order && open(segment)) ?? segments.find((segment) => segment.id !== from.id && open(segment))
      focusNext.current = true
      if (next !== undefined) setSelected(next.id)
    },
    [segments],
  )

  const guard = useCallback(
    async (work: () => Promise<unknown>): Promise<boolean> => {
      try {
        await work()
        await refresh()
        return true
      } catch (error) {
        onError(error)
        await refresh()
        return false
      }
    },
    [refresh, onError],
  )

  const actions: EditorActions = useMemo(
    () => ({
      accept: async (segment, text, confirmReplace, spans) => {
        const ok = await guard(() => client.accept(documentId, segment.id, { text, spans, ...(confirmReplace ? { confirmReplace: true } : {}) }))
        if (ok && !confirmReplace) {
          setLastAccepted(segment.id)
          advance(segment)
        }
        return ok
      },
      regenerate: async (segment, body) => void (await guard(() => client.regenerate(documentId, segment.id, body))),
      refine: async (segment) => void (await guard(() => client.segmentAction(documentId, segment.id, 'refine'))),
      judgeAgain: async (segment) => void (await guard(() => client.segmentAction(documentId, segment.id, 'judge'))),
      retry: async (segment) => void (await guard(() => client.generate(documentId, [segment.id]))),
      undo: async (segment) => {
        if (await guard(() => client.segmentAction(documentId, segment.id, 'undo'))) {
          focusNext.current = true
          setSelected(segment.id)
        }
      },
      skip: async (segment) => {
        if (await guard(() => client.skip(documentId, [segment.id]))) advance(segment)
      },
      unskip: async (segment) => void (await guard(() => client.unskip(documentId, segment.id))),
      setComplex: async (segment, complex) => void (await guard(() => client.setComplex(documentId, segment.id, complex))),
      setClientVisible: async (segment, visible) => {
        // Shown at once; the refresh after the call puts back what the backend has if it failed.
        setWorkspace((view) => (view === null ? view : { ...view, segments: view.segments.map((item) => (item.id === segment.id ? { ...item, clientVisible: visible } : item)) }))
        await guard(() => client.setClientVisibility(documentId, segment.id, visible))
      },
      dismissInconsistency: async (sentence) => void (await guard(() => client.dismissInconsistency(documentId, sentence))),
      applySuggestion: async (segment, confirm) => void (await guard(() => client.applySuggestion(documentId, segment.id, confirm))),
      dismissSuggestion: async (segment) => void (await guard(() => client.dismissSuggestion(documentId, segment.id))),
    }),
    [client, documentId, guard, advance],
  )

  // Shortcuts are bound by `event.code`, the physical key: on macOS, Option
  // with a letter would otherwise type a character instead of acting.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (document.querySelector('dialog[open]') !== null) return
      if ((event.ctrlKey || event.metaKey) && event.code === 'Enter') {
        event.preventDefault()
        editor.current?.accept()
        return
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const digit = /^Digit([1-5])$/.exec(event.code)
        if (digit !== null) {
          event.preventDefault()
          editor.current?.insertMatch(Number(digit[1]) - 1)
          return
        }
        const action: Record<string, () => void> = {
          ArrowDown: () => move(1),
          ArrowUp: () => move(-1),
          KeyR: () => editor.current?.regenerateWithNote(),
          KeyZ: () => {
            const last = segments.find((segment) => segment.id === lastAccepted)
            if (last !== undefined && last.delivery.state === 'queued') void actions.undo(last)
          },
        }
        const run = action[event.code]
        if (run !== undefined) {
          event.preventDefault()
          run()
        }
        return
      }
      if (!typing && event.key === '?') {
        event.preventDefault()
        setSide((value) => (value === 'shortcuts' ? null : 'shortcuts'))
      }
      if (event.key === 'Escape' && !typing) setSide(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move, segments, lastAccepted, actions])

  if (unavailable !== null) {
    return (
      <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-foreground">
        {t('workspaceUnavailable', { message: unavailable })}
      </div>
    )
  }
  if (workspace === null) {
    return (
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="hidden rounded-lg border border-border bg-surface p-3 lg:block">
          <RowSkeleton rows={10} label={t('loadingWorkspace')} />
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <RowSkeleton rows={6} label={t('loadingWorkspace')} />
        </div>
      </div>
    )
  }

  const shown = filter === 'all' ? segments : segments.filter((segment) => segment.flags.some((flag) => flag.level === filter))
  const linkedParagraph = current?.link == null ? null : (paragraphs.find((paragraph) => paragraph.index === current.link!.paragraphIndex) ?? null)
  const segmentComments = current?.link == null ? [] : comments.filter((comment) => comment.paragraphIndex === current.link!.paragraphIndex && comment.resolvedAt === null)

  const list = (
    <SegmentList
      segments={shown}
      selected={selected}
      cursor={workspace.delivery.cursor}
      filter={filter}
      counts={workspace.counts}
      onFilter={setFilter}
      onSelect={(id) => {
        focusNext.current = true
        setSelected(id)
        setListOpen(false)
      }}
    />
  )

  return (
    <div className="space-y-3">
      <StatusLine workspace={workspace} now={now} side={side} onSide={setSide} onListOpen={() => setListOpen(true)} onResume={() => void guard(() => client.resumeDelivery(documentId))} onCancel={() => void guard(() => client.cancelJob(documentId))} />

      <PreparedNotice source={workspace.source} done={current === null} onPrepare={onPrepare} />

      {setup !== null && !setup.ready && (
        <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          {t('languagesMissing')}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="hidden lg:sticky lg:top-44 lg:block lg:max-h-[calc(100dvh-13rem)] lg:self-start lg:overflow-y-auto">{list}</div>
        <div className="min-w-0 space-y-4">
          {workspace.needsGlossaryConfirmation === true ? (
            <GlossaryConfirmCard
              setup={setup}
              onReview={() => setSide('terminology')}
              onConfirm={async () => {
                const confirmed = await guard(async () => setSetup(await client.confirmGlossary(documentId)))
                if (!confirmed) return
                // The work session starts in place: the first batch is generated now.
                await guard(async () => apply(await client.openSession(documentId)))
              }}
            />
          ) : current === null ? (
            <p className="rounded-lg border border-border bg-surface p-6 text-center text-foreground-secondary">{t('nothingToDecide')}</p>
          ) : (
            <SegmentEditor
              // A new segment is a new editor: its text is never another segment's.
              key={current.id}
              ref={editor}
              client={client}
              documentId={documentId}
              segment={current}
              total={segments.length}
              targetLanguage={setup?.settings.targetLanguage ?? null}
              comments={segmentComments}
              paragraphReviewed={linkedParagraph?.reviewed ?? false}
              revision={revision}
              actions={actions}
              now={now}
              spendVisible={workspace.spendVisible === true}
              lock={lockOf(current)}
              onRetake={() => void take(current.id)}
            />
          )}
          {side !== null && (
            <aside className="rounded-lg border border-border bg-surface shadow-soft">
              <div className="flex items-center justify-between border-b border-border px-4 py-2">
                <h3 className="font-display text-base font-semibold text-foreground">{t(`side.${side}`)}</h3>
                <button type="button" onClick={() => setSide(null)} aria-label={t('close')} className="cursor-pointer rounded p-1 text-muted hover:text-foreground">
                  <X aria-hidden="true" className="size-5" />
                </button>
              </div>
              <div className="max-h-[70vh] overflow-y-auto p-3">
                {side === 'activity' && <ActivityList client={client} documentId={documentId} version={revision} onJump={setSelected} />}
                {side === 'terminology' && (
                  <TerminologyPanel client={client} documentId={documentId} segments={segments} version={revision} onJump={setSelected} onChanged={() => void refresh()} onError={onError} />
                )}
                {side === 'setup' && setup !== null && <SetupPanel client={client} documentId={documentId} setup={setup} onSetup={setSetup} onError={onError} />}
                {side === 'shortcuts' && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    {SHORTCUTS.map(([keys, label]) => (
                      <div key={keys} className="contents">
                        <dt>
                          <kbd className="rounded bg-surface-secondary px-2 py-0.5 font-mono text-xs text-foreground">{keys}</kbd>
                        </dt>
                        <dd className="text-foreground-secondary">{t(`shortcut.${label}`)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* On a narrow screen the list is a drawer over the page. */}
      {listOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t('segments')}>
          <button type="button" aria-label={t('close')} className="absolute inset-0 bg-navy-ink/60" onClick={() => setListOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[min(22rem,90vw)] overflow-y-auto bg-background p-3 shadow-lifted">{list}</div>
        </div>
      )}
    </div>
  )
}

const STATUS_DOT: Record<SegmentView['status'], string> = {
  'no-proposal': 'bg-disabled',
  generating: 'bg-info motion-safe:animate-pulse',
  proposed: 'bg-primary',
  failed: 'bg-error',
  rejected: 'bg-muted',
  queued: 'bg-accent',
  waiting: 'bg-warning',
  delivered: 'bg-success',
  'in-document': 'bg-success',
  skipped: 'bg-disabled',
}

function SegmentList({
  segments,
  selected,
  cursor,
  filter,
  counts,
  onFilter,
  onSelect,
}: {
  segments: SegmentView[]
  selected: string | null
  cursor: string | null
  filter: FlagLevel | 'all'
  counts: Record<FlagLevel, number>
  onFilter: (filter: FlagLevel | 'all') => void
  onSelect: (id: string) => void
}) {
  const t = useTranslations('portal.ai')
  return (
    <nav aria-label={t('segments')} className="rounded-lg border border-border bg-surface shadow-soft">
      <div className="flex flex-wrap items-center gap-1 border-b border-border p-2">
        {(['all', ...FLAG_LEVELS] as const).map((level) => (
          <button
            key={level}
            type="button"
            aria-pressed={filter === level}
            onClick={() => onFilter(level)}
            className={`min-h-8 cursor-pointer rounded-full px-2.5 text-xs font-semibold transition-colors ${
              filter === level ? 'bg-primary text-on-primary' : 'bg-surface-secondary text-foreground-secondary hover:text-foreground'
            }`}
          >
            {level === 'all' ? t('filterAll') : t(`levelCount.${level}`, { count: counts[level] })}
          </button>
        ))}
      </div>
      {segments.length === 0 ? (
        <p className="p-3 text-sm text-muted">{t('filterEmpty')}</p>
      ) : (
        <ol>
          {segments.map((segment) => {
            const Icon = segment.level === null ? null : LEVEL_STYLE[segment.level].Icon
            return (
              <li key={segment.id} className="[contain-intrinsic-size:auto_44px] [content-visibility:auto]">
                <button
                  type="button"
                  aria-current={segment.id === selected ? 'true' : undefined}
                  onClick={() => onSelect(segment.id)}
                  className={`flex min-h-11 w-full cursor-pointer items-center gap-2 border-l-4 px-2 py-1.5 text-left text-sm transition-colors hover:bg-surface-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    segment.id === selected ? 'border-l-primary bg-primary-soft/60' : 'border-l-transparent'
                  }`}
                >
                  <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${STATUS_DOT[shownStatus(segment)]}`} />
                  <span className="w-9 shrink-0 tabular-nums text-xs text-muted">{segment.order}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-foreground">{segment.text}</span>
                    <span className="block truncate text-xs text-foreground-secondary">
                      {shownStatus(segment) === 'waiting' ? t('waitingFor', { segment: segment.delivery.waitingFor ?? '' }) : t(`status.${shownStatus(segment)}`)}
                      {segment.id === cursor && ` · ${t('deliveryCursor')}`}
                      {segment.updated !== null && ` · ${t('updated')}`}
                      {segment.editDraft !== null && ` · ${t('edited')}`}
                      {segment.suggestion !== null && ` · ${t('hasSuggestion')}`}
                      {segment.owner != null
                        ? ` · ${segment.owner.mine ? t('claim.listSentByMe') : t('claim.listSentBy', { alias: segment.owner.alias })}`
                        : segment.claim?.mine === false && ` · ${t('claim.listHeld', { alias: segment.claim.alias })}`}
                    </span>
                  </span>
                  {takenByOther(segment) && <Lock aria-label={t('claim.lockedHint')} className="size-4 shrink-0 text-muted" />}
                  {!segment.clientVisible && <EyeOff aria-label={t('clientHidden')} className="size-4 shrink-0 text-muted" />}
                  {Icon !== null && segment.level !== null && <Icon aria-label={t(`level.${segment.level}`)} className={`size-4 shrink-0 ${LEVEL_STYLE[segment.level].text}`} />}
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </nav>
  )
}

/**
 * The prepared text is about to end: fewer segments remain ahead than the work
 * session keeps ready, and pages remain to prepare. Not an error: the session
 * simply goes on when the next stretch of pages is confirmed.
 */
function PreparedNotice({ source, done, onPrepare }: { source: WorkspaceView['source']; done: boolean; onPrepare: () => void }) {
  const t = useTranslations('portal.ai')
  if (source.remainingAhead >= source.aheadTarget) return null
  if (source.open === null && source.nextFrom === null) return null
  const open = source.open
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border-strong bg-surface-secondary px-3 py-2 text-sm text-foreground">
      <span>{done ? t('preparedDone') : t('preparedEnding', { count: source.remainingAhead })}</span>
      <button type="button" onClick={onPrepare} className="cursor-pointer font-semibold text-primary underline underline-offset-2">
        {open === null
          ? t('preparedNext', { from: source.nextFrom ?? 1 })
          : open.status === 'review'
            ? t('preparedOpenReview', { from: open.from, to: open.to })
            : open.status === 'extracting'
              ? t('preparedOpenExtracting', { from: open.from, to: open.to })
              : t('preparedOpenFailed', { from: open.from, to: open.to })}
      </button>
    </p>
  )
}

/** What is happening now: the session's batch, what is ready ahead, the write to the Doc, the spend, what waits for the translator. */
function StatusLine({
  workspace,
  now,
  side,
  onSide,
  onListOpen,
  onResume,
  onCancel,
}: {
  workspace: WorkspaceView
  now: number
  side: Side
  onSide: (side: Side) => void
  onListOpen: () => void
  onResume: () => void
  onCancel: () => void
}) {
  const t = useTranslations('portal.ai')
  const format = useFormatter()
  const { job, delivery, spend, counts } = workspace
  const active = job !== null && (job.status === 'running' || job.status === 'queued')
  const percent = spend.budgetUsd > 0 ? Math.min(100, Math.round((spend.spentUsd / spend.budgetUsd) * 100)) : 0
  const usd = (value: number) => format.number(value, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
  const pending = delivery.pending[0]
  const toggle = (name: Exclude<Side, null>) => onSide(side === name ? null : name)
  return (
    <section aria-label={t('statusLine')} aria-live="polite" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-soft">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" onClick={onListOpen} className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-border-strong px-2 text-xs font-semibold lg:hidden">
          <PanelLeft aria-hidden="true" className="size-4" />
          {t('segments')}
        </button>
        <span className="text-foreground">
          {active
            ? job.current === null
              ? t('jobQueued', { kind: t(`jobKind.${job.kind}`) })
              : t('jobRunning', {
                  kind: t(`jobKind.${job.kind}`),
                  segments: `${job.current.segmentIds[0] ?? ''}–${job.current.segmentIds.at(-1) ?? ''}`,
                  // In capitals, as the step shows itself while it runs (TextSkeleton).
                  stage: (job.current.stage === null ? t('waitingTurn') : t(`stageRunning.${job.current.stage}`)).toLocaleUpperCase('es'),
                })
            : job !== null && job.status !== 'done'
              ? t('jobEnded', { status: t.has(`jobStatus.${job.status}`) ? t(`jobStatus.${job.status}` as never) : job.status })
              : t('sessionIdle')}
          {active && job.kind === 'run' && ` · ${t('jobProgress', { done: job.done, total: job.total })}`}
        </span>
        {active && (
          <button type="button" onClick={onCancel} className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted underline underline-offset-2">
            <Square aria-hidden="true" className="size-3" />
            {t('stop')}
          </button>
        )}
        <span className="text-foreground-secondary">{t('readyAhead', { count: workspace.ready })}</span>
        {/* The translator's own credited words of the original (change add-parallel-translators). */}
        {workspace.myWords !== undefined && (
          <span className="tabular-nums text-foreground-secondary" title={t('claim.myWordsHint')}>
            {t('claim.myWords', { words: format.number(workspace.myWords.words, { useGrouping: 'always' }) })}
          </span>
        )}
        <span className="text-foreground-secondary">
          {delivery.paused !== null
            ? null
            : pending !== undefined
              ? (pending.dueAt ?? 0) > now
                ? t('docWriting', { segment: pending.segmentId, seconds: Math.ceil((pending.dueAt! - now) / 1000) })
                : t('docWritingNow', { segment: pending.segmentId })
              : delivery.waiting.length > 0
                ? t('docWaiting', { count: delivery.waiting.length, segment: delivery.cursor ?? '' })
                : delivery.enabled
                  ? t('docIdle')
                  : t('docDisabled')}
        </span>
        {workspace.spendVisible === true && (
          <span className="text-foreground-secondary" title={[...spend.models.map((model) => `${model.model}: ${usd(model.usd)}`), `DeepL: ${usd(spend.deepl.usd)}`, `${t('judge')}: ${usd(spend.judge.usd)}`].join(' · ')}>
            {t('spend', { spent: usd(spend.spentUsd), budget: usd(spend.budgetUsd), percent })}
          </span>
        )}
        <span className="flex items-center gap-2">
          {FLAG_LEVELS.map((level) => (counts[level] > 0 ? <LevelBadge key={level} level={level} count={counts[level]} /> : null))}
        </span>
        <span className="flex-1" />
        <div className="flex flex-wrap items-center gap-1">
          <ToolButton onClick={() => toggle('terminology')}>
            <BookOpen aria-hidden="true" className="size-4" />
            {t('terminologyButton', { count: workspace.pendingSuggestions })}
          </ToolButton>
          <ToolButton onClick={() => toggle('activity')}>
            <ScrollText aria-hidden="true" className="size-4" />
            {t('side.activity')}
          </ToolButton>
          <ToolButton onClick={() => toggle('setup')}>
            <Settings2 aria-hidden="true" className="size-4" />
            {t('side.setup')}
          </ToolButton>
          <ToolButton onClick={() => toggle('shortcuts')} title={t('side.shortcuts')}>
            <Keyboard aria-hidden="true" className="size-4" />
            <span className="sr-only">{t('side.shortcuts')}</span>
          </ToolButton>
        </div>
      </div>
      {delivery.paused !== null && (
        // A paused delivery says why, and names what the translator can do about it.
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-foreground">
          <ListTree aria-hidden="true" className="size-4 text-warning" />
          <span>
            {t('docPaused')} {t.has(`pause.${delivery.paused.reason}`) ? t(`pause.${delivery.paused.reason}` as never) : delivery.paused.message}
            {delivery.paused.reason === 'not-shared' && ` ${delivery.paused.message}`}
          </span>
          {delivery.paused.reason === 'unrecognized-tail' && (
            <button type="button" onClick={onResume} className="cursor-pointer font-semibold text-primary underline underline-offset-2">
              {t('confirmDelivery')}
            </button>
          )}
        </p>
      )}
    </section>
  )
}

/** The document's AI, terminology and delivery actions, newest first, each with its reason. */
function ActivityList({ client, documentId, version, onJump }: { client: PortalClient; documentId: string; version: number; onJump: (segmentId: string) => void }) {
  const t = useTranslations('portal.ai')
  const format = useFormatter()
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [next, setNext] = useState<number | null>(null)

  useEffect(() => {
    let current = true
    client
      .activity(documentId, null)
      .then((page) => {
        if (!current) return
        setEntries(page.entries)
        setNext(page.next)
      })
      .catch(() => {
        if (current) setEntries([])
      })
    return () => {
      current = false
    }
  }, [client, documentId, version])

  if (entries === null) return <RowSkeleton rows={6} label={t('loadingActivity')} />
  if (entries.length === 0) return <p className="p-2 text-sm text-muted">{t('noActivity')}</p>
  const reasonOf = (entry: ActivityEntry): string | null => {
    const after = (entry.after ?? {}) as Record<string, unknown>
    for (const key of ['reason', 'message', 'status']) if (typeof after[key] === 'string' && after[key] !== '') return after[key]
    if (typeof after['source'] === 'string' && typeof after['target'] === 'string') return `${after['source']} → ${after['target']}`
    return null
  }
  return (
    <div>
      <ul className="space-y-1">
        {entries.map((entry) => {
          const reason = reasonOf(entry)
          return (
            <li key={entry.id} className="rounded-md border border-border px-2 py-1.5 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold text-foreground">{t.has(`action.${entry.action}`) ? t(`action.${entry.action}` as never) : entry.action}</span>
                {entry.target.kind === 'segment' && entry.target.id !== undefined && (
                  <button type="button" onClick={() => onJump(entry.target.id!)} className="cursor-pointer text-xs text-primary underline underline-offset-2">
                    {entry.target.id}
                  </button>
                )}
                <span className="text-xs text-muted">{entry.actorRole === 'system' ? t('actorSystem') : entry.actorAlias}</span>
                <time className="ml-auto text-xs text-muted" dateTime={new Date(entry.at).toISOString()}>
                  {format.dateTime(new Date(entry.at), { dateStyle: 'short', timeStyle: 'short' })}
                </time>
              </div>
              {reason !== null && <p className="text-xs text-foreground-secondary">{reason}</p>}
            </li>
          )
        })}
      </ul>
      {next !== null && (
        <button
          type="button"
          className="mt-2 cursor-pointer text-xs text-primary underline underline-offset-2"
          onClick={() =>
            void client.activity(documentId, next).then((page) => {
              setEntries((current) => [...(current ?? []), ...page.entries])
              setNext(page.next)
            })
          }
        >
          {t('loadMore')}
        </button>
      )}
    </div>
  )
}

/** Settings and the document analysis, which the translator can change. */
/**
 * The languages offered, as the backend codes them (`LANGUAGE_NAMES` in
 * api/src/portal/translate/shared-context.ts). DeepL takes a bare language as
 * the source, so variants are offered for the target only.
 */
const SOURCE_LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pt'] as const
const TARGET_LANGUAGES = ['de', 'en', 'en-gb', 'en-us', 'es', 'es-419', 'fr', 'it', 'nl', 'pt', 'pt-br', 'pt-pt'] as const

/** A language by its name, saved as its code; a code set earlier that is not in the list is still shown. */
function LanguageSelect({ codes, value, onChange, className }: { codes: readonly string[]; value: string | null; onChange: (code: string) => void; className: string }) {
  const t = useTranslations('portal.ai')
  const known = (code: string) => (codes as readonly string[]).includes(code) || TARGET_LANGUAGES.includes(code as (typeof TARGET_LANGUAGES)[number])
  const options = [...codes, ...(value !== null && value !== '' && !codes.includes(value) ? [value] : [])]
    .map((code) => ({ code, name: known(code) ? t(`languageName.${code}`) : code }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  return (
    <select required value={value ?? ''} onChange={(event) => onChange(event.target.value)} className={className}>
      <option value="" disabled>
        {t('chooseLanguage')}
      </option>
      {options.map(({ code, name }) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </select>
  )
}

function SetupPanel({ client, documentId, setup, onSetup, onError }: { client: PortalClient; documentId: string; setup: SetupView; onSetup: (setup: SetupView) => void; onError: (error: unknown) => void }) {
  const t = useTranslations('portal.ai')
  const [form, setForm] = useState(setup.settings)
  const [summary, setSummary] = useState(setup.analysis?.summary ?? '')
  const [busy, setBusy] = useState(false)
  const run = async (work: () => Promise<SetupView>) => {
    setBusy(true)
    try {
      onSetup(await work())
    } catch (error) {
      onError(error)
    } finally {
      setBusy(false)
    }
  }
  const field = 'mt-1 block min-h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm font-normal text-foreground'
  return (
    <div className="space-y-5 text-sm">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          void run(() => client.putSettings(documentId, { ...form }))
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-muted">
            {t('sourceLanguage')}
            <LanguageSelect codes={SOURCE_LANGUAGES} value={form.sourceLanguage} onChange={(code) => setForm({ ...form, sourceLanguage: code })} className={field} />
          </label>
          <label className="text-xs font-semibold text-muted">
            {t('targetLanguage')}
            <LanguageSelect codes={TARGET_LANGUAGES} value={form.targetLanguage} onChange={(code) => setForm({ ...form, targetLanguage: code })} className={field} />
          </label>
          <label className="text-xs font-semibold text-muted">
            {t('mode')}
            <select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as typeof form.mode })} className={field}>
              {(['quick', 'normal', 'refined'] as const).map((mode) => (
                <option key={mode} value={mode}>
                  {t(`modeName.${mode}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">
            {t('style')}
            <input value={form.style} onChange={(event) => setForm({ ...form, style: event.target.value })} className={field} />
          </label>
        </div>
        <label className="block text-xs font-semibold text-muted">
          {t('audience')}
          <input value={form.audience} onChange={(event) => setForm({ ...form, audience: event.target.value })} className={field} />
        </label>
        <label className="flex items-center gap-2 text-foreground">
          <input type="checkbox" checked={form.translatorNotes} onChange={(event) => setForm({ ...form, translatorNotes: event.target.checked })} />
          {t('translatorNotes')}
        </label>
        <label className="flex items-center gap-2 text-foreground">
          <input type="checkbox" checked={form.freeRestructuring} onChange={(event) => setForm({ ...form, freeRestructuring: event.target.checked })} />
          {t('freeRestructuring')}
        </label>
        <p className="text-xs text-foreground-secondary">{t('settingsApplyLater')}</p>
        <button type="submit" disabled={busy} className="min-h-9 cursor-pointer rounded-md bg-primary px-3 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50">
          {t('saveSettings')}
        </button>
      </form>

      <section>
        <h4 className="mb-1 font-semibold text-foreground">{t('analysisTitle')}</h4>
        {setup.analysis === null ? (
          <p className="text-foreground-secondary">
            {setup.analysisStatus === 'running' ? t('analysisRunning') : setup.analysisStatus === 'failed' ? t('analysisFailed', { reason: setup.analysisError ?? '' }) : t('analysisNone')}
          </p>
        ) : (
          <>
            <label className="block text-xs font-semibold text-muted">
              {t('analysisSummary')}
              <textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} className={`${field} py-2`} />
            </label>
            <p className="mt-2 whitespace-pre-line text-xs text-foreground-secondary">{setup.analysis.toneAndStyle}</p>
            {setup.analysis.challenges.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-foreground-secondary">
                {setup.analysis.challenges.map((challenge) => (
                  <li key={challenge.passage}>
                    <span className="font-semibold text-foreground">{challenge.passage}</span>: {challenge.type} → {challenge.approach}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {setup.analysis !== null && (
            <ToolButton disabled={busy || summary.trim() === setup.analysis.summary} onClick={() => void run(() => client.editAnalysis(documentId, { summary }))}>
              {t('saveAnalysis')}
            </ToolButton>
          )}
          <ToolButton disabled={busy || !setup.ready} onClick={() => void run(() => client.reanalyse(documentId))}>
            {setup.analysis === null ? t('analyse') : t('analyseAgain')}
          </ToolButton>
        </div>
      </section>

      {setup.complexMarks.length > 0 && (
        <section>
          <h4 className="mb-1 font-semibold text-foreground">{t('complexTitle', { count: setup.complexMarks.length })}</h4>
          <ul className="space-y-1">
            {setup.complexMarks.map((mark) => (
              <li key={mark.segmentId} className="flex flex-wrap items-baseline gap-x-2 text-xs text-foreground-secondary">
                <span className="font-semibold text-foreground">{mark.segmentId}</span>
                <span>{t('complexMark', { by: t(`complexBy.${mark.by}`), reason: mark.reason })}</span>
                <button
                  type="button"
                  disabled={busy}
                  className="cursor-pointer text-primary underline underline-offset-2"
                  onClick={() =>
                    void run(async () => {
                      await client.setComplex(documentId, mark.segmentId, false)
                      return await client.setup(documentId)
                    })
                  }
                >
                  {t('removeMark')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/**
 * Shown in place of the work session until the glossary is confirmed (OpenSpec
 * change close-pipeline-quality-gaps): its terms go into every draft, so it is
 * looked at once before the first one.
 */
function GlossaryConfirmCard({ setup, onReview, onConfirm }: { setup: SetupView | null; onReview: () => void; onConfirm: () => Promise<void> }) {
  const t = useTranslations('portal.ai.glossaryConfirm')
  const [busy, setBusy] = useState(false)
  const running = setup?.analysisStatus === 'running'
  const entries = setup?.glossary ?? []
  // The judge's doubts (change extend-judge-responsibilities): the entries it questions come first, so none is left out of the list.
  const audit = setup?.glossaryAudit ?? null
  const doubtOf = (entryId: string) => audit?.doubts.find((doubt) => doubt.entryId === entryId) ?? null
  const doubtful = entries.filter((entry) => doubtOf(entry.id) !== null)
  const shown = [...doubtful, ...entries.filter((entry) => doubtOf(entry.id) === null).slice(0, Math.max(0, 8 - doubtful.length))]
  return (
    <section aria-labelledby="glossary-confirm-title" className="space-y-3 rounded-lg border border-primary/40 bg-surface p-4 shadow-soft">
      <h3 id="glossary-confirm-title" className="font-display text-base font-semibold text-foreground">
        {t('title')}
      </h3>
      <p className="text-sm text-foreground-secondary">{t('why', { count: entries.length })}</p>
      <AuditLine audit={audit} />
      {entries.length > 0 && (
        <ul className="space-y-0.5 text-sm">
          {shown.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-foreground">{entry.source}</span>
              <span aria-hidden="true" className="text-muted">
                →
              </span>
              <span className="text-foreground">{entry.target}</span>
              {entry.required && <span className="rounded-full bg-primary-soft px-2 text-xs font-semibold text-primary">{t('required')}</span>}
              <DoubtLine doubt={doubtOf(entry.id)} />
            </li>
          ))}
          {entries.length > shown.length && <li className="text-xs text-muted">{t('more', { count: entries.length - shown.length })}</li>}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || running || setup === null}
          onClick={() => {
            setBusy(true)
            void onConfirm().finally(() => setBusy(false))
          }}
          className="min-h-10 cursor-pointer rounded-md bg-primary px-3 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('confirm')}
        </button>
        <button type="button" onClick={onReview} className="min-h-10 cursor-pointer px-2 text-sm text-primary underline underline-offset-2">
          {t('review')}
        </button>
        {running && <span className="text-xs text-muted">{t('analysisRunning')}</span>}
      </div>
    </section>
  )
}
