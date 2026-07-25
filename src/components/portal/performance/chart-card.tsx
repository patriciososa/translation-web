'use client'

import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import type { FocusEvent, ReactNode } from 'react'

/**
 * One idea of the performance report: its conclusion as the heading, the chart,
 * and the chart's data in a table that starts closed (design 9).
 */
export function ChartCard({ topic, conclusion, children, columns, rows, note }: {
  /** What the chart is about, above its conclusion. */
  topic: string
  conclusion: string
  children: ReactNode
  columns: string[]
  /** The first cell of each row names it. */
  rows: Array<Array<string>>
  /** Something to know about the data, under its table. */
  note?: string
}) {
  const t = useTranslations('portal.performance')
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border border-border bg-surface p-4 shadow-soft sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wider text-primary">{topic}</p>
      <h2 id={id} className="mb-5 mt-1 text-balance font-display text-lg font-semibold text-foreground sm:text-xl">{conclusion}</h2>
      {children}
      <details className="mt-4 text-sm">
        <summary className="w-fit cursor-pointer py-1 text-muted underline hover:text-foreground">{t('showData')}</summary>
        <table className="mt-2 w-full">
          <caption className="sr-only">{topic}</caption>
          <thead>
            <tr className="text-left text-xs text-muted">
              {columns.map((column, i) => <th key={column} scope="col" className={`pb-1 font-medium ${i > 0 ? 'pl-3 text-right' : ''}`}>{column}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row[0]} className="border-t border-border">
                {row.map((cell, i) => i === 0
                  ? <th key={i} scope="row" className="py-1 text-left font-medium text-foreground">{cell}</th>
                  : <td key={i} className="py-1 pl-3 text-right tabular-nums text-foreground-secondary">{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {note !== undefined && <p className="mt-2 text-xs text-muted">{note}</p>}
      </details>
    </section>
  )
}

/**
 * The exact value of the mark pointed at or focused, in one line under the
 * chart: it covers nothing, and works with a finger as with a mouse.
 */
export function useReadout(): { readout: ReactNode; mark: (text: string) => MarkProps } {
  const t = useTranslations('portal.performance')
  const [text, setText] = useState<string | null>(null)
  return {
    readout: <p aria-hidden="true" className={`mt-3 min-h-10 text-sm ${text === null ? 'text-muted' : 'font-medium text-foreground'}`}>{text ?? t('pointHint')}</p>,
    mark: (value) => ({
      tabIndex: 0, role: 'img', 'aria-label': value,
      onPointerEnter: () => setText(value), onPointerLeave: () => setText(null), onClick: () => setText(value),
      onFocus: () => setText(value), onBlur: () => setText(null),
    }),
  }
}
export interface MarkProps {
  tabIndex: number
  role: 'img'
  'aria-label': string
  onPointerEnter: () => void
  onPointerLeave: () => void
  onClick: () => void
  onFocus: (event: FocusEvent) => void
  onBlur: () => void
}

/** What each colour is, in words; the shapes differ too where two series meet. */
export function Legend({ items }: { items: Array<{ label: string; swatch: string }> }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-foreground-secondary">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={`size-3 shrink-0 ${item.swatch}`} />
          {item.label}
        </li>
      ))}
    </ul>
  )
}
