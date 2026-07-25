/**
 * The time left, from the server's clock (design D8). The device's own clock is
 * never read: `performance.now()` only measures what passed since the server
 * last said its time, so changing the device's date changes nothing.
 */

const MINUTE = 60_000
export const WARNING_MINUTES = [10, 5, 1] as const
export type WarningMinutes = (typeof WARNING_MINUTES)[number]

export class ServerClock {
  private offset: number
  private readonly monotonic: () => number

  constructor(serverNow: number, monotonic: () => number = () => performance.now()) {
    this.monotonic = monotonic
    this.offset = serverNow - monotonic()
  }

  /** `askedAt`: the monotonic time the request left, so that half its trip is counted. */
  sync(serverNow: number, askedAt: number): void {
    const now = this.monotonic()
    // The latest answer wins: the monotonic clock may have stood still while the device slept.
    this.offset = serverNow + (now - askedAt) / 2 - now
  }

  mark(): number {
    return this.monotonic()
  }

  now(): number {
    return this.monotonic() + this.offset
  }

  remaining(deadlineAt: number): number {
    return Math.max(0, deadlineAt - this.now())
  }
}

/** `1:02:03`, `09:59`. Rounded up, so that 00:00 is shown only when the time is over. */
export function formatRemaining(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  const rest = `${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`
  return hours > 0 ? `${hours}:${rest}` : rest
}

/** The warning due between two readings; the last one when several were passed at once, as after a sleep. */
export function warningBetween(before: number, now: number): WarningMinutes | null {
  let due: WarningMinutes | null = null
  for (const minutes of WARNING_MINUTES) if (before > minutes * MINUTE && now <= minutes * MINUTE && now > 0) due = minutes
  return due
}
