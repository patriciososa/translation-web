'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { WaitingTest } from '@/services/translator-test'
import { formatMoment, languageName } from './format'
import { Card, Modal, ScreenTitle } from './pieces'

const strong = (chunks: ReactNode) => <strong className="text-foreground">{chunks}</strong>
const RULES = ['clock', 'comeBack', 'autosave', 'timeUp', 'once'] as const
const RECORDED = ['who', 'where', 'when'] as const

/** What the test is, the rules and what is recorded; the test starts only from the confirmation. */
export function InstructionsScreen({ test, onStart }: { test: WaitingTest; onStart: () => Promise<boolean> }) {
  const t = useTranslations('translatorTest')
  const [accepted, setAccepted] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState(false)
  const { locale } = test
  const pair = { source: languageName(test.sourceLanguage, locale), target: languageName(test.targetLanguage, locale) }

  const start = async () => {
    setStarting(true)
    setFailed(false)
    const started = await onStart()
    if (started) return
    setStarting(false)
    setFailed(true)
  }

  return (
    <Card>
      <ScreenTitle>{t('instructions.title')}</ScreenTitle>
      <p className="text-foreground-secondary">{t.rich('instructions.summary', { b: strong, minutes: test.durationMinutes, paragraphs: test.paragraphCount, words: test.words, ...pair })}</p>
      <p className="rounded-md border border-border bg-surface-secondary/60 px-4 py-3 text-foreground-secondary">
        {t.rich('instructions.accessUntil', { b: strong, date: formatMoment(test.accessUntil, locale, test.timeZone) })}
      </p>
      <section>
        <h2 className="font-display text-lg font-semibold">{t('instructions.rulesTitle')}</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-foreground-secondary">
          {RULES.map((rule) => <li key={rule}>{t.rich(`instructions.rules.${rule}`, { b: strong })}</li>)}
        </ul>
      </section>
      <section>
        <h2 className="font-display text-lg font-semibold">{t('instructions.toolsTitle')}</h2>
        <p className="mt-2 whitespace-pre-wrap text-foreground-secondary">{test.instructions}</p>
      </section>
      <section>
        <h2 className="font-display text-lg font-semibold">{t('privacy.title')}</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-foreground-secondary">
          {RECORDED.map((item) => <li key={item}>{t(`privacy.recorded.${item}`)}</li>)}
        </ul>
        <p className="mt-2 text-foreground-secondary">{t('privacy.purpose')}</p>
      </section>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-foreground">
        <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="size-5 shrink-0 accent-primary" />
        {t('instructions.accept')}
      </label>
      <Button disabled={!accepted} onClick={() => setConfirming(true)}>{t('instructions.start')}</Button>
      <p className="text-foreground-secondary">
        {t.rich('instructions.support', { email: () => <a className="font-semibold text-primary underline" href={`mailto:${test.contactEmail}`}>{test.contactEmail}</a> })}
      </p>
      {confirming ? (
        <Modal title={t('confirmStart.title')} onCancel={starting ? undefined : () => setConfirming(false)}>
          <p>{t('confirmStart.text', { minutes: test.durationMinutes })}</p>
          <p role="status" className="text-error empty:hidden">{failed ? t('confirmStart.failed') : ''}</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="outline" disabled={starting} onClick={() => setConfirming(false)}>{t('confirmStart.cancel')}</Button>
            <Button loading={starting} onClick={() => void start()}>{t('confirmStart.confirm')}</Button>
          </div>
        </Modal>
      ) : null}
    </Card>
  )
}
