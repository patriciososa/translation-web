import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatRemaining, ServerClock, warningBetween } from './clock.ts'

const MINUTE = 60_000

describe('server clock', () => {
  it('ignores the clock of the device', () => {
    let monotonic = 1_000
    const clock = new ServerClock(5_000_000, () => monotonic)
    const deviceNow = Date.now
    Date.now = () => deviceNow() - 3_600_000
    try {
      monotonic += 10_000
      assert.equal(clock.remaining(5_000_000 + MINUTE), 50_000)
    } finally {
      Date.now = deviceNow
    }
  })

  it('catches up after a sleep that stopped the monotonic clock, counting half the trip', () => {
    let monotonic = 0
    const clock = new ServerClock(1_000_000, () => monotonic)
    const asked = clock.mark()
    monotonic += 200
    clock.sync(1_000_000 + 30 * MINUTE, asked)
    assert.equal(clock.now(), 1_000_000 + 30 * MINUTE + 100)
  })

  it('shows zero only when nothing is left', () => {
    assert.equal(formatRemaining(1), '00:01')
    assert.equal(formatRemaining(0), '00:00')
    assert.equal(formatRemaining(10 * MINUTE), '10:00')
    assert.equal(formatRemaining(62 * MINUTE + 3_000), '1:02:03')
  })

  it('warns once at each mark, and only of the last one after a jump', () => {
    assert.equal(warningBetween(10 * MINUTE + 500, 10 * MINUTE - 500), 10)
    assert.equal(warningBetween(10 * MINUTE - 500, 10 * MINUTE - 1_500), null)
    assert.equal(warningBetween(20 * MINUTE, 4 * MINUTE), 5)
    assert.equal(warningBetween(MINUTE + 1, MINUTE), 1)
    assert.equal(warningBetween(2 * MINUTE, 0), null)
  })
})
