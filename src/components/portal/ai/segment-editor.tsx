'use client'

import { Check, ChevronDown, ChevronUp, EyeOff, History, Info, Lock, Pencil, RefreshCw, SkipForward, Sparkles, Undo2 } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useIsNarrow } from '@/hooks/use-is-narrow'
import type { PortalClient } from '@/services/portal'
import type { PortalComment } from '@/types/portal'
import type { Emphasis, EmphasisStyle, Flag, JudgeCriterion, Judgment, MemoryMatch, OpenFinding, SegmentView } from '@/types/portal-ai'
import { JUDGE_CRITERIA } from '@/types/portal-ai'
import { applyStyle, missingEmphasis, reanchor, sameEmphasis } from './emphasis'
import { ActionMenu, ConfirmChange, FlagList, NoticeChip, OpenFindingList, TextSkeleton, ToolButton, useFailureReason, useFindingText, useFlagDetail, useReasonText, useStepReason } from './pieces'
import type { MenuAction } from './pieces'
import { regenerationFailure, shownStatus, showsSkeleton, whileGenerating } from './segment-view'
import { StepTimeline } from './step-timeline'
import { DecoratedText, DecoratedTextarea, decorate, DiffText, diffWords, withoutEmphasisTags } from './text'

/** How long after the last keystroke the edit is saved. */
const SAVE_DELAY_MS = 800

export interface EditorHandle {
  focus: () => void
  /** Shows the segment from its top, below the narrow screen's header strip. */
  reveal: () => void
  accept: () => void
  regenerateWithNote: () => void
  insertMatch: (index: number) => void
}

export interface EditorActions {
  /** Accepts the text; resolves to whether it went through. */
  accept: (segment: SegmentView, text: string, confirmReplace: boolean, spans: Emphasis[]) => Promise<boolean>
  regenerate: (segment: SegmentView, body: { note?: string; reinforce?: boolean; commentId?: string; findingId?: string; findingIds?: string[] }) => Promise<void>
  refine: (segment: SegmentView) => Promise<void>
  judgeAgain: (segment: SegmentView) => Promise<void>
  retry: (segment: SegmentView) => Promise<void>
  undo: (segment: SegmentView) => Promise<void>
  skip: (segment: SegmentView) => Promise<void>
  unskip: (segment: SegmentView) => Promise<void>
  setComplex: (segment: SegmentView, complex: boolean) => Promise<void>
  /** Shows the segment's paragraph to the client or hides it; delivery is unchanged. */
  setClientVisible: (segment: SegmentView, visible: boolean) => Promise<void>
  dismissInconsistency: (sentence: string) => Promise<void>
  applySuggestion: (segment: SegmentView, confirm: boolean) => Promise<void>
  dismissSuggestion: (segment: SegmentView) => Promise<void>
}

interface Props {
  client: PortalClient
  documentId: string
  segment: SegmentView
  total: number
  targetLanguage: string | null
  /** Open comments on the paragraph this segment's translation is in. */
  comments: PortalComment[]
  /** Whether the paragraph it was delivered to is marked reviewed. */
  paragraphReviewed: boolean
  /** Bumped on every change of the segment, so its history reloads. */
  revision: number
  actions: EditorActions
  now: number
  /** PORTAL_SHOW_SPEND: the history shows each step's cost. */
  spendVisible?: boolean
  /**
   * Why this screen may not change the segment (change add-parallel-translators): another translator holds it
   * (`held`) or sent it (`owned`), or this screen's claim was released for inactivity (`released`).
   */
  lock?: SegmentLock | null
  /** Takes a released segment back, when it is still free. */
  onRetake?: () => void
}

export interface SegmentLock {
  kind: 'held' | 'owned' | 'released'
  alias: string | null
}

/**
 * The current segment: its source beside its proposal, which the translator
 * edits in place. The text in the editor is the translator's: no refresh,
 * regeneration or glossary change ever replaces it — a newer proposal is
 * offered beside it, with what changed. While that proposal is made, a skeleton
 * takes the text's place, as in a first generation, and the text returns as it was.
 */
