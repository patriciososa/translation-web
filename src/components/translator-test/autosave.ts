/**
 * Saving as the candidate writes (design D8), apart from React so that its
 * times can be tested. One request at a time; a text is kept until the server
 * has it, and a paragraph changed elsewhere waits for the candidate to choose.
 */

export const IDLE_MS = 2_000
export const MAX_WAIT_MS = 10_000
export const RETRY_WAITS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]

export interface Stored {
  text: string
  revision: number
}
export type SaveOutcome =
  | { kind: 'saved'; revision: number; savedAt: number }
  | { kind: 'conflict'; stored: Stored }
  /** Try again later; `waitMs` when the server said how much later. */
  | { kind: 'later'; waitMs: number | null }
  /** The test cannot go on; whoever sends has taken note of why. */
  | { kind: 'over' }

export interface AutosaveState {
  phase: 'saved' | 'unsaved' | 'saving' | 'offline'
  /** Server time of the last save, or null before the first. */
  savedAt: number | null
  conflicts: ReadonlyMap<string, Stored>
}
export interface Timers {
  now: () => number
  set: (work: () => void, ms: number) => unknown
  clear: (timer: unknown) => void
}

interface Field {
  text: string
  stored: Stored
  lastEdit: number
  /** First edit the server has not been sent yet. */
  waitingSince: number | null
  /** Left by the cursor: save without waiting. */
  hurry: boolean
}

const BROWSER_TIMERS: Timers = { now: () => performance.now(), set: (work, ms) => window.setTimeout(work, ms), clear: (timer) => window.clearTimeout(timer as number) }

type Send = (id: string, text: string, revision: number) => Promise<SaveOutcome>

export class Autosave {
  private readonly send: Send
  private readonly timers: Timers
  private readonly fields = new Map<string, Field>()
  private readonly listeners = new Set<() => void>()
  private conflicts = new Map<string, Stored>()
  private timer: unknown = null
  private sending: Promise<void> | null = null
  private failures = 0
  private retryAt = 0
  private stopped = false
  private current: AutosaveState = { phase: 'saved', savedAt: null, conflicts: new Map() }

  constructor(
    paragraphs: ReadonlyArray<{ id: string; answer: Stored & { savedAt: number } }>,
    send: Send,
    timers: Timers = BROWSER_TIMERS,
  ) {
    this.send = send
    this.timers = timers
    let savedAt = 0
    for (const { id, answer } of paragraphs) {
      this.fields.set(id, { text: answer.text, stored: { text: answer.text, revision: answer.revision }, lastEdit: 0, waitingSince: null, hurry: false })
      savedAt = Math.max(savedAt, answer.savedAt)
    }
    this.current = { ...this.current, savedAt: savedAt === 0 ? null : savedAt }
  }

  // For useSyncExternalStore.
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly state = (): AutosaveState => this.current

  private publish(savedAt: number | null = this.current.savedAt): void {
    const phase = this.failures > 0 ? 'offline' : this.sending !== null ? 'saving' : this.unsaved() ? 'unsaved' : 'saved'
    const { current } = this
    if (current.phase === phase && current.savedAt === savedAt && current.conflicts === this.conflicts) return
    this.current = { phase, savedAt, conflicts: this.conflicts }
    for (const listener of this.listeners) listener()
  }

  /** Something written is not on the server yet. */
  unsaved(): boolean {
    return [...this.fields.values()].some((field) => field.text !== field.stored.text)
  }

  texts(): string[] {
    return [...this.fields.values()].map((field) => field.text)
  }

  answers(): Array<{ paragraphId: string; text: string; revision: number }> {
    return [...this.fields].map(([paragraphId, field]) => ({ paragraphId, text: field.text, revision: field.stored.revision }))
  }

  edit(id: string, text: string): void {
    const field = this.fields.get(id)
    if (field === undefined || field.text === text) return
    const now = this.timers.now()
    field.text = text
    field.lastEdit = now
    field.waitingSince ??= now
    this.schedule()
    this.publish()
  }

  /** The cursor left the field. */
  leave(id: string): void {
    const field = this.fields.get(id)
    if (field === undefined || field.text === field.stored.text) return
    field.hurry = true
    this.schedule()
  }

  /** The connection may be back: do not wait for the next try. */
  retryNow(): void {
    if (this.failures === 0) return
    this.retryAt = 0
    this.schedule()
  }

  /** Paragraphs a submission found changed elsewhere. */
  conflict(found: ReadonlyArray<{ paragraphId: string } & Stored>): void {
    this.conflicts = new Map([...this.conflicts, ...found.map(({ paragraphId, text, revision }) => [paragraphId, { text, revision }] as const)])
    this.publish()
  }

  /** The candidate chose the text that stays; saving goes on from the other window's revision. */
  resolve(id: string, text: string): void {
    const field = this.fields.get(id)
    const stored = this.conflicts.get(id)
    if (field === undefined || stored === undefined) return
    Object.assign(field, { text, stored, waitingSince: text === stored.text ? null : this.timers.now(), hurry: true })
    this.conflicts = new Map([...this.conflicts].filter(([other]) => other !== id))
    this.schedule()
    this.publish()
  }

  /** Stops saving, once the request under way has ended; `resume` goes on. */
  async pause(): Promise<void> {
    this.stopped = true
    this.timers.clear(this.timer)
    await this.sending
  }
  resume(): void {
    this.stopped = false
    this.schedule()
  }

  private dueAt(field: Field): number {
    if (field.hurry) return 0
    return Math.min(field.lastEdit + IDLE_MS, (field.waitingSince ?? field.lastEdit) + MAX_WAIT_MS)
  }

  private next(): { id: string; field: Field; at: number } | null {
    let next: { id: string; field: Field; at: number } | null = null
    for (const [id, field] of this.fields) {
      if (field.text === field.stored.text || this.conflicts.has(id)) continue
      const at = this.dueAt(field)
      if (next === null || at < next.at) next = { id, field, at }
    }
    return next
  }

  private schedule(): void {
    this.timers.clear(this.timer)
    if (this.stopped || this.sending !== null) return
    const next = this.next()
    if (next === null) return
    const wait = Math.max(0, Math.max(next.at, this.retryAt) - this.timers.now())
    this.timer = this.timers.set(() => {
      this.sending = this.save(next.id, next.field).finally(() => {
        this.sending = null
        this.schedule()
        this.publish()
      })
      this.publish()
    }, wait)
  }

  private async save(id: string, field: Field): Promise<void> {
    const { text } = field
    const since = field.waitingSince
    field.waitingSince = null
    field.hurry = false
    const outcome = await this.send(id, text, field.stored.revision)
    if (outcome.kind === 'saved') {
      field.stored = { text, revision: outcome.revision }
      this.failures = 0
      this.retryAt = 0
      this.publish(outcome.savedAt)
      return
    }
    field.waitingSince = since
    if (outcome.kind === 'conflict') {
      this.failures = 0
      this.conflict([{ paragraphId: id, ...outcome.stored }])
    } else if (outcome.kind === 'later') {
      const wait = outcome.waitMs ?? RETRY_WAITS_MS[Math.min(this.failures, RETRY_WAITS_MS.length - 1)]!
      this.failures++
      this.retryAt = this.timers.now() + wait
    } else {
      this.stopped = true
    }
  }
}
