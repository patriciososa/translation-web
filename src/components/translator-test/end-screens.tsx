'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { Receipt, TestApiError } from '@/services/translator-test'
import { formatMoment } from './format'
import { Card, ScreenTitle } from './pieces'

/** After submitting, and also what the link of a submitted test shows from then on. */
export function ReceiptScreen({ receipt, earlier }: { receipt: Receipt; earlier: boolean }) {
  const t = useTranslations('translatorTest.receipt')
  return (
    <Card>
      <ScreenTitle>{earlier ? t('earlierTitle') : t('title')}</ScreenTitle>
      {receipt.closedBy === 'time' ? <p className="text-foreground">{t(receipt.empty ? 'byTimeEmpty' : 'byTime')}</p> : null}
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted">{t('reference')}</dt>
        <dd className="font-semibold text-foreground">{receipt.referenceCode}</dd>
        <dt className="text-muted">{t('submittedAt')}</dt>
        <dd className="font-semibold text-foreground">{formatMoment(receipt.submittedAt, receipt.locale, receipt.timeZone)}</dd>
      </dl>
      <section>
        <h2 className="font-display text-lg font-semibold">{t('nextTitle')}</h2>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-foreground-secondary">
          <li className="whitespace-pre-wrap">{receipt.nextSteps}</li>
          <li>{t('email', { email: receipt.email, days: receipt.resultDays })}</li>
          <li>{t('nothingElse')}</li>
        </ol>
      </section>
      <p className="font-semibold text-foreground">{t('thanks')}</p>
    </Card>
  )
}

export type Reason = 'missing' | 'invalid' | 'notStarted' | 'inactive' | 'previewExpired'

export function reasonOf(error: TestApiError): Reason {
  if (error.code === 'ACCESS_EXPIRED') return 'notStarted'
  if (error.code === 'LINK_REVOKED') return 'inactive'
  if (error.code === 'PREVIEW_EXPIRED') return 'previewExpired'
  return 'invalid'
}

/** A link that opens nothing. The reason, and who to write to, only when the link was genuine. */
export function UnavailableScreen({ reason, contactEmail }: { reason: Reason; contactEmail?: string }) {
  const t = useTranslations('translatorTest.unavailable')
  return (
    <Card>
      <ScreenTitle>{t(`${reason}.title`)}</ScreenTitle>
      <p className="text-foreground-secondary">{t(`${reason}.text`)}</p>
      {contactEmail === undefined ? null : (
        <p className="text-foreground-secondary">
          {t.rich('contact', { email: () => <a className="font-semibold text-primary underline" href={`mailto:${contactEmail}`}>{contactEmail}</a> })}
        </p>
      )}
    </Card>
  )
}

export function RetryScreen({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('translatorTest.unavailable')
  return (
    <Card>
      <ScreenTitle>{t('unreachable.title')}</ScreenTitle>
      <p className="text-foreground-secondary">{t('unreachable.text')}</p>
      <Button onClick={onRetry}>{t('retry')}</Button>
    </Card>
  )
}
