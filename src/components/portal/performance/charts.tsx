'use client'

import { useFormatter, useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { CHANGE_KINDS, ERROR_KINDS } from '@/types/portal-performance'
import type { ChangeKind, PerformanceFigures, PerformanceReport } from '@/types/portal-performance'
import { ChartCard, Legend, useReadout } from './chart-card'
import { axis, changedMarks, length, share, shownLabels } from './chart-geometry'

/** The message key of each kind: a key cannot hold the space of `native voice`. */
export const KIND_KEY = { meaning: 'meaning', grammar: 'grammar', terminology: 'terminology', 'native voice': 'naturalness', preference: 'preference' } as const satisfies Record<ChangeKind, string>

const FOCUS = 'rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface'

function usePercent() {
  const format = useFormatter()
  return (value: number, digits = 1) => format.number(value, { style: 'percent', maximumFractionDigits: digits })
}

/** The plot of a column chart: the axis with its lines, the columns, and the labels under them. */
function Columns({ ticks, top, tick, reference, labels, children }: { ticks: number[]; top: number; tick: (value: number) => string; reference?: number; labels: ReactNode[]; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div aria-hidden="true" className="relative h-48 w-9 text-right text-xs tabular-nums text-muted">
        {ticks.map((value) => <span key={value} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(value / top) * 100}%` }}>{tick(value)}</span>)}
      </div>
      <div className="relative h-48">
        {ticks.map((value) => <div key={value} aria-hidden="true" className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(value / top) * 100}%` }} />)}
        <div className="absolute inset-0 flex items-end gap-[2px] sm:gap-1.5">{children}</div>
        {reference !== undefined && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-foreground-secondary" style={{ bottom: `${(reference / top) * 100}%` }} />
        )}
      </div>
      <span />
      <div aria-hidden="true" className="mt-2 flex gap-[2px] text-center text-xs text-muted sm:gap-1.5">
        {labels.map((label, i) => <span key={i} className="flex min-w-0 flex-1 justify-center"><span className="whitespace-nowrap">{label}</span></span>)}
      </div>
    </div>
  )
}

