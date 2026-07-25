'use client'

import { ArrowRight, Sparkles } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import { connectionFailed } from '@/services/portal'
import type { PortalClient } from '@/services/portal'
import type { ChangeKind, PerformanceReport } from '@/types/portal-performance'
import { RowSkeleton, ToolButton } from '../ai/pieces'
import { AlongChart, DaysChart, FocusChart, KeptChart, KIND_KEY, KindsChart, SpreadChart, useMeasured } from './charts'

type State = { kind: 'loading' } | { kind: 'failed'; offline: boolean } | { kind: 'ready'; report: PerformanceReport | null }

/**
 * «Mi desempeño» (OpenSpec change add-translator-performance-module): the
 * translator's own report, read each time the view is opened.
 */
export function PerformanceView({ client, documentId }: { client: PortalClient; documentId: string }) {
  const t = useTranslations('portal.performance')
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    client
      .performance(documentId)
      .then((report) => {
        if (current) setState({ kind: 'ready', report })
      })
      .catch((error: unknown) => {
        if (current) setState({ kind: 'failed', offline: connectionFailed(error) })
      })
    return () => {
      current = false
    }
  }, [client, documentId, attempt])

  if (state.kind === 'loading') return <RowSkeleton rows={6} label={t('loading')} />
  if (state.kind === 'failed')
    return (
      <div role="alert" className="space-y-4 rounded-lg border border-border bg-surface p-6 text-center text-foreground-secondary">
        <p>{t(state.offline ? 'offline' : 'failed')}</p>
        <ToolButton
          onClick={() => {
            setState({ kind: 'loading' })
            setAttempt((n) => n + 1)
          }}
        >
          {t('retry')}
        </ToolButton>
      </div>
    )
  if (state.report === null)
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center">
        <h2 className="font-display text-lg font-semibold text-foreground">{t('emptyTitle')}</h2>
        <p className="mt-2 text-foreground-secondary">{t('emptyBody')}</p>
      </div>
    )
  return <Report report={state.report} />
}

function Report({ report }: { report: PerformanceReport }) {
  const t = useTranslations('portal.performance')
  const format = useFormatter()
  const measured = useMeasured()
  const { recommendations } = report.written
  const [chosen, setChosen] = useState<ChangeKind>(recommendations[0]?.kind ?? 'meaning')
  const follow = useCallback((kind: ChangeKind) => {
    setChosen(kind)
    const examples = document.getElementById('performance-examples')
    examples?.focus({ preventScroll: true })
    examples?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  }, [])
  return (
    <div className="space-y-4">
      <div className="px-1">
        <p className="text-foreground-secondary">{t('intro')}</p>
        <p className="mt-1 text-sm text-muted">
          {measured(report.figures.measured)} {t('dataAt', { date: format.dateTime(new Date(report.dataAt), { dateStyle: 'long' }) })}
        </p>
      </div>
      <KeptChart report={report} />
      <AlongChart report={report} />
      <SpreadChart report={report} />
      <KindsChart report={report} chosen={chosen} onChoose={setChosen} />
      <FocusChart report={report} />
      {report.figures.days.length > 0 && <DaysChart report={report} />}
      <section aria-labelledby="performance-practise" className="rounded-lg border border-border bg-surface p-4 shadow-soft sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">{t('practise.topic')}</p>
        <h2 id="performance-practise" className="mb-4 mt-1 font-display text-lg font-semibold text-foreground sm:text-xl">{t('practise.title')}</h2>
        <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
          {recommendations.map((row) => (
            <li key={row.title} className="flex flex-col rounded-md bg-primary-soft p-4">
              <Sparkles aria-hidden="true" className="mb-2 size-5 text-primary" />
              <h3 className="font-semibold text-foreground">{row.title}</h3>
              <p className="mt-1 flex-1 text-sm text-foreground-secondary">{row.text}</p>
              <button type="button" onClick={() => follow(row.kind)} className="mt-3 inline-flex min-h-10 w-fit cursor-pointer items-center gap-1.5 text-left text-sm font-semibold text-primary hover:underline">
                {t('practise.see', { kind: t(`kind.${KIND_KEY[row.kind]}.name`) })}
                <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
