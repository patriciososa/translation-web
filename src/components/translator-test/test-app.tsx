'use client'

import { useCallback, useEffect, useState } from 'react'
import { NextIntlClientProvider, useTranslations } from 'next-intl'
import type { AbstractIntlMessages } from 'next-intl'
import { Spinner } from '@/components/ui/spinner'
import { linkClient, previewClient, takeLink, TestApiError } from '@/services/translator-test'
import type { Receipt, RunningTest, TestClient, TestLocale, TestState, WaitingTest } from '@/services/translator-test'
import { ServerClock } from './clock'
import { ReceiptScreen, reasonOf, RetryScreen, UnavailableScreen } from './end-screens'
import type { Reason } from './end-screens'
import { InstructionsScreen } from './instructions-screen'
import { TestScreen } from './test-screen'

export type TestMessages = Record<TestLocale, AbstractIntlMessages>

type Screen =
  | { at: 'loading' }
  | { at: 'unreachable' }
  | { at: 'instructions'; test: WaitingTest }
  | { at: 'test'; test: RunningTest; clock: ServerClock }
  | { at: 'receipt'; receipt: Receipt; earlier: boolean }
  | { at: 'unavailable'; reason: Reason; contactEmail?: string }

function browserLocale(): TestLocale {
  return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en'
}
function makeClient(): TestClient | null {
  const link = takeLink()
  return link === null ? null : link.kind === 'preview' ? previewClient(link.token) : linkClient(link.token)
}

export function TestApp({ messages }: { messages: TestMessages }) {
  const [client, setClient] = useState(makeClient)
  const [attempt, setAttempt] = useState(0)
  const [locale, setLocale] = useState(browserLocale)
  const [screen, setScreen] = useState<Screen>(client === null ? { at: 'unavailable', reason: 'missing' } : { at: 'loading' })

  const show = useCallback((state: TestState) => {
    setLocale(state.locale)
    setScreen(state.status === 'in_progress' ? { at: 'test', test: state, clock: new ServerClock(state.serverNow) } : { at: 'instructions', test: state })
  }, [])
  const refuse = useCallback((error: TestApiError) => {
    if (error.details.locale !== undefined) setLocale(error.details.locale)
    if (error.details.receipt !== undefined) setScreen({ at: 'receipt', receipt: error.details.receipt, earlier: true })
    else if (error.temporary) setScreen({ at: 'unreachable' })
    else setScreen({ at: 'unavailable', reason: reasonOf(error), contactEmail: error.details.contactEmail })
  }, [])
  const finish = useCallback((receipt: Receipt) => setScreen({ at: 'receipt', receipt, earlier: false }), [])

  useEffect(() => {
    if (client === null) return
    let current = true
    client.open().then(
      (state) => {
        if (current) show(state)
      },
      (error: unknown) => {
        if (!(error instanceof TestApiError)) throw error
        if (current) refuse(error)
      },
    )
    return () => {
      current = false
    }
  }, [client, attempt, refuse, show])

  // Another link opened in this tab changes only the fragment, which loads nothing by itself.
  useEffect(() => {
    const another = () => {
      if (!/[#&](token|preview)=/.test(window.location.hash)) return
      const next = makeClient()
      setScreen(next === null ? { at: 'unavailable', reason: 'missing' } : { at: 'loading' })
      setClient(next)
    }
    window.addEventListener('hashchange', another)
    return () => window.removeEventListener('hashchange', another)
  }, [])
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const start = async (test: WaitingTest): Promise<boolean> => {
    if (client === null) return false
    try {
      show(await client.start(test.notice.version))
      return true
    } catch (error) {
      if (!(error instanceof TestApiError)) throw error
      if (error.temporary) return false
      // The notice changed since the page was opened: read the new one first.
      if (error.code === 'VALIDATION_ERROR') window.location.reload()
      else refuse(error)
      return true
    }
  }

  return (
    <NextIntlClientProvider locale={locale} messages={messages[locale]} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      {client?.preview === true ? <PreviewBanner /> : null}
      {screen.at === 'loading' ? (
        <main className="grid min-h-dvh place-items-center p-6"><LoadingLabel /></main>
      ) : screen.at === 'unreachable' ? (
        <RetryScreen
          onRetry={() => {
            setScreen({ at: 'loading' })
            setAttempt((n) => n + 1)
          }}
        />
      ) : screen.at === 'instructions' ? (
        <InstructionsScreen test={screen.test} onStart={() => start(screen.test)} />
      ) : screen.at === 'test' ? (
        <TestScreen client={client!} test={screen.test} clock={screen.clock} onReceipt={finish} onUnavailable={refuse} />
      ) : screen.at === 'receipt' ? (
        <ReceiptScreen receipt={screen.receipt} earlier={screen.earlier} />
      ) : (
        <UnavailableScreen reason={screen.reason} contactEmail={screen.contactEmail} />
      )}
    </NextIntlClientProvider>
  )
}

function LoadingLabel() {
  return <Spinner label={useTranslations('translatorTest')('loading')} />
}
function PreviewBanner() {
  return <p className="bg-navy px-4 py-2 text-center text-sm font-semibold text-on-navy">{useTranslations('translatorTest')('preview')}</p>
}
