import type { Emphasis, EmphasisStyle, SourceSegment } from '@/types/portal-ai'

/**
 * Emphasis in the browser (OpenSpec change add-portal-final-pdf, design D11):
 * italics, bold and footnote marks kept beside a plain text, following it as
 * the translator edits. The same rules as the server's (api/src/portal/source/
 * spans.ts): a span stays on its words while they are there, and is dropped
 * when none of them is.
 */

interface Word {
  start: number
  end: number
  norm: string
}

const normalize = (word: string) => word.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function wordsOf(text: string): Word[] {
  return [...text.matchAll(/\S+/gu)].map((match) => ({ start: match.index, end: match.index + match[0].length, norm: normalize(match[0]) }))
}

/** Pairs of word indices the two texts have in common, in order (longest common subsequence). */
function common(a: string[], b: string[]): Map<number, number> {
  const width = b.length + 1
  const table = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  const pairs = new Map<number, number>()
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      pairs.set(i, j)
      i++
      j++
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++
    else j++
  }
  return pairs
}

/** The spans of `before` carried onto `after`, an edited version of it. */
export function reanchor(before: string, after: string, spans: Emphasis[]): Emphasis[] {
  if (spans.length === 0 || before === after) return spans
  const old = wordsOf(before)
  const now = wordsOf(after)
  // A long text is not compared word by word on every keystroke: past this size, spans are only shifted.
  if (old.length * now.length > 400_000) return shifted(before, after, spans)
  const to = common(old.map((word) => word.norm), now.map((word) => word.norm))
  const kept: Emphasis[] = []
  for (const span of spans) {
    const inside = old.map((word, index) => ({ word, index })).filter(({ word }) => word.start < span.end && word.end > span.start)
    if (inside.length === 1 && (span.start > inside[0]!.word.start || span.end < inside[0]!.word.end)) {
      // Part of a word (a footnote mark against it): kept at the same place from the word's end.
      const target = to.get(inside[0]!.index)
      if (target === undefined) continue
      const tail = inside[0]!.word.end - span.end
      const end = now[target]!.end - tail
      kept.push({ start: end - (span.end - span.start), end, style: span.style })
      continue
    }
    let best: Array<[number, number]> = []
    let run: Array<[number, number]> = []
    for (const { index } of inside) {
      const target = to.get(index)
      const last = run.at(-1)
      if (target !== undefined && last !== undefined && last[0] === index - 1 && last[1] === target - 1) run.push([index, target])
      else run = target === undefined ? [] : [[index, target]]
      if (run.length > best.length) best = [...run]
    }
    if (best.length > 0) kept.push({ start: now[best[0]![1]]!.start, end: now[best.at(-1)![1]]!.end, style: span.style })
  }
  return kept
}

/** Spans moved by the length of what was inserted or deleted before them, for very long texts. */
function shifted(before: string, after: string, spans: Emphasis[]): Emphasis[] {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  const delta = after.length - before.length
  return spans.flatMap((span) => (span.end <= head ? [span] : span.start >= head ? [{ ...span, start: span.start + delta, end: span.end + delta }] : []))
}

/**
 * The spans with a selection set to `style` (or cleared, with null): what was
 * emphasised inside the selection is replaced, what lies outside it is kept.
 */
export function applyStyle(text: string, spans: Emphasis[], from: number, to: number, style: EmphasisStyle | null): Emphasis[] {
  // The selection is trimmed of the spaces at its ends: emphasis is on words.
  while (from < to && /\s/.test(text[from]!)) from++
  while (to > from && /\s/.test(text[to - 1]!)) to--
  if (to <= from) return spans
  const out: Emphasis[] = []
  for (const span of spans) {
    if (span.end <= from || span.start >= to) out.push(span)
    else {
      if (span.start < from) out.push({ ...span, end: from })
      if (span.end > to) out.push({ ...span, start: to })
    }
  }
  if (style !== null) out.push({ start: from, end: to, style })
  return out.filter((span) => text.slice(span.start, span.end).trim() !== '').sort((a, b) => a.start - b.start)
}

/**
 * Whether one style (not a footnote mark) covers every word of the text: a
 * segment set whole in one face has that face as its style, not as emphasis,
 * and the server does not record it (`withoutWholeText` in
 * api/src/portal/source/spans.ts, same rule).
 */
export function coversWholeText(text: string, spans: Emphasis[]): boolean {
  let plain = text
  for (const span of spans) if (span.style === 'superscript') plain = plain.slice(0, span.start) + ' '.repeat(span.end - span.start) + plain.slice(span.end)
  const words = [...plain.matchAll(/[\p{L}\p{N}]+(?:[^\s\p{L}\p{N}]+[\p{L}\p{N}]+)*/gu)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
  if (words.length === 0) return false
  const styles = new Set(spans.map((span) => span.style).filter((style) => style !== 'superscript'))
  return [...styles].some((style) => words.every((word) => spans.some((span) => span.style === style && span.start <= word.start && span.end >= word.end)))
}

/** The source's emphasis the text does not render, by style: what the editor warns about. */
/**
 * The emphases of a text, as a reader sees them: spans of one style separated
 * only by spaces and punctuation are one. A PDF splits an italic quote at every
 * upright dash ("–"), which is not five emphases but one. Footnote marks are
 * never joined: each is its own.
 */
export function emphasisRuns(text: string, spans: Emphasis[]): Emphasis[] {
  const sorted = [...spans].sort((a, b) => (a.style === b.style ? a.start - b.start : a.style < b.style ? -1 : 1))
  const runs: Emphasis[] = []
  for (const span of sorted) {
    const last = runs.at(-1)
    const joins =
      last !== undefined &&
      last.style === span.style &&
      span.style !== 'superscript' &&
      (span.start <= last.end || /^[\s\p{P}]*$/u.test(text.slice(last.end, span.start)))
    if (joins) last.end = Math.max(last.end, span.end)
    else runs.push({ ...span })
  }
  return runs
}

/** Whether two lists of emphasis mark the same ranges with the same styles, whatever their order. */
export function sameEmphasis(a: Emphasis[], b: Emphasis[]): boolean {
  const key = (spans: Emphasis[]) => spans.map((span) => `${span.start}:${span.end}:${span.style}`).sort().join('|')
  return key(a) === key(b)
}

/** How many emphases of the source, per style, the translation does not have. */
export function missingEmphasis(sourceText: string, source: Emphasis[], text: string, spans: Emphasis[]): number {
  const have = new Map<EmphasisStyle, number>()
  for (const span of emphasisRuns(text, spans)) have.set(span.style, (have.get(span.style) ?? 0) + 1)
  let missing = 0
  for (const span of emphasisRuns(sourceText, source)) {
    const left = have.get(span.style) ?? 0
    if (left > 0) have.set(span.style, left - 1)
    else missing++
  }
  return missing
}

/**
 * The face the original sets the whole segment in, read from its layout: every
 * part italic, bold or both. Nothing when it is upright, when its parts
 * disagree, or when it has no layout (change show-segment-face-in-source-review).
 */
export function wholeFace(segment: Pick<SourceSegment, 'layout'>): 'italic' | 'bold' | 'bold-italic' | null {
  const parts = segment.layout ?? []
  if (parts.length === 0) return null
  const italic = parts.every((part) => part.italic)
  const bold = parts.every((part) => part.bold)
  if (!parts.every((part) => part.italic === italic && part.bold === bold)) return null
  return italic && bold ? 'bold-italic' : italic ? 'italic' : bold ? 'bold' : null
}
