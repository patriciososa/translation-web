'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CircleCheck, CloudOff, LoaderCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { TestApiError } from '@/services/translator-test'
import type { Receipt, RunningTest, TestClient, TestLocale } from '@/services/translator-test'
import { Autosave, RETRY_WAITS_MS } from './autosave'
import type { SaveOutcome } from './autosave'
import { formatRemaining } from './clock'
import type { ServerClock } from './clock'
import { Countdown } from './countdown'
import { CountStore } from './counts'
import { formatTime, languageName } from './format'
import { ParagraphField } from './paragraph-field'
import { Modal, ScreenTitle } from './pieces'

const RESYNC_EVERY_MS = 3_000

function SaveStatus({ autosave, locale }: { autosave: Autosave; locale: TestLocale }) {
  const t = useTranslations('translatorTest.test')
  const { phase, savedAt } = useSyncExternalStore(autosave.subscribe, autosave.state)
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-foreground-secondary">
      {phase === 'offline' ? (
        <><CloudOff aria-hidden="true" className="size-4" />{t('offline')}</>
      ) : phase === 'saving' ? (
        <><LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t('saving')}</>
      ) : phase === 'unsaved' ? (
        t('unsaved')
      ) : savedAt === null ? (
        t('nothingYet')
      ) : (
        <><CircleCheck aria-hidden="true" className="size-4 text-success" />{t('savedAt', { time: formatTime(savedAt, locale) })}</>
      )}
    </span>
  )
}

/** Said plainly, and announced once: what is typed is kept here until the connection is back. */
function OfflineNotice({ autosave }: { autosave: Autosave }) {
  const t = useTranslations('translatorTest.test')
  const offline = useSyncExternalStore(autosave.subscribe, () => autosave.state().phase === 'offline')
  return <p role="status" className="border-t border-warning bg-surface px-4 py-2 text-center text-sm font-semibold text-foreground empty:hidden">{offline ? t('offlineNotice') : ''}</p>
}

function Progress({ counts, total }: { counts: CountStore; total: number }) {
  const t = useTranslations('translatorTest.test')
  const { filled, words } = useSyncExternalStore(counts.subscribe, counts.state)
  return <span className="text-sm text-foreground-secondary">{t('progress', { filled, total })} · {t('words', { words })}</span>
}

function Fields({ test, autosave, counts }: { test: RunningTest; autosave: Autosave; counts: CountStore }) {
  const conflicts = useSyncExternalStore(autosave.subscribe, () => autosave.state().conflicts)
  return (
    <ol className="space-y-5">
      {test.paragraphs.map((paragraph, index) => (
        <ParagraphField
          key={paragraph.id}
          paragraph={paragraph}
          number={index + 1}
          sourceLanguage={test.sourceLanguage}
          targetLanguage={test.targetLanguage}
          autosave={autosave}
          counts={counts}
          conflict={conflicts.get(paragraph.id)}
        />
      ))}
    </ol>
  )
}

/** The time left inside the confirmation, which does not stop it. */
function TimeLeft({ clock, deadlineAt }: { clock: ServerClock; deadlineAt: number }) {
  const [left, setLeft] = useState(() => clock.remaining(deadlineAt))
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(clock.remaining(deadlineAt)), 500)
    return () => window.clearInterval(timer)
  }, [clock, deadlineAt])
  return <strong className="tabular-nums text-foreground">{formatRemaining(left)}</strong>
}

interface Props {
  client: TestClient
  test: RunningTest
  clock: ServerClock
  /** Both stay the same for as long as the screen is shown. */
  onReceipt: (receipt: Receipt) => void
  onUnavailable: (error: TestApiError) => void
}

