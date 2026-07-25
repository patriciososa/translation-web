'use client'

import { Download, FileText } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import type { PortalClient } from '@/services/portal'
import type { BuildPageLabelCode, BuildReport, BuildView, FinalPdfSettings } from '@/types/portal-ai'
import { RowSkeleton, ToolButton } from './pieces'

/**
 * The final PDF (OpenSpec change add-portal-final-pdf, spec
 * portal-translator-workspace "The translator sees the final PDF's builds"):
 * start a build, follow it, read its report, download it; each flagged page
 * leads to its segments in the workspace; running heads that wait for a
 * translation can be given one here.
 */
export function FinalPdf({
  client,
  documentId,
  version,
  onOpenPage,
  onError,
}: {
  client: PortalClient
  documentId: string
  /** Bumped by every AI event on the socket: a build's progress among them. */
  version: number
  onOpenPage: (page: number) => void
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const [builds, setBuilds] = useState<BuildView[] | null>(null)
  const [settings, setSettings] = useState<FinalPdfSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [poll, setPoll] = useState(0)

  useEffect(() => {
    let current = true
    Promise.all([client.builds(documentId), client.finalPdfSettings(documentId)])
      .then(([list, saved]) => {
        if (!current) return
        setBuilds(list)
        setSettings(saved)
      })
      .catch((error: unknown) => {
        if (current) onError(error)
      })
    return () => {
      current = false
    }
  }, [client, documentId, onError, version, poll])

  // While a build runs, its progress is read again every few seconds as well as on the socket's notices.
  const running = builds?.some((build) => build.status === 'running') ?? false
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setPoll((value) => value + 1), 3000)
    return () => window.clearInterval(timer)
  }, [running])

  if (builds === null || settings === null) return <RowSkeleton rows={4} label={t('finalLoading')} />

  const start = () => {
    setBusy(true)
    client
      .startBuild(documentId)
      .then(() => setPoll((value) => value + 1))
      .catch(onError)
      .finally(() => setBusy(false))
  }
  const latest = builds[0] ?? null
  const waiting = latest?.report?.runningHeadsWaiting ?? []

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3 py-3 text-sm shadow-soft">
        <FileText aria-hidden="true" className="size-5 text-primary" />
        <p className="flex-1 text-foreground-secondary">{t('finalIntro')}</p>
        <ToolButton primary disabled={busy || running} onClick={start}>
          {running ? t('finalRunning') : t('finalBuild')}
        </ToolButton>
      </section>

      {builds.length === 0 && <p className="rounded-lg border border-border bg-surface p-6 text-center text-foreground-secondary">{t('finalNone')}</p>}

      {builds.map((build, index) => (
        <BuildCard key={build.id} client={client} documentId={documentId} build={build} open={index === 0} onOpenPage={onOpenPage} onError={onError} />
      ))}

      {waiting.length > 0 && <RunningHeads client={client} documentId={documentId} waiting={waiting} saved={settings.runningHeads} onSaved={setSettings} onError={onError} />}
    </div>
  )
}

