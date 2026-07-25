import type { TestLocale } from '@/services/translator-test'

const TAG: Record<TestLocale, string> = { es: 'es-CL', en: 'en-GB' }

export function languageName(code: string, locale: TestLocale): string {
  return new Intl.DisplayNames(locale, { type: 'language' }).of(code) ?? code
}

/** In the clock of the candidate's country, like the emails, without saying so. */
export function formatMoment(at: number, locale: TestLocale, timeZone: string): string {
  const parts = new Intl.DateTimeFormat(TAG[locale], {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).formatToParts(at)
  const part = (type: string): string => parts.find((one) => one.type === type)?.value ?? ''
  const of = locale === 'es' ? ' de ' : ' '
  return `${part('day')}${of}${part('month')}${of}${part('year')}, ${part('hour')}:${part('minute')}`
}

export function formatTime(at: number, locale: TestLocale): string {
  return new Intl.DateTimeFormat(TAG[locale], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
}

export function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length
}
