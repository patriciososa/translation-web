import { countWords } from './format'

export interface Counts {
  filled: number
  words: number
}

/** How much is translated, kept out of React state so that a keystroke redraws the figures and nothing else. */
export class CountStore {
  private readonly words = new Map<string, number>()
  private readonly listeners = new Set<() => void>()
  private current: Counts = { filled: 0, words: 0 }

  constructor(paragraphs: ReadonlyArray<{ id: string; answer: { text: string } }>) {
    for (const { id, answer } of paragraphs) this.words.set(id, countWords(answer.text))
    this.current = this.total()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly state = (): Counts => this.current

  private total(): Counts {
    let filled = 0
    let words = 0
    for (const count of this.words.values()) {
      if (count > 0) filled++
      words += count
    }
    return { filled, words }
  }

  set(id: string, text: string): void {
    const count = countWords(text)
    if (this.words.get(id) === count) return
    this.words.set(id, count)
    this.current = this.total()
    for (const listener of this.listeners) listener()
  }
}
