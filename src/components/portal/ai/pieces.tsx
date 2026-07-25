'use client'

import { ChevronDown, CircleAlert, Ellipsis, Info, TriangleAlert, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Flag, FlagLevel, GlossaryAudit, OpenFinding, SegmentView } from '@/types/portal-ai'
import { FLAG_LEVELS } from '@/types/portal-ai'
import { TaggedText } from './text'

/** Each level has its own colour and its own icon: never colour alone (design D16). */
export const LEVEL_STYLE: Record<FlagLevel, { text: string; soft: string; Icon: typeof Info }> = {
  critical: { text: 'text-error', soft: 'border-error/40 bg-error/10', Icon: CircleAlert },
  warning: { text: 'text-warning', soft: 'border-warning/40 bg-warning/10', Icon: TriangleAlert },
  notice: { text: 'text-info', soft: 'border-info/40 bg-info/10', Icon: Info },
}

export function LevelBadge({ level, count }: { level: FlagLevel; count?: number }) {
  const t = useTranslations('portal.ai')
  const { text, Icon } = LEVEL_STYLE[level]
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${text}`}>
      <Icon aria-hidden="true" className="size-3.5" />
      {count === undefined ? t(`level.${level}`) : t(`levelCount.${level}`, { count })}
    </span>
  )
}

/** The critique's categories as message keys (the API sends them as the prompts name them). */
const FINDING_CATEGORY_KEY: Record<string, string> = {
  accuracy: 'accuracy',
  'untranslated text': 'untranslated',
  'native voice': 'nativeVoice',
  terminology: 'terminology',
  'notes and adaptation': 'notes',
  // Reported by the grammar check, not the critique (change add-grammar-check).
  grammar: 'grammar',
}

/**
 * The issue and fix of a finding the server wrote itself, from the judge's scores, its complexity opinion or
 * the translator's note (api/src/portal/translate/pipeline.ts), in the reader's language. They are in English
 * because the models receive them; a critique's or a grammar check's own text is shown as it came.
 */
export function useFindingText(): { issue: (text: string) => string; fix: (text: string) => string; note: (text: string) => string } {
  const t = useTranslations('portal.ai.findingText')
  const criterion = useTranslations('portal.ai.criterion')
  return useMemo(() => {
    // The instruction a glossary change gives a segment's revision (api: review-service.ts glossaryNote): not the translator's.
    const glossaryInstruction = (text: string): string | null => {
      const m = /^The glossary now renders (.+?) as "([^"]+)"(?: \([\s\S]*\))?\. Use it wherever the source has the term, and change nothing else\.$/.exec(text)
      return m === null ? null : t('glossaryInstruction', { forms: m[1]!.replace(/"([^"]+)"/g, '«$1»'), target: m[2]! })
    }
    // The instruction of a suggestion that needs a revision (api: review-service.ts glossaryChanged), also its note once applied.
    const suggestionInstruction = (text: string): string | null => {
      const m = /^Use "([\s\S]+)" for "([\s\S]+)"\.$/.exec(text)
      return m === null ? null : t('suggestionInstruction', { target: m[1]!, term: m[2]! })
    }
    const instruction = (text: string): string | null => glossaryInstruction(text) ?? suggestionInstruction(text)
    return {
      issue: (text: string) => {
        let m: RegExpExecArray | null
        if ((m = /^The judge scored (\w+) (\d) of 5: ([\s\S]*)$/.exec(text))) {
          const name = (JUDGE_CRITERIA as readonly string[]).includes(m[1]!) ? criterion(m[1]! as never) : m[1]!
          return t('judgeScored', { criterion: name, score: m[2]!, reason: m[3]! })
        }
        if ((m = /^The independent judge found this segment beyond a reliable machine draft: ([\s\S]*)$/.exec(text))) {
          return t('judgeComplex', { reason: m[1] === 'no reason given' ? t('noReason') : m[1]! })
        }
        if ((m = /^The translator's instruction: ([\s\S]*)$/.exec(text))) {
          return instruction(m[1]!) ?? t('translatorInstruction', { note: m[1]! })
        }
        return instruction(text) ?? text
      },
      note: (text: string) => instruction(text) ?? text,
      fix: (text: string) => {
        const fixed: Record<string, string> = {
          'Resolve what the judge names, if the source and the rules agree.': 'fixJudge',
          'Change only what this reason names, within the fidelity rules; leave every other sentence as it is.': 'fixComplex',
          'Revise the translation so that it handles what makes the segment complex, within the fidelity rules.': 'fixComplexBefore',
          'Follow the instruction.': 'fixInstruction',
        }
        return fixed[text] === undefined ? text : t(fixed[text]!)
      },
    }
  }, [t, criterion])
}

/** A finding's category in the reader's language; one the web does not know is shown as it is. */
export function useFindingCategory(): (category: string) => string {
  const t = useTranslations('portal.ai.openFindings.category')
  return useCallback((category: string) => {
    const key = FINDING_CATEGORY_KEY[category]
    return key === undefined ? category : t(key)
  }, [t])
}

/**
 * The critique findings the proposal's text does not answer (OpenSpec change
 * show-unapplied-critique-findings), collapsed behind their count. Not flags:
 * they have no level and block nothing. Each can be used as a note, and several
 * ticked ones together as one note (change route-findings-to-revision).
 */
export function OpenFindingList({
  findings,
  disabled,
  selected,
  onToggle,
  onUse,
  disabledReason = null,
}: {
  findings: OpenFinding[]
  disabled: boolean
  /** Why the findings cannot be used now (the judge's follow-up is pending): shown in the list and on its buttons. */
  disabledReason?: string | null
  selected: string[]
  onToggle: (findingId: string) => void
  onUse: (findings: OpenFinding[]) => void
}) {
  const t = useTranslations('portal.ai.openFindings')
  const severity = useTranslations('portal.ai.severity')
  const categoryName = useFindingCategory()
  const findingText = useFindingText()
  if (findings.length === 0) return null
  // In the list's order (most severe first), whatever order they were ticked in.
  const ticked = findings.filter((finding) => selected.includes(finding.findingId))
  return (
    <details className="rounded-md border border-border px-2 py-1 text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-foreground-secondary">{t('summary', { count: findings.length })}</summary>
      <p className="mt-1 text-xs text-muted">{t('predate')}</p>
      {disabled && disabledReason !== null && <p className="mt-1 text-xs text-warning">{disabledReason}</p>}
      <ul className="mt-1 space-y-1">
        {findings.map((finding) => (
          <li key={finding.findingId} className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <label className="flex cursor-pointer items-baseline gap-2 text-xs font-semibold text-foreground">
              <input type="checkbox" checked={selected.includes(finding.findingId)} disabled={disabled} onChange={() => onToggle(finding.findingId)} aria-label={t('select')} />
              {severity(finding.severity)} · {categoryName(finding.category)}
            </label>
            <span className="basis-full text-foreground-secondary">
              {findingText.issue(finding.issue)} — {findingText.fix(finding.fix)}
            </span>
            {finding.state === 'declined' && <span className="basis-full text-xs text-warning">{t('declined', { reason: finding.declinedReason ?? '' })}</span>}
            {finding.state === 'judge' && <span className="basis-full text-xs text-foreground-secondary">{t('fromJudge')}</span>}
            <button type="button" disabled={disabled} {...(disabled && disabledReason !== null ? { title: disabledReason } : {})} onClick={() => onUse([finding])} className="cursor-pointer text-xs text-primary underline underline-offset-2 disabled:opacity-50">
              {t('useAsNote')}
            </button>
          </li>
        ))}
      </ul>
      {findings.length > 1 && (
        <div className="mt-2">
          <ToolButton disabled={disabled || ticked.length === 0} {...(disabled && disabledReason !== null ? { title: disabledReason } : {})} onClick={() => onUse(ticked)}>
            {t('useSelected', { count: ticked.length })}
          </ToolButton>
        </div>
      )}
    </details>
  )
}

const TYPO_KINDS: Record<string, string> = {
  'question or exclamation without its opening mark': 'openingMark',
  'weekday or month capitalised inside a sentence': 'capitalisedName',
  'no space before ; : ? or !': 'spaceBeforeMark',
  'no space inside « »': 'guillemetSpace',
  'space before a comma or full stop': 'spaceBeforeComma',
  'doubled space': 'doubleSpace',
}

/**
 * A flag's detail in the portal's language. The backend writes it in English
 * (the pipeline and the operator read it too); the known shapes are put in the
 * reader's language here, and anything else is shown as it came.
 */
export function useFlagDetail(): (flag: Flag) => string {
  const t = useTranslations('portal.ai.flagDetail')
  return useCallback(({ type, detail }: Flag): string => {
    let m: RegExpExecArray | null
    switch (type) {
      case 'untranslated':
        if ((m = /^left as in the source: "([\s\S]*)"$/.exec(detail))) return t('untranslated', { text: m[1]! })
        break
      case 'number':
        if ((m = /^([\s\S]+) is not in the translation$/.exec(detail))) return t('numberMissing', { numbers: m[1]! })
        break
      case 'required-term':
        if ((m = /^"([\s\S]+)" must be translated as "([\s\S]*)"$/.exec(detail))) return t('requiredTerm', { term: m[1]!, target: m[2]! })
        break
      case 'typography':
        if ((m = /^([^:]+(?:: \? or !)?): ([\s\S]+)$/.exec(detail)) && TYPO_KINDS[m[1]!] !== undefined) {
          return `${t(`typography.${TYPO_KINDS[m[1]!]}`)}: ${m[2]!}`
        }
        break
      case 'length-omission':
      case 'length-addition':
        if ((m = /^possible (?:omission|addition): (\d+) words in the source, (\d+) in the translation$/.exec(detail))) {
          return t('length', { source: m[1]!, target: m[2]! })
        }
        break
      case 'memory-unused':
        if ((m = /^"([\s\S]+)" was translated before as "([\s\S]*)" \(segment ([^)]+)\)$/.exec(detail))) {
          return t('memoryUnused', { sentence: m[1]!, target: m[2]!, segment: m[3]! })
        }
        break
      case 'consistency':
        if ((m = /^"([\s\S]+)" is also translated as "([\s\S]*)" in ([\s\S]+)$/.exec(detail))) {
          return t('consistency', { sentence: m[1]!, target: m[2]!, segments: m[3]! })
        }
        break
      case 'term-drift':
        if ((m = /^"([^"]+)" is rendered ([\s\S]+)$/.exec(detail))) {
          const renderings = m[2]!.split('; ').map((part) => part.replace(/^("[\s\S]*") in /, (_, target: string) => `${target} ${t('in')} `))
          return t('termDrift', { term: m[1]!, renderings: renderings.join('; ') })
        }
        break
      case 'emphasis-lost':
        if ((m = /^emphasis of the source not rendered: ([\s\S]+)$/.exec(detail))) return t('emphasisLost', { words: m[1]! })
        break
      case 'complex-not-reinforced':
        if ((m = /^complex, not reinforced: ([\s\S]+)$/.exec(detail))) {
          return m[1] === 'according to the judge' ? t('complexByJudge') : t('complexNotReinforced', { reason: m[1]! })
        }
        break
      case 'judge-complex':
        if ((m = /^complex according to the judge: ([\s\S]+)$/.exec(detail))) {
          return m[1] === 'beyond a reliable machine draft' ? t('beyondMachine') : m[1]!
        }
        break
      case 'memory-exact':
        if (detail === 'made entirely of exact translation memory matches') return t('memoryExact')
        break
      case 'not-judged':
        if ((m = /^not judged: ([\s\S]+)$/.exec(detail))) return m[1]!
        break
      default:
        // "accuracy 2/5: reason": the label already names the criterion, so only the score and the reason remain.
        if (type.startsWith('judge-') && (m = /^\w+ (\d)\/5(?::\s*([\s\S]*))?$/.exec(detail))) {
          return m[2] === undefined || m[2].trim() === '' ? `${m[1]}/5` : `${m[1]}/5: ${m[2]}`
        }
    }
    return detail
  }, [t])
}

/** A segment's flags, grouped by level, most critical first. */
export function FlagList({ flags, onDismiss }: { flags: Flag[]; onDismiss?: (flag: Flag) => void }) {
  const t = useTranslations('portal.ai')
  const detail = useFlagDetail()
  if (flags.length === 0) return null
  return (
    <div className="space-y-2">
      {FLAG_LEVELS.filter((level) => flags.some((flag) => flag.level === level)).map((level) => (
        <section key={level} className={`rounded-md border p-2 ${LEVEL_STYLE[level].soft}`} aria-label={t(`level.${level}`)}>
          <LevelBadge level={level} />
          <ul className="mt-1 space-y-1">
            {flags
              .filter((flag) => flag.level === level)
              .map((flag, index) => (
                <li key={`${flag.type}-${index}`} className="flex items-start gap-2 text-sm text-foreground">
                  <span className="flex-1">
                    <span className="font-semibold">{t(`flag.${flag.type}`)}</span>
                    <span className="text-foreground-secondary">
                      {' — '}
                      <TaggedText text={detail(flag)} />
                    </span>
                  </span>
                  {onDismiss !== undefined && flag.type === 'consistency' && (
                    <button type="button" onClick={() => onDismiss(flag)} className="cursor-pointer text-xs text-muted underline underline-offset-2 hover:text-foreground">
                      {t('dismissFlag')}
                    </button>
                  )}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/**
 * A placeholder in the shape of the text that will take its place (design
 * D16): as many lines as the source suggests, so the text lands without the
 * layout shifting, and the stage in progress named. No animation for anyone
 * who asked for less motion.
 */
export function TextSkeleton({ sourceLength, label }: { sourceLength: number; label: string }) {
  const lines = Math.max(1, Math.min(12, Math.ceil(sourceLength / 72)))
  return (
    <div role="status" aria-live="polite" className="rounded-md border border-border-strong bg-surface p-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div aria-hidden="true" className="space-y-[0.6rem] py-1">
        {Array.from({ length: lines }, (_, index) => (
          <div
            key={index}
            style={{ width: index === lines - 1 ? `${Math.max(25, ((sourceLength % 72) / 72) * 100)}%` : '100%' }}
            className="h-[1.15rem] rounded bg-surface-secondary motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  )
}

/**
 * A segment's status as the translator sees it: the judge's follow-up of a proposed (or rejected) segment shows as a
 * generation, with its skeleton, its stage and a pulsing dot, while the stored status stays `proposed` (change
 * show-follow-up-as-generation).
 */
export function shownStatus(segment: SegmentView): SegmentView['status'] {
  return segment.followUp != null && (segment.status === 'proposed' || segment.status === 'rejected') ? 'generating' : segment.status
}

/** Skeleton rows for a list that is loading. */
export function RowSkeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2 p-1">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} aria-hidden="true" className="h-9 rounded bg-surface-secondary motion-safe:animate-pulse" />
      ))}
    </div>
  )
}

/**
 * The one confirmation shown before anything changes text the translator
 * accepted or a paragraph in the Google Doc: the text before and after, and
 * what follows from the change. Nothing happens until it is confirmed.
 */
export function ConfirmChange({
  title,
  before,
  after,
  consequences,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string
  before: ReactNode
  after: ReactNode
  consequences: string[]
  confirmLabel: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useTranslations('portal.ai')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element !== null && !element.open) element.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      className="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-0 text-foreground shadow-lifted backdrop:bg-navy-ink/60"
    >
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        <button type="button" onClick={onCancel} aria-label={t('cancel')} className="cursor-pointer rounded p-1 text-muted hover:text-foreground">
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('before')}</h3>
          <div className="rounded-md border border-border bg-surface-secondary/60 p-3 text-sm">{before}</div>
        </section>
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('after')}</h3>
          <div className="rounded-md border border-primary/40 bg-primary-soft/50 p-3 text-sm">{after}</div>
        </section>
      </div>
      {consequences.length > 0 && (
        <ul className="mx-5 mb-4 space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
          {consequences.map((line) => (
            <li key={line} className="flex gap-2">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              {line}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
        <button type="button" onClick={onCancel} className="min-h-10 cursor-pointer rounded-md border border-border-strong px-4 text-sm font-semibold text-foreground-secondary hover:bg-surface-secondary">
          {t('cancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="min-h-10 cursor-pointer rounded-md bg-primary px-4 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  )
}

/** A small button of the workspace's toolbars. */
export function ToolButton({
  children,
  onClick,
  disabled = false,
  primary = false,
  title,
  shortcut,
  ariaLabel,
  className = 'inline-flex',
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  primary?: boolean
  title?: string
  /** The keys that do the same, shown beside the label. */
  shortcut?: string
  /** The button's name when its label is not shown, as on a narrow screen. */
  ariaLabel?: string
  /** Its display, e.g. `hidden lg:inline-flex` for a button a narrow screen keeps in a menu. */
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`${className} min-h-10 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 ${
        primary ? 'bg-primary text-on-primary hover:bg-primary-hover' : 'border border-border-strong bg-surface text-foreground-secondary hover:bg-surface-secondary'
      }`}
    >
      {children}
      {shortcut !== undefined && <kbd className={`hidden rounded px-1 text-[11px] font-normal sm:inline ${primary ? 'bg-on-primary/20' : 'bg-surface-secondary text-muted'}`}>{shortcut}</kbd>}
    </button>
  )
}

/**
 * A notice above the segment's texts. Below `lg` it takes one line, its
 * summary, until tapped; then, and on a wide screen always, it shows its full
 * content, actions included (change compact-mobile-workspace).
 */
export function NoticeChip({ summary, icon, tone, children }: { summary: string; icon?: ReactNode; tone: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    // One box, so the spacing between the notices is what it was before they became chips.
    <div>
      {!open && (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setOpen(true)}
          className={`flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-left text-xs lg:hidden ${tone}`}
        >
          {icon}
          <span className="min-w-0 flex-1 truncate">{summary}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
        </button>
      )}
      <div className={open ? undefined : 'hidden lg:block'}>{children}</div>
    </div>
  )
}

export interface MenuAction {
  label: string
  onSelect: () => void
  icon?: ReactNode
  disabled?: boolean
  title?: string
}

/**
 * The "⋯" menu of the segment's action bar on a narrow screen: the actions
 * that do not fit in its one row. It opens upward, over the segment, and
 * closes on a choice, Escape or a tap elsewhere.
 */
/** Space kept between the action menu and the viewport's edges, in CSS pixels. */
export const MENU_MARGIN = 8

/** The gap between the action menu and its button (`mb-2`/`mt-2`), in CSS pixels. */
const MENU_GAP = 8

export interface MenuPlacement {
  /** How far to move the menu right (positive) or left (negative) from its alignment to the button's right edge. */
  offset: number
  /** Open below the button instead of above it. */
  below: boolean
}

/**
 * Where the action menu goes so that it is entirely on screen (design D1 of
 * fix-action-menu-overflow). It starts aligned to the button's right edge,
 * above it, and moves only as far as it must: a menu that fits does not move.
 */
export function placeMenu(input: {
  button: { left: number; right: number; top: number; bottom: number }
  menu: { width: number; height: number }
  viewport: { width: number; height: number }
  margin?: number
}): MenuPlacement {
  const { button, menu, viewport, margin = MENU_MARGIN } = input
  const aligned = button.right - menu.width
  // Wider than the room between the margins (the cap normally prevents it): keep its left edge at the margin.
  const highest = Math.max(margin, viewport.width - margin - menu.width)
  const left = Math.min(Math.max(aligned, margin), highest)
  const roomAbove = button.top - MENU_GAP - margin
  const roomBelow = viewport.height - button.bottom - MENU_GAP - margin
  return { offset: left - aligned, below: roomAbove < menu.height && roomBelow > roomAbove }
}

export function ActionMenu({ label, actions, className = '' }: { label: string; actions: MenuAction[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // Placed before the browser paints, by writing to the menu's style: no state, and no frame at the old position.
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const button = root.current
      const element = menu.current
      if (button === null || element === null) return
      // Back to the plain position (right-aligned, above) before measuring it again.
      Object.assign(element.style, { right: '', top: '', bottom: '', marginTop: '', marginBottom: '' })
      const box = element.getBoundingClientRect()
      const { offset, below } = placeMenu({
        button: button.getBoundingClientRect(),
        menu: { width: box.width, height: box.height },
        viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      })
      if (offset !== 0) element.style.right = `${-offset}px`
      if (below) Object.assign(element.style, { top: '100%', bottom: 'auto', marginTop: '0.5rem', marginBottom: '0' })
    }
    place()
    // Placed again rather than closed (design D3): hiding the soft keyboard resizes the window right after the menu opens.
    window.addEventListener('resize', place)
    window.addEventListener('orientationchange', place)
    window.addEventListener('scroll', place, { passive: true })
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('orientationchange', place)
      window.removeEventListener('scroll', place)
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  if (actions.length === 0) return null
  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-surface text-foreground-secondary hover:bg-surface-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Ellipsis aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          className="absolute right-0 bottom-full z-20 mb-2 max-w-[calc(100vw-1rem)] min-w-52 rounded-md border border-border bg-surface py-1 shadow-soft"
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              title={action.title}
              onClick={() => {
                setOpen(false)
                action.onSelect()
              }}
              className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-3 text-left text-sm font-semibold text-foreground-secondary hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The judge's criteria, as the server names them in a repair's reason. */
const JUDGE_CRITERIA = ['accuracy', 'fidelity', 'terminology', 'register', 'fluency', 'correctness'] as const

/**
 * Why a proposal has a new version, in the portal's words. The server records
 * the reason in English (`reason` of a job unit, `stale.reason`, a suggestion's
 * reason: api/src/portal/translate/review-service.ts); the known ones are
 * worded here, anything else is shown as it came.
 */
export function useReasonText(): (reason: string) => string {
  const t = useTranslations('portal.ai')
  return (reason) => {
    const fixed: Record<string, string> = {
      'asked by the translator': 'askedByTranslator',
      'work session': 'workSession',
      'regenerated with reinforced treatment': 'regeneratedReinforced',
      'regenerated by the translator': 'regeneratedByTranslator',
      'revised with a comment': 'revisedWithComment',
      "refined at the translator's request": 'refinedOnRequest',
      'judged again': 'judgedAgain',
      'whole-document run': 'wholeDocumentRun',
    }
    const key = fixed[reason]
    if (key !== undefined) return t(`versionReason.${key}`)
    const note = /^regenerated with the note "([\s\S]*)"$/.exec(reason)
    if (note !== null) return t('versionReason.regeneratedWithNote', { note: note[1]! })
    const glossary = /^glossary change ([\s\S]+)$/.exec(reason)
    if (glossary !== null) return t('versionReason.glossaryChange', { term: glossary[1]! })
    const judge = /^complex according to the judge: ([\s\S]+)$/.exec(reason)
    if (judge !== null) return t('versionReason.judgeFollowUp', { reason: judge[1]! })
    // "below 5 according to the judge: accuracy 4, fluency 4" (change repair-judged-weaknesses).
    const repair = /^below 5 according to the judge: ([\s\S]+)$/.exec(reason)
    if (repair !== null) {
      const scores = repair[1]!
        .split(', ')
        .map((part) => {
          const [criterion, score] = part.split(' ')
          return criterion !== undefined && (JUDGE_CRITERIA as readonly string[]).includes(criterion) ? `${t(`criterion.${criterion}`)} ${score ?? ''}`.trim() : part
        })
        .join(', ')
      return t('versionReason.judgeRepair', { scores })
    }
    return reason
  }
}

type Translate = ReturnType<typeof useTranslations>

/** A reason of the system's own steps in the portal's words (`t` is `portal.ai.stepReason`); null when it is not one of the known ones. */
function wordStepReason(t: Translate, raw: string): string | null {
  const reason = raw.trim().replace(/\.$/, '')
  const fixed: Record<string, string> = {
    'The judge is unavailable': 'judgeUnavailable',
    "The judge's quota is exceeded": 'judgeQuota',
    'The judge is not configured': 'judgeNotConfigured',
    'The judge returned invalid output': 'judgeInvalid',
    'budget exhausted': 'budgetExhausted',
    'DeepL quota exceeded': 'deeplQuota',
    'declined by the model': 'declinedByModel',
    'the answer does not hold exactly the segments sent': 'segmentsMismatch',
    'no text was produced': 'noText',
    'the model is unavailable': 'modelUnavailable',
    'the model request was rejected': 'modelRejected',
    'DeepL unavailable': 'deeplUnavailable',
    'DeepL returned invalid output': 'deeplInvalid',
    'DeepL not configured': 'deeplNotConfigured',
    'DeepL glossary limit reached': 'deeplGlossaryLimit',
    'the critique has no findings': 'noFindings',
    'no finding severe enough to revise': 'nothingSevere',
    'the correction failed': 'correctionFailed',
    'rate limited': 'rateLimited',
    'connection failed': 'connectionFailed',
    'The answer was cut off at the output limit': 'cutOff',
    'The answer is not valid JSON': 'notJson',
    'The answer does not have the expected structure': 'badStructure',
    'every sentence has an exact match: assembled from the translation memory': 'fromMemory',
    'the follow-up returned the text of the version it revised: no new version': 'followUpUnchanged',
  }
  const key = fixed[reason]
  if (key !== undefined) return t(key)
  let m: RegExpExecArray | null
  if ((m = /^DeepL rejected the request \((\d+)\)$/.exec(reason))) return t('deeplRejected', { status: m[1]! })
  if ((m = /^The judge rejected the request \((\d+)\)$/.exec(reason))) return t('judgeRejected', { status: m[1]! })
  if ((m = /^the API answered (\d+)$/.exec(reason))) return t('apiAnswered', { status: m[1]! })
  if ((m = /^the API rejected the request \((\d+)\)$/.exec(reason))) return t('apiRejected', { status: m[1]! })
  if ((m = /^(\d+) reported errors? (?:was|were) left out/.exec(reason))) return t('errorsLeftOut', { count: Number(m[1]) })
  // A follow-up version dropped because the translator decided meanwhile (change speed-up-grammar-and-follow-ups).
  if ((m = /^(.+) while its follow-up ran: the follow-up version is discarded$/.exec(reason))) {
    const why: Record<string, string> = {
      'the translator accepted the segment': 'discardAccepted',
      'the translator rejected the segment': 'discardRejected',
      'the translator is editing the segment': 'discardEditing',
      'a newer follow-up replaced it': 'discardReplaced',
      'the segment is gone': 'discardGone',
    }
    if (why[m[1]!] !== undefined) return t(why[m[1]!]!)
  }
  if ((m = /^the follow-up version scored (\d+) of 30, below the (\d+) of the version it revised/.exec(reason))) return t('followUpDiscarded', { score: m[1]!, previous: m[2]! })
  if ((m = /^the follow-up version scored accuracy (\d+), below the (\d+) of the version it revised/.exec(reason))) return t('followUpDiscardedAccuracy', { score: m[1]!, previous: m[2]! })
  return null
}

/**
 * Why a step of the history ended as it did, in the portal's words. The server records the
 * reasons of its own steps in English (api/src/portal/translate/pipeline.ts, judge-client.ts,
 * model-client.ts); the known ones are worded here, with a trailing period or not, then the
 * reasons of a version (useReasonText); anything else, such as a model's own explanation,
 * is shown as it came.
 */
export function useStepReason(): (reason: string) => string {
  const t = useTranslations('portal.ai.stepReason')
  const versionReason = useReasonText()
  return useCallback(
    (raw: string) => {
      return wordStepReason(t, raw) ?? versionReason(raw)
    },
    [t, versionReason],
  )
}

/**
 * Why a generation or the glossary audit failed or stopped, in the portal's words, without a final
 * period. Every such reason is the system's own (api/src/portal/translate: pipeline.ts, jobs.ts,
 * setup-service.ts, glossary-audit.ts), so one that is not known is worded as a generic sentence,
 * never shown as it came (change word-glossary-suggestions-in-spanish).
 */
export function useFailureReason(): (reason: string) => string {
  const t = useTranslations('portal.ai')
  const step = useTranslations('portal.ai.stepReason')
  return useCallback(
    (raw: string) => {
      const reason = raw.trim().replace(/\.$/, '')
      const fixed: Record<string, string> = {
        'invalid output': 'invalidOutput',
        'no proposal to work on': 'noProposal',
        cancelled: 'cancelled',
        'The job stopped unexpectedly': 'stoppedUnexpectedly',
        'The source of this document was replaced': 'sourceReplaced',
        'The link that started this session was revoked or expired': 'linkRevoked',
        'link revoked': 'linkRevoked',
        'The analysis did not finish': 'analysisUnfinished',
        'AI translation is not configured': 'notConfigured',
        'Set the source and target languages first': 'languagesMissing',
        'turned off': 'auditOff',
        'the glossary is empty': 'glossaryEmpty',
        'no source text to read': 'noSourceText',
      }
      const key = fixed[reason]
      if (key !== undefined) return t(`failureReason.${key}`)
      // The same reasons as a step's, under the job's status or the audit's and the analysis's own spelling.
      const alias: Record<string, string> = {
        'deepl quota exceeded': 'DeepL quota exceeded',
        'deepl glossary limit reached': 'DeepL glossary limit reached',
        'deepl not configured': 'DeepL not configured',
        'the judge is not configured': 'The judge is not configured',
        'Declined by the model': 'declined by the model',
      }
      const known = wordStepReason(step, alias[reason] ?? reason)
      if (known !== null) return known
      let m: RegExpExecArray | null
      if ((m = /^The next (\S+) request is estimated at USD ([\d.]+), more than what remains of the budget$/.exec(reason))) {
        const stage = m[1] === 'DeepL' ? 'DeepL' : t.has(`stage.${m[1]!}`) ? t(`stage.${m[1]!}`) : null
        return stage === null ? t('failureReason.budgetNext', { amount: m[2]! }) : t('failureReason.budgetNextStage', { stage, amount: m[2]! })
      }
      if ((m = /^The analysis is estimated at USD ([\d.]+), more than what remains of the budget$/.exec(reason))) return t('failureReason.budgetAnalysis', { amount: m[1]! })
      if ((m = /^The model is unavailable: ([\s\S]+)$/.exec(reason))) return wordStepReason(step, m[1]!) ?? step('modelUnavailable')
      return t('failureReason.unknown')
    },
    [t, step],
  )
}

/** What the judge's audit of the glossary says as a whole: running, failed, skipped, or how many doubts it has. */
export function AuditLine({ audit }: { audit: GlossaryAudit | null }) {
  const t = useTranslations('portal.ai.glossaryAudit')
  const failureReason = useFailureReason()
  const text =
    audit === null ? t('none')
    : audit.status === 'running' ? t('running')
    : audit.status === 'failed' ? t('failed', { reason: failureReason(audit.reason ?? '') })
    : audit.status === 'skipped' ? t('skipped', { reason: failureReason(audit.reason ?? '') })
    : audit.doubts.length === 0 ? t('clean')
    : t('doubts', { count: audit.doubts.length })
  return <p className={`text-xs ${audit?.status === 'done' && audit.doubts.length > 0 ? 'text-warning' : 'text-muted'}`}>{text}</p>
}

/** The judge's doubt about one entry, under it: its concern, and the rendering it would use. Changes nothing by itself. */
export function DoubtLine({ doubt }: { doubt: { concern: string; alternative: string } | null }) {
  const t = useTranslations('portal.ai.glossaryAudit')
  if (doubt === null) return null
  return (
    <span className="basis-full text-xs text-warning">
      {t('doubt', { concern: doubt.concern })}
      {doubt.alternative !== '' && <> {t('alternative', { alternative: doubt.alternative })}</>}
    </span>
  )
}