/** De cada 100 palabras: a hundred marks, the changed ones in another colour and shape. */
export function KeptChart({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const format = useFormatter()
  const { changedWords, words } = report.figures.kept
  const changed = changedMarks(changedWords, words)
  return (
    <ChartCard
      topic={t('kept.topic')}
      conclusion={report.written.conclusions.kept}
      columns={[t('data.what'), t('data.words')]}
      rows={[[t('kept.yourWords'), format.number(words)], [t('kept.changedWords'), format.number(changedWords)]]}
      note={t('kept.note')}
    >
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:justify-center sm:gap-10">
        <div role="img" aria-label={t('kept.alt', { kept: 100 - changed, changed })} className="grid w-full max-w-56 grid-cols-10 gap-1.5">
          {Array.from({ length: 100 }, (_, i) => <span key={i} className={`aspect-square ${i < 100 - changed ? 'rounded-[3px] bg-chart-1' : 'rounded-full border-[3px] border-chart-2'}`} />)}
        </div>
        <div>
          <p className="font-display text-5xl font-semibold text-foreground">{100 - changed}</p>
          <p className="mb-4 max-w-56 text-foreground-secondary">{t('kept.figure')}</p>
          <Legend items={[{ label: t('kept.legendKept'), swatch: 'rounded-[3px] bg-chart-1' }, { label: t('kept.legendChanged'), swatch: 'rounded-full border-[3px] border-chart-2' }]} />
        </div>
      </div>
    </ChartCard>
  )
}

/** A lo largo del libro: the changed share per stretch, against the whole's. */
export function AlongChart({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const percent = usePercent()
  const { readout, mark } = useReadout()
  const { along, kept } = report.figures
  const shares = along.map((stretch) => share(stretch.changedWords, stretch.words))
  const { top, ticks } = axis(Math.max(...shares))
  const shown = shownLabels(along.length, 6)
  return (
    <ChartCard
      topic={t('along.topic')}
      conclusion={report.written.conclusions.along}
      columns={[t('data.paragraphs'), t('data.changed')]}
      rows={along.map((stretch, i) => [`${stretch.from}–${stretch.to}`, percent(shares[i]!)])}
    >
      <p className="text-sm text-foreground-secondary">{t('along.how')}</p>
      {/* Named here and not on the line: there it would cover the last columns. */}
      <p className="mb-4 mt-1 flex items-center gap-2 text-sm text-foreground-secondary">
        <span aria-hidden="true" className="w-6 border-t-2 border-dashed border-foreground-secondary" />
        {t('along.average')}
      </p>
      <Columns ticks={ticks} top={top} tick={(value) => percent(value, 0)} reference={share(kept.changedWords, kept.words)} labels={along.map((stretch, i) => (shown[i] ? stretch.from : ''))}>
        {along.map((stretch, i) => (
          <div key={stretch.from} {...mark(t('along.mark', { from: stretch.from, to: stretch.to, share: percent(shares[i]!) }))} className={`group flex h-full min-w-0 flex-1 items-end justify-center ${FOCUS}`}>
            <span className="w-full max-w-10 rounded-t bg-chart-1 group-hover:opacity-80" style={{ height: `${length(shares[i]!, top)}%` }} />
          </div>
        ))}
      </Columns>
      <p aria-hidden="true" className="mt-1 text-center text-xs text-muted">{t('along.axis')}</p>
      {readout}
    </ChartCard>
  )
}

const SPREAD = ['untouched', 'touches', 'some', 'many', 'rewritten'] as const
const SPREAD_FILL = ['bg-chart-step-1', 'bg-chart-step-2', 'bg-chart-step-3', 'bg-chart-step-4', 'bg-chart-step-5']

/** Cómo quedaron tus párrafos: from untouched to rewritten. */
export function SpreadChart({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const format = useFormatter()
  const { readout, mark } = useReadout()
  const { spread } = report.figures
  const top = Math.max(1, ...spread)
  return (
    <ChartCard
      topic={t('spread.topic')}
      conclusion={report.written.conclusions.spread}
      columns={[t('data.state'), t('data.paragraphs')]}
      rows={SPREAD.map((key, i) => [`${t(`spread.${key}`)} (${t(`spread.range.${key}`)})`, format.number(spread[i]!)])}
    >
      <div className="flex gap-1.5 sm:gap-4">
        {SPREAD.map((key, i) => (
          <div key={key} {...mark(t('spread.mark', { count: spread[i]!, range: t(`spread.range.${key}`) }))} className={`group min-w-0 flex-1 ${FOCUS}`}>
            <div className="flex h-48 flex-col items-center justify-end">
              <span className="mb-1 text-sm font-semibold tabular-nums text-foreground">{format.number(spread[i]!)}</span>
              {/* The number above takes part of the height: the columns share what is left. */}
              <span className={`w-full max-w-20 rounded-t group-hover:opacity-80 ${SPREAD_FILL[i]}`} style={{ height: `${length(spread[i]!, top) * 0.86}%` }} />
            </div>
            <p className="mt-2 hyphens-auto break-words border-t border-border pt-2 text-center text-xs leading-tight text-foreground-secondary sm:text-sm">{t(`spread.${key}`)}</p>
          </div>
        ))}
      </div>
      {readout}
    </ChartCard>
  )
}

/** Qué te corrigieron: the changes by kind, errors apart from style; a kind opens its examples. */
export function KindsChart({ report, chosen, onChoose }: { report: PerformanceReport; chosen: ChangeKind; onChoose: (kind: ChangeKind) => void }) {
  const t = useTranslations('portal.performance')
  const format = useFormatter()
  const { counts, unclassified } = report.figures.kinds
  const top = Math.max(1, ...CHANGE_KINDS.map((kind) => counts[kind]))
  const examples = report.written.examples.filter((example) => example.kind === chosen)
  const groups = [
    { key: 'errors' as const, fill: 'bg-chart-2', kinds: CHANGE_KINDS.filter((kind) => ERROR_KINDS.includes(kind)) },
    { key: 'style' as const, fill: 'bg-chart-1', kinds: CHANGE_KINDS.filter((kind) => !ERROR_KINDS.includes(kind)) },
  ]
  return (
    <ChartCard
      topic={t('kinds.topic')}
      conclusion={report.written.conclusions.kinds}
      columns={[t('data.kind'), t('data.changes')]}
      rows={CHANGE_KINDS.map((kind) => [t(`kind.${KIND_KEY[kind]}.name`), format.number(counts[kind])])}
      note={`${t('kinds.note')}${unclassified > 0 ? ` ${t('kinds.unclassified', { count: unclassified })}` : ''}`}
    >
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
        <div className="space-y-5">
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={t(`kinds.${group.key}`)}>
              <p className="mb-1 text-sm font-semibold text-foreground-secondary">{t(`kinds.${group.key}`)}</p>
              {group.kinds.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={kind === chosen}
                  onClick={() => onChoose(kind)}
                  className={`block w-full cursor-pointer rounded-md border px-3 py-2 text-left ${kind === chosen ? 'border-primary bg-primary-soft' : 'border-transparent hover:bg-surface-secondary'}`}
                >
                  <span className="mb-1 flex justify-between gap-3 text-sm text-foreground">
                    <span className={kind === chosen ? 'font-semibold' : ''}>{t(`kind.${KIND_KEY[kind]}.name`)}</span>
                    <span className="tabular-nums">{format.number(counts[kind])}</span>
                  </span>
                  <span aria-hidden="true" className={`block h-3 rounded-r ${group.fill}`} style={{ width: `${length(counts[kind], top)}%` }} />
                </button>
              ))}
            </div>
          ))}
        </div>
        <div id="performance-examples" tabIndex={-1} aria-live="polite" className="scroll-mt-48 rounded-md bg-surface-secondary p-4 outline-none">
          <h3 className="font-semibold text-foreground">{t('kinds.examplesOf', { kind: t(`kind.${KIND_KEY[chosen]}.name`) })}</h3>
          <p className="mb-3 text-sm text-foreground-secondary">{t(`kind.${KIND_KEY[chosen]}.what`)}</p>
          {examples.length === 0 && <p className="text-sm text-muted">{t('kinds.noExamples')}</p>}
          <ul className="space-y-3">
            {examples.map((example) => (
              <li key={`${example.paragraph}:${example.before}`} className="rounded-md border border-border bg-surface p-3 text-sm">
                <p className="mb-2 text-xs text-muted">{t('kinds.paragraph', { number: example.paragraph })}</p>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                  <dt className="text-muted">{t('kinds.before')}</dt>
                  <dd className="break-words text-foreground-secondary line-through decoration-muted">{example.before}</dd>
                  <dt className="text-muted">{t('kinds.after')}</dt>
                  <dd className="break-words font-medium text-foreground underline decoration-chart-1 decoration-2 underline-offset-4">{example.after}</dd>
                </dl>
                <p className="mt-2 text-foreground-secondary">{example.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </ChartCard>
  )
}

/** En qué se fijan: each kind's share of the translator's changes to the AI beside its share of the reviewer's. */
export function FocusChart({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const percent = usePercent()
  const { readout, mark } = useReadout()
  const sides = [
    { key: 'you' as const, counts: report.figures.focus.translator, fill: 'bg-chart-1' },
    { key: 'reviewer' as const, counts: report.figures.kinds.counts, fill: 'bg-chart-2' },
  ].map((side) => {
    const total = CHANGE_KINDS.reduce((sum, kind) => sum + side.counts[kind], 0)
    return { ...side, share: (kind: ChangeKind) => share(side.counts[kind], total) }
  })
  const top = Math.max(0.01, ...sides.flatMap((side) => CHANGE_KINDS.map(side.share)))
  return (
    <ChartCard
      topic={t('focus.topic')}
      conclusion={report.written.conclusions.focus}
      columns={[t('data.kind'), t('focus.you'), t('focus.reviewer')]}
      rows={CHANGE_KINDS.map((kind) => [t(`kind.${KIND_KEY[kind]}.name`), ...sides.map((side) => percent(side.share(kind)))])}
      {...(report.figures.focus.unclassified > 0 ? { note: t('kinds.unclassified', { count: report.figures.focus.unclassified }) } : {})}
    >
      <p className="mb-4 text-sm text-foreground-secondary">{t('focus.how')}</p>
      <div className="space-y-4">
        {CHANGE_KINDS.map((kind) => (
          <div key={kind} className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center">
            <p className="text-sm font-medium text-foreground">{t(`kind.${KIND_KEY[kind]}.name`)}</p>
            <div className="space-y-[2px]">
              {sides.map((side) => (
                <div key={side.key} {...mark(t(`focus.mark.${side.key}`, { share: percent(side.share(kind)), kind: t(`kind.${KIND_KEY[kind]}.name`) }))} className={`group flex items-center gap-2 py-0.5 ${FOCUS}`}>
                  <span className={`h-3.5 shrink-0 rounded-r group-hover:opacity-80 ${side.fill}`} style={{ width: `calc((100% - 5.5rem) * ${length(side.share(kind), top) / 100})` }} />
                  <span className="text-xs text-foreground-secondary">{t(`focus.${side.key}`)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {readout}
    </ChartCard>
  )
}

/** Tu ritmo de trabajo: per working day, the paragraphs edited and those accepted without changes. */
export function DaysChart({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const format = useFormatter()
  const { readout, mark } = useReadout()
  const { days } = report.figures
  const { top, ticks } = axis(Math.max(1, ...days.map((day) => day.edited + day.unchanged)))
  const shown = shownLabels(days.length, 6)
  // A calendar day already on the agency's clock: read as UTC, so no time zone moves it.
  const date = (day: string, style: 'short' | 'long') => format.dateTime(new Date(`${day}T12:00:00Z`), { day: 'numeric', month: style === 'short' ? 'numeric' : 'long', timeZone: 'UTC' })
  return (
    <ChartCard
      topic={t('days.topic')}
      conclusion={report.written.conclusions.days}
      columns={[t('data.day'), t('days.edited'), t('days.unchanged')]}
      rows={days.map((day) => [date(day.day, 'long'), format.number(day.edited), format.number(day.unchanged)])}
    >
      <Legend items={[{ label: t('days.edited'), swatch: 'rounded-[3px] bg-chart-1' }, { label: t('days.unchanged'), swatch: 'rounded-[3px] border-2 border-chart-2 bg-chart-2/25' }]} />
      <div className="pt-2">
        <Columns ticks={ticks.filter(Number.isInteger)} top={top} tick={(value) => format.number(value)} labels={days.map((day, i) => (shown[i] ? date(day.day, 'short') : ''))}>
          {days.map((day) => {
            const total = day.edited + day.unchanged
            return (
              <div key={day.day} {...mark(t('days.mark', { day: date(day.day, 'long'), edited: day.edited, unchanged: day.unchanged }))} className={`group flex h-full min-w-0 flex-1 items-end justify-center ${FOCUS}`}>
                <div className="flex w-full max-w-12 flex-col gap-[2px] group-hover:opacity-80" style={{ height: `${length(total, top)}%` }}>
                  {day.unchanged > 0 && <span className="min-h-1 rounded-t border-2 border-chart-2 bg-chart-2/25" style={{ flex: day.unchanged }} />}
                  {day.edited > 0 && <span className={`min-h-1 bg-chart-1 ${day.unchanged === 0 ? 'rounded-t' : ''}`} style={{ flex: day.edited }} />}
                </div>
              </div>
            )
          })}
        </Columns>
      </div>
      {readout}
    </ChartCard>
  )
}

/** Which paragraphs the report measures, in one line. */
export function useMeasured(): (measured: PerformanceFigures['measured']) => string {
  const t = useTranslations('portal.performance')
  return ({ from, to, paragraphs, adaptation, reviewerTranslated }) =>
    [
      t('measured.base', { from, to, count: paragraphs }),
      adaptation > 0 && reviewerTranslated > 0 ? t('measured.both', { adaptation }) : adaptation > 0 ? t('measured.adaptation', { adaptation }) : reviewerTranslated > 0 ? t('measured.reviewer') : '',
    ].filter((part) => part !== '').join(' ')
}
