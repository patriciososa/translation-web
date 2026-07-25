import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Autosave, RETRY_WAITS_MS } from './autosave.ts'
import type { SaveOutcome, Timers } from './autosave.ts'

/** A clock moved by hand, and a server that answers what it is told to. */
function setup(answer: (text: string, revision: number) => SaveOutcome | Promise<SaveOutcome> = (_text, revision) => ({ kind: 'saved', revision: revision + 1, savedAt: 7 })) {
  let now = 0
  let pending: { work: () => void; at: number } | null = null
  const timers: Timers = { now: () => now, set: (work, ms) => (pending = { work, at: now + ms }), clear: () => (pending = null) }
  const sent: Array<{ id: string; text: string; revision: number; at: number }> = []
  const blank = { text: '', revision: 0, savedAt: 0 }
  const autosave = new Autosave([{ id: 'a', answer: blank }, { id: 'b', answer: blank }], async (id, text, revision) => {
    sent.push({ id, text, revision, at: now })
    return await answer(text, revision)
  }, timers)
  const pass = async (ms: number) => {
    const until = now + ms
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve))
      if (pending === null || pending.at > until) break
      now = Math.max(now, pending.at)
      const { work } = pending
      pending = null
      work()
    }
    now = until
  }
  return { autosave, sent, pass }
}

describe('autosave', () => {
  it('saves two seconds after the last edit', async () => {
    const { autosave, sent, pass } = setup()
    autosave.edit('a', 'U')
    await pass(1_500)
    autosave.edit('a', 'Un')
    await pass(1_999)
    assert.equal(sent.length, 0)
    assert.equal(autosave.state().phase, 'unsaved')
    await pass(1)
    await pass(0)
    assert.deepEqual(sent.map(({ text, at }) => [text, at]), [['Un', 3_500]])
    assert.deepEqual([autosave.state().phase, autosave.state().savedAt], ['saved', 7])
  })

  it('saves every ten seconds while the typing does not stop', async () => {
    const { autosave, sent, pass } = setup()
    for (let i = 1; i <= 50; i++) {
      autosave.edit('a', 'x'.repeat(i))
      await pass(500)
    }
    assert.ok(sent[0]!.at <= 10_000)
    assert.ok(sent[1]!.at - sent[0]!.at <= 10_500)
    assert.deepEqual(sent.map((one) => one.revision), sent.map((_, i) => i))
  })

  it('saves at once on leaving the field, and not at all without changes', async () => {
    const { autosave, sent, pass } = setup()
    autosave.leave('b')
    autosave.edit('a', 'Uno')
    autosave.leave('a')
    await pass(0)
    await pass(30_000)
    assert.deepEqual(sent.map(({ id, at }) => [id, at]), [['a', 0]])
  })

  it('keeps the text offline, waits longer each time, and catches up at once when told', async () => {
    let down = true
    const { autosave, sent, pass } = setup((_text, revision) => (down ? { kind: 'later', waitMs: null } : { kind: 'saved', revision: revision + 1, savedAt: 9 }))
    autosave.edit('a', 'Uno')
    await pass(20_000)
    const waits = sent.slice(1).map((one, i) => one.at - sent[i]!.at)
    assert.deepEqual(waits, RETRY_WAITS_MS.slice(0, waits.length))
    assert.ok(waits.length >= 3)
    assert.equal(autosave.state().phase, 'offline')
    autosave.edit('b', 'Dos')
    down = false
    autosave.retryNow()
    await pass(3_000)
    assert.deepEqual([autosave.state().phase, autosave.unsaved()], ['saved', false])
    assert.deepEqual(new Set(sent.slice(-2).map((one) => one.text)), new Set(['Uno', 'Dos']))
  })

  it('stops at a conflict until the candidate chooses, then goes on from the other revision', async () => {
    const { autosave, sent, pass } = setup((text, revision) => (revision === 0 ? { kind: 'conflict', stored: { text: 'Otra', revision: 4 } } : { kind: 'saved', revision: revision + 1, savedAt: 9 }))
    autosave.edit('a', 'Mía')
    await pass(60_000)
    assert.equal(sent.length, 1)
    assert.deepEqual(autosave.state().conflicts.get('a'), { text: 'Otra', revision: 4 })
    autosave.resolve('a', 'Mía')
    await pass(0)
    await pass(0)
    assert.deepEqual([sent[1]?.text, sent[1]?.revision, autosave.unsaved()], ['Mía', 4, false])
    autosave.conflict([{ paragraphId: 'b', text: 'Allá', revision: 2 }])
    autosave.resolve('b', 'Allá')
    await pass(60_000)
    assert.equal(sent.length, 2, 'keeping the other text saves nothing')
    assert.deepEqual(autosave.answers()[1], { paragraphId: 'b', text: 'Allá', revision: 2 })
  })

  it('keeps what is typed while a save is under way for the next one', async () => {
    let finish: (outcome: SaveOutcome) => void = () => undefined
    const { autosave, sent, pass } = setup((_text, revision) => (revision === 0 ? new Promise((resolve) => (finish = resolve)) : { kind: 'saved', revision: revision + 1, savedAt: 9 }))
    autosave.edit('a', 'Uno')
    await pass(2_000)
    assert.equal(autosave.state().phase, 'saving')
    autosave.edit('a', 'Uno dos')
    finish({ kind: 'saved', revision: 1, savedAt: 8 })
    await pass(2_000)
    await pass(0)
    assert.deepEqual(sent.map(({ text, revision }) => [text, revision]), [['Uno', 0], ['Uno dos', 1]])
  })

  it('sends nothing while paused', async () => {
    const { autosave, sent, pass } = setup()
    autosave.edit('a', 'Uno')
    await autosave.pause()
    await pass(20_000)
    assert.equal(sent.length, 0)
    autosave.resume()
    await pass(0)
    assert.equal(sent.length, 1)
  })
})
