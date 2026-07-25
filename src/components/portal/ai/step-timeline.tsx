'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import type { PortalClient } from '@/services/portal'
import type { SegmentHistory, StepView } from '@/types/portal-ai'
import { JUDGE_CRITERIA } from '@/types/portal-ai'
import { FlagList, RowSkeleton, useFindingCategory, useFindingText, useStepReason } from './pieces'
import { DiffText } from './text'

const STATUS_TONE: Record<StepView['status'], string> = {
  ok: 'text-success',
  'no-changes': 'text-muted',
  failed: 'text-error',
  'declined-by-model': 'text-error',
  'skipped-budget': 'text-warning',
  retried: 'text-warning',
}

/**
 * Every step of every version of a segment, newest version first (design
 * D23): what each step received and produced, which engine and model did it,
 * at what effort, and — for each change — the finding or reason behind it.
 */
export function StepTimeline({
  client,
  documentId,
  segmentId,
  version,
  spendVisible = false,
}: {
  client: PortalClient
  documentId: string
  segmentId: string
  /** Bumped when the segment changes, so an open history reloads. */
  version: number
  /** PORTAL_SHOW_SPEND: each step shows what it cost, its share when a request served several segments (change cut-pipeline-cost). */
  spendVisible?: boolean
}) {
  const t = useTranslations('portal.ai')
  const [history, setHistory] = useState<SegmentHistory | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    client
      .history(documentId, segmentId)
      .then((loaded) => {
        if (current) {
          setHistory(loaded)
          setFailed(false)
        }
      })
      .catch(() => {
        if (current) setFailed(true)
      })
    return () => {
      current = false
    }
  }, [client, documentId, segmentId, version])

  if (failed) return <p className="p-2 text-sm text-error">{t('historyFailed')}</p>
  if (history === null) return <RowSkeleton rows={4} label={t('loadingHistory')} />
  if (history.versions.length === 0) return <p className="p-2 text-sm text-muted">{t('noSteps')}</p>
  return (
    <div className="space-y-4">
      {history.versions.map(({ version: number, steps }) => (
        <section key={number} aria-label={t('versionLabel', { version: number })}>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            {t('versionLabel', { version: number })}
            {discarded(steps) && <span className="ml-2 rounded bg-warning/15 px-1.5 py-0.5 normal-case tracking-normal text-warning">{t('versionDiscarded')}</span>}
          </h4>
          <ol className="space-y-2 border-l-2 border-border pl-3">
            {steps.map((step) => (
              <Step key={step.id} step={step} spendVisible={spendVisible} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

/** The reasons the api gives for counting a drop or not (api/src/portal/translate/drop-attribution.ts). */
const DROP_WHY: Record<string, string> = {
  'quotes wording only the follow-up has': 'followUpOnly',
  'quotes wording only the revised version had': 'revisedOnly',
  'no wording of either version quoted': 'unquoted',
  'the quoted wording is in both versions': 'shared',
}

/**
 * A version that never became the proposal: a judge's follow-up scored lower than the version it revised, or
 * dropped because the translator decided meanwhile (a `discard` step). Its number is not reused since
 * 2026-11-25; older histories may hold such a version under the same number as the next one.
 */
function discarded(steps: StepView[]): boolean {
  return steps.some((step) => step.stage === 'discard' || (step.stage === 'judge' && (step.reason ?? '').startsWith('the follow-up version scored')))
}

function Step({ step, spendVisible }: { step: StepView; spendVisible: boolean }) {
  const t = useTranslations('portal.ai')
  const categoryName = useFindingCategory()
  const stepReason = useStepReason()
  const findingText = useFindingText()
  const format = useFormatter()
  const model = step.modelServed ?? step.modelRequested
  const who = step.engine === 'translator' ? (step.actorAlias ?? t('engine.translator')) : t(`engine.${step.engine}`)
  return (
    <li className="rounded-md border border-border bg-surface p-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-semibold text-foreground">{t(`stage.${step.stage}`)}</span>
        <span className="text-xs text-foreground-secondary">
          {who}
          {model !== null && ` · ${model}`}
          {step.effort !== null && ` · ${t('effort', { effort: t.has(`effortLevel.${step.effort}`) ? t(`effortLevel.${step.effort}` as never) : step.effort })}`}
        </span>
        <span className={`text-xs font-semibold ${STATUS_TONE[step.status]}`}>{t(`stepStatus.${step.status}`)}</span>
        {spendVisible && step.costUsd !== null && step.costUsd > 0 && (
          <span className="text-xs text-muted">
            {step.sharedBy !== undefined && step.sharedBy > 1
              ? t('stepCostShared', { cost: format.number(step.costUsd, { maximumFractionDigits: 4 }), count: step.sharedBy })
              : t('stepCost', { cost: format.number(step.costUsd, { maximumFractionDigits: 4 }) })}
          </span>
        )}
        <time className="ml-auto text-xs text-muted" dateTime={new Date(step.startedAt).toISOString()}>
          {format.dateTime(new Date(step.startedAt), { dateStyle: 'short', timeStyle: 'short' })}
        </time>
      </div>
      {step.fallbackRan && step.modelRequested !== null && (
        <p className="mt-1 text-xs text-warning">{t('fallbackRan', { requested: step.modelRequested, served: step.modelServed ?? '' })}</p>
      )}
      {step.reason !== null && <p className="mt-1 text-xs text-foreground-secondary">{stepReason(step.reason)}</p>}
      {(step.drops ?? []).length > 0 && (
        // How a judge's follow-up was decided: each criterion that scored lower, and whether it counted (change attribute-follow-up-score-drops).
        <ul className="mt-1 space-y-0.5 text-xs text-foreground-secondary">
          {step.drops!.map((drop) => (
            <li key={drop.criterion}>
              {t('scoreDrop', {
                criterion: (JUDGE_CRITERIA as readonly string[]).includes(drop.criterion) ? t(`criterion.${drop.criterion}`) : drop.criterion,
                from: drop.from,
                to: drop.to,
                why: DROP_WHY[drop.why] === undefined ? drop.why : t(`dropWhy.${DROP_WHY[drop.why]}`),
              })}
            </li>
          ))}
        </ul>
      )}
      {step.note !== null && (
        <p className="mt-1 text-xs text-foreground-secondary">
          {step.changeKind != null && <span className="font-semibold text-foreground">{t(`changeKind.${step.changeKind}`)} · </span>}
          {t('stepNote', { note: findingText.note(step.note) })}
        </p>
      )}
      {step.complexity !== null && step.complexity.level === 'high' && (
        <p className="mt-1 text-xs text-warning">{t('judgedComplex', { reason: step.complexity.reason })}</p>
      )}
      {step.terms.length > 0 && (
        <p className="mt-1 text-xs text-foreground-secondary">{t('termsReported', { terms: step.terms.map((term) => `${term.source} → ${term.target}`).join('; ') })}</p>
      )}
      {step.stage !== 'revision' && step.stage !== 'correction' && step.findings.length > 0 && (
        <ul className="mt-1 space-y-1">
          {step.findings.map((finding) => (
            <li key={finding.findingId} className="text-xs text-foreground-secondary">
              <span className="font-semibold text-foreground">
                {finding.findingId} · {t(`severity.${finding.severity}`)} · {categoryName(finding.category)}
              </span>
              : {findingText.issue(finding.issue)} — {findingText.fix(finding.fix)}
            </li>
          ))}
        </ul>
      )}
      {(step.applied.length > 0 || step.declined.length > 0) && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {step.applied.map((id) => (
            <li key={id} className="text-success">
              {t('findingApplied', { id, issue: findingText.issue(step.findings.find((finding) => finding.findingId === id)?.issue ?? '') })}
            </li>
          ))}
          {step.declined.map((declined) => {
            // A judge reason a follow-up declined on what the version it revised had decided (change keep-declined-findings-in-repair).
            const decision = declined.decision == null ? undefined : step.decisions?.find((decided) => decided.findingId === declined.decision)
            return (
              <li key={declined.findingId} className="text-warning">
                {decision === undefined
                  ? t('findingDeclined', { id: declined.findingId, reason: declined.reason })
                  : t('findingDeclinedOnDecision', {
                      id: declined.findingId,
                      reason: declined.reason,
                      decision: decision.findingId,
                      stage: t(`stage.${decision.stage}`),
                      version: step.proposalVersion - 1,
                      decisionReason: decision.reason,
                    })}
              </li>
            )
          })}
        </ul>
      )}
      {step.judgment !== null && (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-foreground-secondary">
          {JUDGE_CRITERIA.map((criterion) => {
            const scored = step.judgment![criterion]
            return scored === undefined ? null : (
              <div key={criterion} className="contents">
                <dt className="font-semibold text-foreground">
                  {t(`criterion.${criterion}`)} {scored.score}/5
                </dt>
                <dd>{scored.reason}</dd>
              </div>
            )
          })}
        </dl>
      )}
      {step.flags.length > 0 && (
        <div className="mt-2">
          <FlagList flags={step.flags} />
        </div>
      )}
      {step.diff !== null ? (
        <DiffText parts={step.diff} className="mt-2 rounded bg-surface-secondary/60 p-2 text-sm" />
      ) : (
        step.changed && step.outputText !== null && <p className="mt-2 whitespace-pre-wrap rounded bg-surface-secondary/60 p-2 text-sm">{step.outputText}</p>
      )}
    </li>
  )
}