export const SegmentEditor = forwardRef<EditorHandle, Props>(function SegmentEditor(
  { client, documentId, segment, total, targetLanguage, comments, paragraphReviewed, revision, actions, now, spendVisible = false, lock = null, onRetake },
  ref,
) {
  const t = useTranslations('portal.ai')
  const reasonText = useReasonText()
  const flagDetail = useFlagDetail()
  const findingText = useFindingText()
  const failureReason = useFailureReason()
  const stepReason = useStepReason()
  const format = useFormatter()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const article = useRef<HTMLElement>(null)
  const proposed = segment.proposal?.text ?? ''
  const settled = segment.delivery.state === 'delivered' || segment.delivery.state === 'in-document'
  const fromAccepted = segment.editDraft === null && (settled || segment.status === 'queued' || segment.status === 'waiting') && segment.accepted !== null
  const baseline = segment.editDraft?.text ?? (fromAccepted ? segment.accepted!.text : proposed)
  const baselineSpans = segment.editDraft !== null ? (segment.editDraft.spans ?? []) : fromAccepted ? (segment.accepted!.spans ?? []) : (segment.proposal?.spans ?? [])

  // The editor's text is local state. It starts from the saved edit or the
  // proposal, and from then on only the translator changes it.
  const [text, setText] = useState(baseline)
  // The emphasis of the text in the editor: it follows the words as they are edited (design D11).
  const [spans, setSpans] = useState<Emphasis[]>(baselineSpans)
  const [dirty, setDirty] = useState(segment.editDraft !== null)
  const [basedOn, setBasedOn] = useState(segment.editDraft?.baseVersion ?? segment.proposal?.version ?? 0)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // The unapplied critique findings the open note was written from; set only while the note box is open.
  const [noteFindings, setNoteFindings] = useState<string[]>([])
  // The remarks ticked in the list, to be used together as one note (change route-findings-to-revision).
  const [selected, setSelected] = useState<string[]>([])
  const closeNote = () => {
    setNote(null)
    setNoteFindings([])
    setSelected([])
  }
  const noteFrom = (findings: OpenFinding[]) => {
    // Prefilled, never sent: the translator edits, sends or closes it. Several remarks are numbered in the list's order.
    setNote(findings.length === 1 ? `${findingText.issue(findings[0]!.issue)} — ${findingText.fix(findings[0]!.fix)}` : findings.map((finding, i) => `${i + 1}) ${findingText.issue(finding.issue)} — ${findingText.fix(finding.fix)}`).join(' '))
    setNoteFindings(findings.map((finding) => finding.findingId))
  }
  const [showHistory, setShowHistory] = useState(false)
  const [confirming, setConfirming] = useState<'replace' | 'suggestion' | null>(null)
  const [seenUpdate, setSeenUpdate] = useState(false)
  // On a narrow screen the proposal is read, and turned into the text field only on request; an edit under way
  // always shows the field (change compact-mobile-workspace). A new segment is a new editor, so this resets.
  const narrow = useIsNarrow()
  const [editing, setEditing] = useState(false)
  const locked = lock !== null
  const readOnly = locked || (narrow && !editing && !dirty)
  const startEditing = () => {
    setEditing(true)
    window.requestAnimationFrame(() => textarea.current?.focus())
  }

  // A first generation, a regeneration, or the judge's follow-up: all shown the same way, with nothing of the previous
  // version (change match-regeneration-to-first-generation). What is shown is read from `shown`; the editing, from `segment`.
  const generating = shownStatus(segment) === 'generating'
  const skeleton = showsSkeleton(segment, dirty)
  const shown = useMemo(() => (generating ? whileGenerating(segment) : segment), [generating, segment])
  const failedWhy = regenerationFailure(segment)

  // A complex segment left unreinforced by the cap says so once, in its complexity notice, instead of repeating the
  // mark's reason in the flag list; the flag keeps its level and count (change fold-complex-not-reinforced-notice).
  const notReinforced = shown.complex !== null && shown.proposal?.reinforced === 'no' && shown.flags.some((flag) => flag.type === 'complex-not-reinforced')
  const listedFlags = notReinforced ? shown.flags.filter((flag) => flag.type !== 'complex-not-reinforced') : shown.flags
  const complexLine =
    segment.complex === null ? '' : `${t('complexMark', { by: t(`complexBy.${segment.complex.by}`), reason: segment.complex.reason })}${notReinforced ? ` · ${t('notReinforcedCap')}` : ''}`

  const version = segment.proposal?.version ?? 0
  // A newer proposal than the one the editor started from: taken at once when
  // nothing was typed, offered beside the edit when something was.
  if (version !== basedOn && !dirty) {
    setBasedOn(version)
    setText(baseline)
    setSpans(baselineSpans)
  }
  const newer = !generating && dirty && version > basedOn && proposed !== '' && proposed !== text
  // A delivered segment's newer version (regenerated after delivery) is offered beside the delivered text, which the
  // editor keeps showing; accepting it replaces the paragraph (change show-regeneration-of-delivered-segments).
  const [keptDelivered, setKeptDelivered] = useState<number | null>(null)
  const newerThanDelivered =
    fromAccepted && !dirty && !generating && segment.accepted !== null && version > segment.accepted.version && proposed !== '' && proposed !== text && keptDelivered !== version

  // Opening a segment tells the server which version was seen.
  useEffect(() => {
    if (!locked && segment.proposal !== null && segment.proposal.version > 0) void client.seen(documentId, segment.id).catch(() => undefined)
  }, [client, documentId, segment.id, segment.proposal, locked])

  // The edit is saved a moment after the last keystroke, so a reload keeps it.
  useEffect(() => {
    if (!dirty || locked) return
    const timer = window.setTimeout(() => {
      if (text.trim() !== '') void client.saveEdit(documentId, segment.id, text, spans).catch(() => undefined)
    }, SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [client, documentId, segment.id, text, spans, dirty, locked])

  const change = (value: string) => {
    setSpans((current) => reanchor(text, value, current))
    setText(value)
    setDirty(true)
  }

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }

  // The judge's follow-up is pending: shown as a generation; a regeneration waits for it (the server would refuse it).
  const followUp = segment.followUp ?? null
  const regenerating = generating || followUp !== null
  const followUpWhy = followUp === null ? '' : t(`followUp.why.${followUp.why === 'complex' || followUp.why === 'scores' ? followUp.why : 'other'}`)
  const canEdit = !locked && !generating && segment.delivery.state !== 'skipped' && segment.delivery.state !== 'writing'
  const hasText = text.trim() !== ''
  // What is in the document changes when its text or only its emphasis does.
  const changedFromAccepted = text !== (segment.accepted?.text ?? '') || !sameEmphasis(spans, segment.accepted?.spans ?? [])
  const pending = segment.delivery.dueAt !== null && segment.delivery.state === 'queued'
  const secondsLeft = pending ? Math.max(0, Math.ceil((segment.delivery.dueAt! - now) / 1000)) : 0

  const accept = () => {
    if (!hasText || busy || generating || locked) return
    // Text already in the document is only replaced after the translator has seen before and after.
    if (settled) {
      if (changedFromAccepted) setConfirming('replace')
      return
    }
    void run(async () => {
      if (await actions.accept(segment, text, false, spans)) setDirty(false)
    })
  }
  const matches: Array<{ sentence: string; match: MemoryMatch }> = useMemo(
    () => (segment.proposal?.matches ?? []).flatMap((sentence) => sentence.matches.map((match) => ({ sentence: sentence.sentence, match }))).slice(0, 5),
    [segment.proposal],
  )
  const insertMatch = (index: number) => {
    const match = matches[index]?.match
    const field = textarea.current
    if (match === undefined || !canEdit) return
    // At the cursor; nothing is accepted until the translator accepts.
    const start = field?.selectionStart ?? text.length
    const end = field?.selectionEnd ?? text.length
    const inserted = withoutEmphasisTags(match.target)
    change(`${text.slice(0, start)}${inserted}${text.slice(end)}`)
    window.requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + inserted.length, start + inserted.length)
    })
  }

  useImperativeHandle(ref, () => ({
    focus: () => textarea.current?.focus(),
    reveal: () => article.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
    accept,
    regenerateWithNote: () => setNote((current) => current ?? ''),
    insertMatch,
  }))

  const decorations = useMemo(
    () =>
      decorate(shown, text, {
        glossary: (source, target, required) => t(required ? 'highlight.glossaryRequired' : 'highlight.glossary', { source, target }),
        memory: (kind, score) => t('highlight.memory', { kind: t(`matchKind.${kind}`), score }),
        // A tooltip cannot carry formatting, so the tags are only removed.
        value: (flag) => t('highlight.value', { detail: withoutEmphasisTags(flagDetail(flag)) }),
      }),
    [shown, text, t, flagDetail],
  )

  // The segment's actions, shared by the wide screen's buttons and the narrow screen's menu.
  const proposalMade = segment.proposal !== null && segment.proposal.version > 0
  const skipped = segment.delivery.state === 'skipped'
  const canReinforce = !skipped && proposalMade
  const canRefine = !skipped && proposalMade && segment.proposal?.refined !== true
  const canSkip = !skipped && segment.delivery.state === 'none'
  const regenerateLabel = proposalMade ? t('regenerate') : t('generate')
  const reinforce = () => void run(() => actions.regenerate(segment, { reinforce: true }))
  const refine = () => void run(() => actions.refine(segment))
  const skip = () => void run(() => actions.skip(segment))
  const toggleHistory = () => setShowHistory((value) => !value)
  const menuActions: MenuAction[] = locked
    ? [{ label: t('history'), icon: <History aria-hidden="true" className="size-4" />, onSelect: toggleHistory }]
    : [
    ...(canReinforce ? [{ label: t('reinforce'), icon: <Sparkles aria-hidden="true" className="size-4" />, onSelect: reinforce, disabled: busy || regenerating, title: followUp !== null ? t('followUp.regenerateLater') : t('reinforceHint') }] : []),
    ...(canRefine ? [{ label: t('refine'), onSelect: refine, disabled: busy || regenerating }] : []),
    ...(canSkip ? [{ label: t('skip'), icon: <SkipForward aria-hidden="true" className="size-4" />, onSelect: skip, disabled: busy }] : []),
    ...(readOnly && canEdit && !generating ? [{ label: t('edit'), icon: <Pencil aria-hidden="true" className="size-4" />, onSelect: startEditing }] : []),
    { label: t('history'), icon: <History aria-hidden="true" className="size-4" />, onSelect: toggleHistory },
  ]
  const origin = shown.proposal?.origin ?? null
  const judgment = shown.proposal?.judgment ?? null
  const draftReason = origin?.draftReason == null ? null : t('draftReason', { reason: stepReason(origin.draftReason) })
  // The system's own instruction after a glossary change is worded and not quoted: nobody wrote it.
  const noteLine =
    origin?.note == null ? null : findingText.note(origin.note) === origin.note ? t('answersNote', { note: origin.note }) : t('answersInstruction', { instruction: findingText.note(origin.note) })
  const updatedLine = shown.updated === null ? '' : t('updatedSince', { reason: shown.updated.reason === null ? t('regenerated') : reasonText(shown.updated.reason) })

  return (
    <article ref={article} aria-label={t('segmentOf', { number: segment.order, total })} className="scroll-mt-16 rounded-lg border border-border bg-surface shadow-soft lg:scroll-mt-0">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <h3 className="font-display text-base font-semibold text-foreground">{t('segmentOf', { number: segment.order, total })}</h3>
        <span className="text-xs text-muted">{t('pageKind', { page: segment.page, kind: t(`kind.${segment.kind}`) })}</span>
        {origin !== null && (
          // Where the text comes from: the engine that drafted it, and the last stage that changed it.
          <span className="text-xs text-foreground-secondary">
            {t('originLine', { draft: t(`draftEngine.${origin.draftEngine}`), stage: t(`stage.${origin.stage}`) })}
            {origin.model !== null && ` · ${origin.model}`}
            {origin.effort !== null && ` · ${t('effort', { effort: origin.effort })}`}
          </span>
        )}
        {shownStatus(segment) !== 'proposed' && <span className="rounded-full bg-surface-secondary px-2 py-0.5 text-xs font-semibold text-foreground-secondary">{t(`status.${shownStatus(segment)}`)}</span>}
        <label title={segment.clientVisible ? undefined : t('clientVisibleHint')} className="ml-auto inline-flex min-h-8 cursor-pointer items-center gap-2 text-xs font-semibold text-foreground-secondary">
          <input
            type="checkbox"
            checked={segment.clientVisible}
            disabled={locked}
            onChange={(event) => void actions.setClientVisible(segment, event.target.checked)}
            className="size-4 cursor-pointer accent-primary"
          />
          {t('clientVisible')}
        </label>
      </header>
      {!segment.clientVisible && (
        <p className="flex items-center gap-2 border-b border-border bg-surface-secondary px-4 py-1.5 text-xs text-foreground-secondary">
          <EyeOff aria-hidden="true" className="size-3.5 shrink-0" />
          {t('clientVisibleHint')}
        </p>
      )}

      {lock != null && <LockNotice lock={lock} onRetake={onRetake} />}
      {/* Another translator's segment, or one this screen no longer holds, is read here and changed nowhere (change
          add-parallel-translators): a disabled fieldset turns off every control in it at once. The body is two such
          fieldsets with the flag list between them, outside the lock on purpose (change
          allow-variation-dismissal-on-locked-segments): its only control, «La variación es intencional», decides for the
          whole document and changes no segment. Only document-level actions may live in that list. */}
      <div className="min-w-0 space-y-3 p-4">
        <fieldset disabled={locked} className="min-w-0 space-y-3">
          {/* On a narrow screen each notice takes one line until tapped (change compact-mobile-workspace). */}
          {draftReason !== null && (
            <NoticeChip summary={draftReason} tone="border-warning/40 bg-warning/10 text-warning">
              <p className="text-xs text-warning">{draftReason}</p>
            </NoticeChip>
          )}
          {noteLine !== null && (
            <NoticeChip summary={noteLine} icon={<Info aria-hidden="true" className="size-3.5 shrink-0" />} tone="border-border text-foreground-secondary">
              <p className="text-xs text-foreground-secondary">{noteLine}</p>
            </NoticeChip>
          )}
          {segment.complex !== null && (
            <NoticeChip
              summary={complexLine}
              icon={<Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-accent" />}
              tone="border-accent/40 bg-accent-soft text-foreground"
            >
              <p className="flex items-start gap-2 rounded-md border border-accent/40 bg-accent-soft px-2 py-1 text-xs text-foreground">
                <Sparkles aria-hidden="true" className="mt-px size-3.5 shrink-0 text-accent" />
                <span className="min-w-0 flex-1 wrap-break-word">
                  {complexLine}
                  {shown.proposal !== null && shown.proposal.reinforced !== 'no' && ` · ${t('reinforced')}`}{' '}
                  <button type="button" disabled={busy} onClick={() => void run(() => actions.setComplex(segment, false))} className="cursor-pointer underline underline-offset-2">
                    {t('removeMark')}
                  </button>
                </span>
              </p>
            </NoticeChip>
          )}
          {shown.updated !== null && !seenUpdate && (
            <NoticeChip summary={updatedLine} icon={<Info aria-hidden="true" className="size-3.5 shrink-0 text-info" />} tone="border-info/40 bg-info/10 text-foreground">
              <div className="rounded-md border border-info/40 bg-info/10 p-2 text-sm">
                <p className="font-semibold text-foreground">{updatedLine}</p>
                <button type="button" className="mt-1 cursor-pointer text-xs text-muted underline underline-offset-2" onClick={() => setSeenUpdate(true)}>
                  {t('gotIt')}
                </button>
              </div>
            </NoticeChip>
          )}

          <div className="grid gap-3 lg:grid-cols-2">
            {/* Below lg the proposal comes first: it is what the translator reads and accepts (change compact-mobile-workspace). */}
            <section aria-label={t('source')} className="order-2 lg:order-1">
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('source')}</h4>
              <DecoratedText text={segment.text} decorations={decorations.source} emphasis={segment.spans} className="rounded-md border border-border bg-surface-secondary/50 p-3 text-[15px] leading-7 text-foreground" />
            </section>
            <section aria-label={t('proposal')} className="order-1 lg:order-2">
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                {skeleton ? t('proposal') : settled ? t('inDocument') : dirty ? t('yourEdit') : t('proposal')}
              </h4>
              {skeleton ? (
                // Over a delivered text or an edit too: a line says it is kept, and it returns as it was.
                <>
                  <TextSkeleton sourceLength={segment.text.length} label={segment.stage === null ? t('waitingTurn') : t(`stageRunning.${segment.stage}`)} />
                  {followUp !== null ? (
                    <p className="mt-1 text-xs text-foreground-secondary">{t('followUp.second', { why: followUpWhy })}</p>
                  ) : dirty ? (
                    <p className="mt-1 text-xs text-foreground-secondary">{t('generatingBeside')}</p>
                  ) : (
                    segment.accepted !== null && <p className="mt-1 text-xs text-foreground-secondary">{t('regeneratingDelivered')}</p>
                  )}
                </>
              ) : segment.status === 'failed' && !hasText ? (
                <div role="alert" className="rounded-md border border-error/40 bg-error/10 p-3 text-sm text-foreground">
                  <p className="font-semibold text-error">{t('generationFailed', { reason: failureReason(segment.proposal?.failure?.reason ?? '') })}</p>
                  <button type="button" disabled={busy} onClick={() => void run(() => actions.retry(segment))} className="mt-2 inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm font-semibold">
                    <RefreshCw aria-hidden="true" className="size-4" />
                    {t('retry')}
                  </button>
                </div>
              ) : readOnly ? (
                // Text a tap does not turn into a field, so no keyboard opens; "Editar" in the menu does.
                <DecoratedText
                  text={text}
                  decorations={decorations.proposal}
                  emphasis={spans}
                  className="rounded-md border border-border bg-surface p-3 text-[15px] leading-7 text-foreground"
                  {...(targetLanguage === null ? {} : { lang: targetLanguage })}
                />
              ) : (
                <DecoratedTextarea
                  ref={textarea}
                  value={text}
                  decorations={decorations.proposal}
                  emphasis={spans}
                  onChange={change}
                  label={t('proposalFor', { number: segment.order })}
                  disabled={!canEdit}
                  {...(targetLanguage === null ? {} : { lang: targetLanguage })}
                />
              )}
              {segment.status === 'no-proposal' && segment.proposal?.failure != null && <p className="mt-1 text-xs text-warning">{failureReason(segment.proposal.failure.reason)}.</p>}
              {generating && !skeleton && <p className="mt-1 text-xs text-muted">{t('generatingBeside')}</p>}
              {failedWhy !== null && hasText && (
                <p role="alert" className="mt-1 text-xs text-warning">
                  {t('regenerationFailed', { reason: failureReason(failedWhy) })}
                </p>
              )}
              {canEdit && !readOnly && (
                <EmphasisBar
                  // Nothing is "not rendered" before there is a text to render it in.
                  lost={text.trim() === '' ? 0 : missingEmphasis(segment.text, segment.spans, text, spans)}
                  onStyle={(style) => {
                    const field = textarea.current
                    if (field === null) return
                    const next = applyStyle(text, spans, field.selectionStart, field.selectionEnd, style)
                    if (next === spans) return
                    setSpans(next)
                    setDirty(true)
                  }}
                />
              )}
            </section>
          </div>

          {newerThanDelivered && (
            <div className="rounded-md border border-info/40 bg-info/10 p-3 text-sm">
              <p className="mb-1 font-semibold text-foreground">{t('newerThanDelivered', { reason: segment.proposal?.versionReason == null ? t('regenerated') : reasonText(segment.proposal.versionReason) })}</p>
              <DiffText parts={diffWords(text, proposed)} className="rounded bg-surface p-2" />
              <div className="mt-2 flex flex-wrap gap-2">
                <ToolButton
                  onClick={() => {
                    setText(proposed)
                    setSpans(segment.proposal?.spans ?? [])
                    setBasedOn(version)
                    // An edit of the delivered text from now on: accepting it replaces the paragraph, with its confirmation.
                    setDirty(true)
                  }}
                >
                  {t('useNewer')}
                </ToolButton>
                <ToolButton onClick={() => setKeptDelivered(version)}>{t('keepDelivered')}</ToolButton>
              </div>
            </div>
          )}

          {newer && (
            <div className="rounded-md border border-info/40 bg-info/10 p-3 text-sm">
              <p className="mb-1 font-semibold text-foreground">{t('newerProposal', { reason: segment.proposal?.versionReason == null ? t('regenerated') : reasonText(segment.proposal.versionReason) })}</p>
              <DiffText parts={diffWords(text, proposed)} className="rounded bg-surface p-2" />
              <div className="mt-2 flex flex-wrap gap-2">
                <ToolButton
                  onClick={() => {
                    setText(proposed)
                    setSpans(segment.proposal?.spans ?? [])
                    setBasedOn(version)
                    setDirty(false)
                    void client.discardEdit(documentId, segment.id).catch(() => undefined)
                  }}
                >
                  {t('useNewer')}
                </ToolButton>
                <ToolButton onClick={() => setBasedOn(version)}>{t('keepMine')}</ToolButton>
              </div>
            </div>
          )}

          {shown.suggestion !== null && (
            <div className="rounded-md border border-accent/40 bg-accent-soft p-3 text-sm">
              <p className="font-semibold text-foreground">{t('suggestionFrom', { reason: reasonText(shown.suggestion.reason) })}</p>
              {shown.suggestion.kind === 'substitution' ? (
                <DiffText parts={diffWords(segment.accepted?.text ?? '', shown.suggestion.text)} className="mt-1 rounded bg-surface p-2" />
              ) : (
                <p className="mt-1 text-foreground-secondary">{t('suggestionRegenerate', { instruction: findingText.note(shown.suggestion.text) })}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <ToolButton
                  disabled={busy}
                  onClick={() => (settled && shown.suggestion?.kind === 'substitution' ? setConfirming('suggestion') : void run(() => actions.applySuggestion(segment, false)))}
                >
                  {t('applySuggestion')}
                </ToolButton>
                <ToolButton disabled={busy} onClick={() => void run(() => actions.dismissSuggestion(segment))}>
                  {t('leaveAsIs')}
                </ToolButton>
              </div>
            </div>
          )}
        </fieldset>

        {/* Critical flags sit directly above the accept control: seen before the keystroke. They do not block it. Outside
            the lock: dismissing a repeated sentence's variation works on another translator's segment too. */}
        <FlagList flags={listedFlags} onDismiss={(flag) => void actions.dismissInconsistency(flag.source[0] ?? '')} />

        <fieldset disabled={locked} className="min-w-0 space-y-3 empty:hidden">
          <OpenFindingList
            findings={shown.openFindings ?? []}
            disabled={busy || regenerating}
            disabledReason={followUp !== null ? t('followUp.findingsLater') : null}
            selected={selected}
            onToggle={(findingId) => setSelected((current) => (current.includes(findingId) ? current.filter((id) => id !== findingId) : [...current, findingId]))}
            onUse={(findings) => noteFrom(findings)}
          />

          {judgment !== null && judgment.judgments === null && (
            <p className="text-xs text-foreground-secondary">
              {t('notJudged', { reason: judgment.notJudged ?? '' })}{' '}
              <button type="button" disabled={busy} onClick={() => void run(() => actions.judgeAgain(segment))} className="cursor-pointer underline underline-offset-2">
                {t('judgeAgain')}
              </button>
            </p>
          )}
          {judgment !== null && judgment.judgments !== null && <JudgmentLine judgment={judgment} flags={shown.flags} />}

          {!generating && matches.length > 0 && (
            <section aria-label={t('memoryMatches')}>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('memoryMatches')}</h4>
              <ul className="space-y-1">
                {matches.map(({ sentence, match }, index) => (
                  <li key={`${match.segmentId}-${index}`} className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-border px-2 py-1 text-sm">
                    <span className="text-xs font-semibold text-success">
                      {t(`matchKind.${match.kind}`)} {match.score}%
                    </span>
                    <span className="text-xs text-muted">
                      {t('matchOrigin', { segment: match.segmentId })}
                      {match.reviewed && ` · ${t('matchReviewed')}`}
                    </span>
                    <span className="basis-full text-foreground-secondary" title={sentence}>
                      {withoutEmphasisTags(match.target)}
                    </span>
                    <button type="button" disabled={!canEdit} onClick={() => insertMatch(index)} className="cursor-pointer text-xs text-primary underline underline-offset-2 disabled:opacity-50">
                      {t('insertMatch')} <kbd className="text-muted">Alt+{index + 1}</kbd>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {comments.length > 0 && (
            <section aria-label={t('commentsOnParagraph')}>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('commentsOnParagraph')}</h4>
              <ul className="space-y-1">
                {comments.map((comment) => (
                  <li key={comment.id} className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-border px-2 py-1 text-sm">
                    <span className="text-xs font-semibold text-foreground">{comment.authorAlias}</span>
                    <span className="flex-1 text-foreground-secondary">{comment.text}</span>
                    <button type="button" disabled={busy || regenerating} onClick={() => void run(() => actions.regenerate(segment, { commentId: comment.id }))} className="cursor-pointer text-xs text-primary underline underline-offset-2 disabled:opacity-50">
                      {t('reviseWithComment')}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {note !== null && (
            <form
              className="flex flex-wrap items-end gap-2 rounded-md border border-border p-2"
              onSubmit={(event) => {
                event.preventDefault()
                const value = note.trim()
                // A cleared note drops the findings, and so does each one no longer open on the current version.
                const open = new Set((segment.openFindings ?? []).map((f) => f.findingId))
                const findingIds = value === '' ? [] : noteFindings.filter((id) => open.has(id))
                void run(async () => {
                  await actions.regenerate(segment, value === '' ? {} : findingIds.length === 0 ? { note: value } : { note: value, findingIds })
                  closeNote()
                })
              }}
            >
              <label className="flex-1 text-xs font-semibold text-muted">
                {t('noteLabel')}
                <input
                  autoFocus
                  value={note}
                  maxLength={1000}
                  onChange={(event) => setNote(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') closeNote()
                  }}
                  placeholder={t('notePlaceholder')}
                  className="mt-1 block min-h-10 w-full rounded-md border border-border-strong bg-surface px-2 text-sm font-normal text-foreground"
                />
              </label>
              <button type="submit" disabled={busy} className="min-h-10 cursor-pointer rounded-md bg-primary px-3 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
                {note.trim() === '' ? t('regenerate') : t('regenerateWithNote')}
              </button>
              <button type="button" className="min-h-10 cursor-pointer px-2 text-sm text-muted underline" onClick={closeNote}>
                {t('cancel')}
              </button>
            </form>
          )}

          {pending && (
            <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary-soft/60 px-3 py-2 text-sm text-foreground">
              {segment.status === 'waiting' ? t('waitingFor', { segment: segment.delivery.waitingFor ?? '' }) : secondsLeft > 0 ? t('writingIn', { seconds: secondsLeft }) : t('writingNow')}
              <button type="button" disabled={busy} onClick={() => void run(() => actions.undo(segment))} className="inline-flex cursor-pointer items-center gap-1 font-semibold text-primary underline underline-offset-2">
                <Undo2 aria-hidden="true" className="size-4" />
                {t('undo')} <kbd className="text-xs font-normal text-muted">Alt+Z</kbd>
              </button>
            </p>
          )}
          {settled && (
            <p className="text-xs text-foreground-secondary">
              {segment.link === null ? t('inDocumentUnlinked') : t('inDocumentAt', { paragraph: segment.link.paragraphIndex + 1 })}
              {segment.accepted !== null && ` · ${t('acceptedBy', { alias: segment.accepted.by, time: format.dateTime(new Date(segment.accepted.at), { dateStyle: 'short', timeStyle: 'short' }) })}`}
            </p>
          )}
        </fieldset>
      </div>

      {/* The actions: a bar that stays at the bottom of a narrow screen, in one row there: accepting, regenerating as an
          icon, and a menu with the rest (change compact-mobile-workspace). A wide screen shows every button. */}
      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-b-lg border-t border-border bg-surface/95 px-4 py-3 backdrop-blur">
        {locked ? null : segment.delivery.state === 'skipped' ? (
          <ToolButton disabled={busy} onClick={() => void run(() => actions.unskip(segment))}>
            {t('unskip')}
          </ToolButton>
        ) : (
          <>
            <ToolButton primary disabled={busy || !hasText || generating || (settled && !changedFromAccepted)} onClick={accept} shortcut="Ctrl+Enter">
              <Check aria-hidden="true" className="size-4" />
              {settled ? t('replaceInDocument') : t('acceptNext')}
            </ToolButton>
            <ToolButton disabled={busy || regenerating} onClick={() => (note === null ? setNote('') : closeNote())} shortcut="Alt+R" ariaLabel={regenerateLabel} {...(followUp !== null ? { title: t('followUp.regenerateLater') } : {})}>
              <RefreshCw aria-hidden="true" className="size-4" />
              <span className="hidden lg:inline">{regenerateLabel}</span>
            </ToolButton>
            {canReinforce && (
              <ToolButton className="hidden lg:inline-flex" disabled={busy || regenerating} onClick={reinforce} title={followUp !== null ? t('followUp.regenerateLater') : t('reinforceHint')}>
                <Sparkles aria-hidden="true" className="size-4" />
                {t('reinforce')}
              </ToolButton>
            )}
            {canRefine && (
              <ToolButton className="hidden lg:inline-flex" disabled={busy || regenerating} onClick={refine}>
                {t('refine')}
              </ToolButton>
            )}
            {canSkip && (
              <ToolButton className="hidden lg:inline-flex" disabled={busy} onClick={skip}>
                {t('skip')}
              </ToolButton>
            )}
          </>
        )}
        <span className="flex-1" />
        <ToolButton className="hidden lg:inline-flex" onClick={toggleHistory}>
          <History aria-hidden="true" className="size-4" />
          {t('history')}
          {showHistory ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}
        </ToolButton>
        <ActionMenu className="lg:hidden" label={t('moreActions')} actions={menuActions} />
      </footer>

      {showHistory && (
        <div className="border-t border-border p-4">
          <StepTimeline client={client} documentId={documentId} segmentId={segment.id} version={revision} spendVisible={spendVisible} />
        </div>
      )}

      {confirming === 'replace' && (
        <ConfirmChange
          title={t('confirmReplaceTitle', { paragraph: (segment.link?.paragraphIndex ?? 0) + 1 })}
          before={<DecoratedText className="whitespace-pre-wrap" text={segment.accepted?.text ?? ''} decorations={[]} emphasis={segment.accepted?.spans ?? []} />}
          after={
            text === (segment.accepted?.text ?? '') ? (
              // Only the emphasis changes: the text with its new emphasis.
              <DecoratedText className="whitespace-pre-wrap" text={text} decorations={[]} emphasis={spans} />
            ) : (
              <DiffText parts={diffWords(segment.accepted?.text ?? '', text)} />
            )
          }
          consequences={[
            text === (segment.accepted?.text ?? '') ? t('consequenceEmphasisOnly') : t('consequenceVisible'),
            // A review clears when the paragraph's text changes, not its emphasis.
            ...(paragraphReviewed && text !== (segment.accepted?.text ?? '') ? [t('consequenceReview')] : []),
          ]}
          confirmLabel={t('replaceInDocument')}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() =>
            void run(async () => {
              if (await actions.accept(segment, text, true, spans)) setDirty(false)
              setConfirming(null)
            })
          }
        />
      )}
      {confirming === 'suggestion' && segment.suggestion !== null && (
        <ConfirmChange
          title={t('confirmReplaceTitle', { paragraph: (segment.link?.paragraphIndex ?? 0) + 1 })}
          before={<p className="whitespace-pre-wrap">{segment.accepted?.text ?? ''}</p>}
          after={<DiffText parts={diffWords(segment.accepted?.text ?? '', segment.suggestion.text)} />}
          consequences={[t('consequenceVisible'), ...(paragraphReviewed ? [t('consequenceReview')] : [])]}
          confirmLabel={t('applySuggestion')}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() =>
            void run(async () => {
              await actions.applySuggestion(segment, true)
              setConfirming(null)
            })
          }
        />
      )}
    </article>
  )
})

/** Italics and bold on the selected words, and what the original emphasises that the text no longer does. */
/** The emphasis buttons under an editable text; also the reviewer's correction's (change record-reviewer-lessons). */
export function EmphasisBar({ lost, onStyle }: { lost: number; onStyle: (style: EmphasisStyle | null) => void }) {
  const t = useTranslations('portal.ai')
  const button = 'inline-flex min-h-8 cursor-pointer items-center rounded-md border border-border-strong px-2 text-xs text-foreground-secondary hover:bg-surface-secondary'
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted">{t('emphasisSelection')}</span>
      {/* onMouseDown keeps the selection in the field while the button is pressed. */}
      <button type="button" className={`${button} italic`} onMouseDown={(event) => event.preventDefault()} onClick={() => onStyle('italic')}>
        {t('emphasisItalic')}
      </button>
      <button type="button" className={`${button} font-semibold`} onMouseDown={(event) => event.preventDefault()} onClick={() => onStyle('bold')}>
        {t('emphasisBold')}
      </button>
      <button type="button" className={button} onMouseDown={(event) => event.preventDefault()} onClick={() => onStyle(null)}>
        {t('emphasisNone')}
      </button>
      {lost > 0 && <span className="text-warning">{t('emphasisLost', { count: lost })}</span>}
    </div>
  )
}

/**
 * The judge's scores in one line, which opens to its reason for every
 * criterion (change extend-judge-responsibilities, design D8). A criterion is
 * marked below its threshold when the segment carries its judge flag, so the
 * page needs no thresholds of its own. A judgment made before fidelity and
 * correctness existed shows the four it has.
 */
function JudgmentLine({ judgment, flags }: { judgment: Judgment; flags: Flag[] }) {
  const t = useTranslations('portal.ai')
  const scores = judgment.judgments!
  const present = JUDGE_CRITERIA.filter((criterion) => scores[criterion] !== undefined)
  const low = (criterion: JudgeCriterion) => flags.some((flag) => flag.type === `judge-${criterion}`)
  return (
    <details className="text-xs text-foreground-secondary">
      <summary className="cursor-pointer" title={t('judgeOpenReasons')}>
        {t('judgeLabel', { model: judgment.model })}:{' '}
        {present.map((criterion) => `${t(`criterion.${criterion}`)} ${scores[criterion]!.score}/5`).join(' · ')}
      </summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        {present.map((criterion) => (
          <div key={criterion} className="contents">
            <dt className="font-semibold text-foreground">
              {t(`criterion.${criterion}`)} {scores[criterion]!.score}/5
              {low(criterion) && <span className="ml-1 font-normal text-warning">· {t('belowThreshold')}</span>}
            </dt>
            <dd>{scores[criterion]!.reason === '' ? '—' : scores[criterion]!.reason}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

/** Why the segment opens read-only on this screen, and, once released, the way back to it. */
function LockNotice({ lock, onRetake }: { lock: SegmentLock; onRetake: (() => void) | undefined }) {
  const t = useTranslations('portal.ai.claim')
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface-secondary px-4 py-2 text-sm text-foreground">
      <Lock aria-hidden="true" className="size-4 shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        {lock.kind === 'held' ? t('heldBy', { alias: lock.alias ?? '' }) : lock.kind === 'owned' ? t('sentBy', { alias: lock.alias ?? '' }) : t('released')}
      </span>
      {lock.kind === 'released' && onRetake !== undefined && (
        <button type="button" onClick={onRetake} className="cursor-pointer font-semibold text-primary underline underline-offset-2">
          {t('retake')}
        </button>
      )}
    </p>
  )
}