export function TestScreen({ client, test, clock, onReceipt, onUnavailable }: Props) {
  const t = useTranslations('translatorTest')
  const [stage, setStage] = useState<'writing' | 'confirming' | 'submitting' | 'time-up'>('writing')
  const [retrying, setRetrying] = useState(false)
  const [conflicted, setConflicted] = useState(false)
  const submitting = useRef(false)

  /** The test ended some other way: with its receipt when there is one. */
  const over = useCallback(
    (error: TestApiError) => {
      if (error.details.receipt !== undefined) onReceipt(error.details.receipt)
      else onUnavailable(error)
    },
    [onReceipt, onUnavailable],
  )
  const [counts] = useState(() => new CountStore(test.paragraphs))
  const [autosave] = useState(
    () =>
      new Autosave(test.paragraphs, async (id, text, revision): Promise<SaveOutcome> => {
        const asked = clock.mark()
        try {
          const saved = await client.save(id, text, revision)
          clock.sync(saved.serverNow, asked)
          return { kind: 'saved', revision: saved.revision, savedAt: saved.savedAt }
        } catch (error) {
          if (!(error instanceof TestApiError)) return { kind: 'later', waitMs: null }
          const [stored] = error.details.conflicts ?? []
          if (stored !== undefined) return { kind: 'conflict', stored: { text: stored.text, revision: stored.revision } }
          if (error.temporary || error.status === 400 || error.status === 404) return { kind: 'later', waitMs: error.retryAfterMs }
          over(error)
          return { kind: 'over' }
        }
      }),
  )

  const submit = async (byTime: boolean) => {
    if (submitting.current) return
    submitting.current = true
    setStage(byTime ? 'time-up' : 'submitting')
    await autosave.pause()
    for (let attempt = 0; ; attempt++) {
      try {
        onReceipt(await client.submit(autosave.answers()))
        return
      } catch (error) {
        if (!(error instanceof TestApiError)) throw error
        const { conflicts } = error.details
        if (conflicts !== undefined && !byTime) {
          submitting.current = false
          autosave.conflict(conflicts)
          autosave.resume()
          setRetrying(false)
          setConflicted(true)
          setStage('writing')
          return
        }
        if (conflicts === undefined && !error.temporary) return over(error)
        // The same submission again is safe: the server stores it once.
        setRetrying(true)
        const wait = conflicts !== undefined ? 1_000 : (error.retryAfterMs ?? RETRY_WAITS_MS[Math.min(attempt, 3)]!)
        await new Promise((resolve) => window.setTimeout(resolve, wait))
      }
    }
  }

  useEffect(() => {
    let last = 0
    const resync = async () => {
      if (submitting.current || performance.now() - last < RESYNC_EVERY_MS) return
      last = performance.now()
      const asked = clock.mark()
      try {
        clock.sync((await client.state()).serverNow, asked)
        autosave.retryNow()
      } catch (error) {
        if (error instanceof TestApiError && !error.temporary && !submitting.current) over(error)
      }
    }
    const visibility = () => {
      if (document.visibilityState === 'visible') void resync()
    }
    const focus = () => void resync()
    const online = () => autosave.retryNow()
    const leaving = (event: BeforeUnloadEvent) => {
      if (autosave.unsaved()) event.preventDefault()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', focus)
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', leaving)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', focus)
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', leaving)
      void autosave.pause()
    }
  }, [autosave, client, clock, over])

  const askToSubmit = () => {
    client.signal({ type: 'submit_requested' })
    setConflicted(false)
    setStage('confirming')
  }
  const empty = test.paragraphs.length - counts.state().filled

  return (
    <>
      <header className="sticky top-0 z-10 border-b border-border bg-surface/95 shadow-soft backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2.5">
          <Countdown clock={clock} deadlineAt={test.deadlineAt} onZero={() => void submit(true)} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Progress counts={counts} total={test.paragraphs.length} />
            <SaveStatus autosave={autosave} locale={test.locale} />
            <Button onClick={askToSubmit}>{t('test.submit')}</Button>
          </div>
        </div>
        <OfflineNotice autosave={autosave} />
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        <ScreenTitle>{t('test.title', { source: languageName(test.sourceLanguage, test.locale), target: languageName(test.targetLanguage, test.locale) })}</ScreenTitle>
        <p role="alert" className="font-semibold text-error empty:hidden">{conflicted ? t('test.conflict.beforeSubmitting') : ''}</p>
        <Fields test={test} autosave={autosave} counts={counts} />
        <div className="flex justify-end pb-10">
          <Button onClick={askToSubmit}>{t('test.submit')}</Button>
        </div>
      </main>
      {stage === 'confirming' || stage === 'submitting' ? (
        <Modal title={t('confirmSubmit.title')} onCancel={stage === 'confirming' ? () => setStage('writing') : undefined}>
          <p>{t('confirmSubmit.text')}</p>
          {empty > 0 ? <p className="font-semibold text-foreground">{t('confirmSubmit.empty', { count: empty })}</p> : null}
          <p>{t.rich('confirmSubmit.timeLeft', { time: () => <TimeLeft clock={clock} deadlineAt={test.deadlineAt} /> })}</p>
          <p role="status" className="font-semibold text-error empty:hidden">{retrying ? t('confirmSubmit.retrying') : ''}</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="outline" disabled={stage === 'submitting'} onClick={() => setStage('writing')}>{t('confirmSubmit.cancel')}</Button>
            <Button loading={stage === 'submitting'} onClick={() => void submit(false)}>{t('confirmSubmit.confirm')}</Button>
          </div>
        </Modal>
      ) : null}
      {stage === 'time-up' ? (
        <Modal title={t('timeUp.title')}>
          <p role="status">{retrying ? t('timeUp.retrying') : t('timeUp.text')}</p>
        </Modal>
      ) : null}
    </>
  )
}
