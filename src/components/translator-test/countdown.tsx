'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AlarmClock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { formatRemaining, warningBetween } from './clock'
import type { ServerClock, WarningMinutes } from './clock'

/** The time left, on its own so that a second passing redraws nothing else. Only the warnings are announced. */
export function Countdown({ clock, deadlineAt, onZero }: { clock: ServerClock; deadlineAt: number; onZero: () => void }) {
  const t = useTranslations('translatorTest.test')
  const [shown, setShown] = useState(() => formatRemaining(clock.remaining(deadlineAt)))
  const [warning, setWarning] = useState<WarningMinutes | null>(null)
  const last = useRef<number | null>(null)
  const zero = useEffectEvent(onZero)

  useEffect(() => {
    const tick = () => {
      const left = clock.remaining(deadlineAt)
      const due = last.current === null ? null : warningBetween(last.current, left)
      last.current = left
      setShown(formatRemaining(left))
      if (due !== null) setWarning(due)
      if (left > 0) return
      window.clearInterval(timer)
      zero()
    }
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [clock, deadlineAt])

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span role="timer" aria-live="off" aria-label={t('timeLeft', { time: shown })} className={`font-display text-2xl font-bold tabular-nums ${warning === null ? 'text-foreground' : 'text-error'}`}>
        {shown}
      </span>
      <p role="status" className="flex items-center gap-1.5 text-sm font-semibold text-error empty:hidden">
        {warning === null ? null : <><AlarmClock aria-hidden="true" className="size-4" />{t('warning', { minutes: warning })}</>}
      </p>
    </div>
  )
}