function BuildCard({
  client,
  documentId,
  build,
  open,
  onOpenPage,
  onError,
}: {
  client: PortalClient
  documentId: string
  build: BuildView
  open: boolean
  onOpenPage: (page: number) => void
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const format = useFormatter()
  const report = build.report
  const flagged = report?.pages.filter((page) => page.overflow.length > 0) ?? []
  const kept = report?.pages.filter((page) => page.kept.length > 0) ?? []
  const tightened = report?.pages.filter((page) => page.step !== null && page.step.name !== 'original').length ?? 0
  const download = () => {
    client
      .buildPdf(documentId, build.id)
      .then((blob) => {
        // Handed over as a file: an object URL the page makes and lets go of at once.
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `traduccion-${new Date(build.createdAt).toISOString().slice(0, 10)}.pdf`
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      })
      .catch(onError)
  }
  return (
    <details open={open} className="rounded-lg border border-border bg-surface shadow-soft">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
        <span className="font-semibold text-foreground">{format.dateTime(new Date(build.createdAt), { dateStyle: 'short', timeStyle: 'short' })}</span>
        <span className="text-foreground-secondary">{t('finalBy', { by: build.startedByOperator ? t('finalByOperator') : build.startedBy })}</span>
        {build.status === 'running' && <span className="text-primary">{t('finalProgress', { done: build.pagesDone, pages: build.pages })}</span>}
        {build.status === 'failed' && <span className="text-error">{t('finalFailed', { reason: build.error ?? '' })}</span>}
        {build.status === 'done' && build.partial && <span className="rounded-full border border-warning/50 px-2 text-xs text-warning">{t('finalPartial')}</span>}
        {build.status === 'done' && flagged.length > 0 && <span className="rounded-full border border-error/50 px-2 text-xs text-error">{t('finalFlaggedCount', { count: flagged.length })}</span>}
        <span className="flex-1" />
        {build.status === 'done' && (
          <button type="button" onClick={download} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border-strong px-2 text-xs font-semibold text-foreground hover:bg-surface-secondary">
            <Download aria-hidden="true" className="size-4" />
            {t('finalDownload')}
          </button>
        )}
      </summary>
      {report !== null && (
        <div className="space-y-3 border-t border-border px-3 py-3 text-sm">
          <p className="text-foreground-secondary">{t('finalSummary', { pages: report.pages.length, tightened, kept: kept.length })}</p>
          {flagged.length > 0 && (
            <section>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('finalFlagged')}</h4>
              <ul className="space-y-1">
                {flagged.map((page) => (
                  <li key={page.page}>
                    <button type="button" onClick={() => onOpenPage(page.page)} className="cursor-pointer text-left text-primary underline underline-offset-2">
                      {t('finalOverflow', { page: page.page, lines: page.overflow.reduce((sum, item) => sum + item.lines, 0) })}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {kept.length > 0 && (
            <section>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('finalKept')}</h4>
              <ul className="space-y-0.5 text-foreground-secondary">
                {kept.slice(0, 50).map((page) => (
                  <li key={page.page}>{t('finalKeptPage', { page: page.page, reasons: [...new Set(page.kept.map((item) => (item.code === undefined ? item.reason : t(`finalKeptReason.${item.code}`))))].join('; ') })}</li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('finalFonts')}</h4>
            <ul className="space-y-0.5 text-foreground-secondary">
              {report.fonts.map((font) => (
                <li key={font.original}>
                  {font.family === null
                    ? t('finalFontNone', { original: font.original })
                    : t('finalFont', { original: font.original, family: font.family, ratio: Math.round((font.ratio ?? 1) * 100) })}
                </li>
              ))}
            </ul>
          </section>
          {report.changedInDoc.length > 0 && <p className="text-warning">{t('finalChangedInDoc', { count: report.changedInDoc.length })}</p>}
          <EntriesGrown pages={report.pages} />
          <PageLabels labels={report.pageLabels} />
          {(report.noteCodes === undefined ? report.notes : report.noteCodes.map((code) => t(`finalNote.${code}`))).map((note) => (
            <p key={note} className="text-muted">
              {note}
            </p>
          ))}
        </div>
      )}
    </details>
  )
}

function RunningHeads({
  client,
  documentId,
  waiting,
  saved,
  onSaved,
  onError,
}: {
  client: PortalClient
  documentId: string
  waiting: string[]
  saved: Record<string, string>
  onSaved: (settings: FinalPdfSettings) => void
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...saved }))
  const [busy, setBusy] = useState(false)
  return (
    <form className="space-y-2 rounded-lg border border-border bg-surface px-3 py-3 text-sm shadow-soft" onSubmit={(event) => event.preventDefault()}>
      <p className="font-semibold text-foreground">{t('finalRunningHeads')}</p>
      <p className="text-foreground-secondary">{t('finalRunningHeadsHint')}</p>
      {waiting.map((head) => (
        <label key={head} className="block">
          <span className="block text-xs text-muted">{head}</span>
          <input
            value={values[head] ?? ''}
            onChange={(event) => setValues((current) => ({ ...current, [head]: event.target.value }))}
            className="mt-0.5 h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm text-foreground"
          />
        </label>
      ))}
      <ToolButton
        primary
        disabled={busy}
        onClick={() => {
          setBusy(true)
          client
            .setRunningHeads(documentId, values)
            .then(onSaved)
            .catch(onError)
            .finally(() => setBusy(false))
        }}
      >
        {t('finalSaveHeads')}
      </ToolButton>
    </form>
  )
}

/** Contents entries set on more lines than the original's, and how far the entries under them moved (D11 of final-pdf-fidelity-and-page-labels). */
function EntriesGrown({ pages }: { pages: BuildReport['pages'] }) {
  const t = useTranslations('portal.ai')
  const grown = pages.filter((page) => (page.entriesGrown ?? 0) > 0)
  if (grown.length === 0) return null
  return (
    <p className="text-foreground-secondary">
      {t('finalEntriesGrown', {
        count: grown.reduce((sum, page) => sum + (page.entriesGrown ?? 0), 0),
        pages: grown.length,
        list: grown.map((page) => page.page).join(', '),
        points: Math.round(Math.max(...grown.map((page) => page.entriesShifted ?? 0)) * 10) / 10,
      })}
    </p>
  )
}

/** The page labels of kept text the build set in the target language, and those it kept (change final-pdf-fidelity-and-page-labels). */
function PageLabels({ labels }: { labels: BuildReport['pageLabels'] }) {
  const t = useTranslations('portal.ai')
  if (labels === undefined) return null
  const notSet = new Map<BuildPageLabelCode, number>()
  for (const item of labels.notSet) notSet.set(item.code, (notSet.get(item.code) ?? 0) + 1)
  return (
    <>
      {labels.set.map((item) => (
        <p key={`${item.from}→${item.to}`} className="text-foreground-secondary">
          {t('finalPageLabelsSet', { from: item.from, to: item.to, count: item.pages })}
        </p>
      ))}
      {[...notSet].map(([code, count]) => (
        <p key={code} className="text-warning">
          {t('finalPageLabelsNotSet', { count, reason: t(`finalPageLabelReason.${code}`) })}
        </p>
      ))}
    </>
  )
}
