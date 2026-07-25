import type { Metadata } from 'next'
import { TestRoot } from '@/components/translator-test/test-root'
import type { TestMessages } from '@/components/translator-test/test-app'
import en from '../../../../messages/en.json'
import es from '../../../../messages/es.json'

/**
 * A translator's timed test, opened with the link they were sent
 * (`#token=…`, which no request carries). The portal's layout gives it what a
 * private page needs: no analytics, no index, no referrer.
 */
export const metadata: Metadata = { title: 'Prueba de traducción · Translation test' }

const MESSAGES: TestMessages = { es: { translatorTest: es.translatorTest }, en: { translatorTest: en.translatorTest } }

export default function TranslatorTestPage() {
  return <TestRoot messages={MESSAGES} />
}
