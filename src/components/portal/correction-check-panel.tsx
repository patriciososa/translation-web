'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { checkCorrection } from './correction-check'
import type { Slip } from './correction-check'

/**
 * The slips the reviewer's correction introduced, before it is saved (change show-source-beside-and-check-corrections,
 * design D6). Since change save-correction-without-review-step it opens only when there is a slip, and no longer shows
 * her changes: each slip with a fix, marked with spaces and line breaks made visible. A slip never blocks the save.
 */

const BUTTON = 'inline-flex min-h-9 cursor-pointer items-center rounded-md px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50'
const PRIMARY = `${BUTTON} bg-primary font-semibold text-on-primary shadow-soft`
const SECONDARY = `${BUTTON} border border-border-strong bg-surface text-foreground-secondary`

export function CorrectionCheckPanel({
  start,
  text: editorText,
  saving,
  onFix,
  onSave,
  onBack,
}: {
  /** The text her correction started from. */
  start: string
  text: string
  saving: boolean
  onFix: (fixed: string) => void
  onSave: () => void
  onBack: () => void
}) {
  const t = useTranslations('portal.correction.check')
  const check = useMemo(() => checkCorrection(start, editorText), [start, editorText])
  // The slips' positions are in her text as the server stores it.
  const text = check.text
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panel.current?.focus()
  }, [])

  // A space, a non-breaking space, a tab or a line break, shown with a visible sign and named for screen readers.
  const visible = (value: string, key: string): ReactNode[] =>
    value.split(/(\s)/u).map((piece, index) => {
      if (piece === '') return null
      const sign = piece === '\n' ? '↵' : piece === '\t' ? '→' : piece === ' ' ? '⍽' : /\s/u.test(piece) ? '·' : null
      if (sign === null) return <span key={`${key}-${index}`}>{piece}</span>
      const name = piece === '\n' ? t('lineBreak') : t('space')
      return (
        <span key={`${key}-${index}`}>
          <span aria-hidden="true" className="text-muted">
            {sign}
          </span>
          <span className="sr-only">{name}</span>
        </span>
      )
    })

  const where = (slip: Slip): ReactNode => {
    const from = Math.max(0, slip.start - 24)
    const to = Math.min(text.length, slip.end + 24)
    const mark = text.slice(slip.start, slip.end)
    return (
      <span className="text-foreground-secondary">
        {from > 0 && '…'}
        {text.slice(from, slip.start)}
        <mark className="rounded-sm bg-warning/25 text-foreground">{mark === '' ? '‸' : visible(mark, `s${slip.start}`)}</mark>
        {text.slice(slip.end, to)}
        {to < text.length && '…'}
      </span>
    )
  }

  return (
    <div ref={panel} tabIndex={-1} role="region" aria-label={t('title')} className="space-y-3 rounded-md border border-border-strong bg-surface-secondary p-3 outline-none focus-visible:outline-2 focus-visible:outline-primary/40">
      {check.slips.length === 0 && <p className="text-sm text-foreground-secondary">{t('noneLeft')}</p>}
      {check.slips.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-warning">{t('slipsTitle')}</h4>
          <ul className="mt-1 space-y-2">
            {check.slips.map((slip) => (
              <li key={`${slip.kind}-${slip.start}-${slip.end}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium text-foreground">{t(`kind.${slip.kind}`)}</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{where(slip)}</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    onFix(slip.fixed)
                    // The button goes with its slip: the focus stays in the panel.
                    panel.current?.focus()
                  }}
                  className={SECONDARY}
                >
                  {t('fix')}
                  <span className="sr-only">{`: ${t(`kind.${slip.kind}`)}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={saving || text === ''} onClick={onSave} className={PRIMARY}>
          {saving ? t('saving') : check.slips.length > 0 ? t('saveAnyway', { count: check.slips.length }) : t('save')}
        </button>
        <button type="button" disabled={saving} onClick={onBack} className={SECONDARY}>
          {t('back')}
        </button>
      </div>
    </div>
  )
}
