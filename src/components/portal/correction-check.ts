/**
 * The check of a reviewer's correction before it is sent (change show-source-beside-and-check-corrections, design D5):
 * what she changed against the text she started from, whitespace included, and the slips her edit introduced, each with
 * the text as it would be once fixed. A slip the text she started from already had is not listed: only an occurrence
 * that touches what her edit added counts. The rules hold in every language; nothing here is language-specific.
 *
 * Both texts are checked as the server stores them (change save-correction-without-review-step, design D2): what the
 * server cleans on save is never a slip, and a slip's fix is the text the server would store with that slip fixed.
 */

export type SlipKind =
  | 'doubleSpace'
  | 'doubledMark'
  | 'doubledQuote'
  | 'spaceBefore'
  | 'spaceAfter'
  | 'unbalanced'
  | 'repeatedWord'
  | 'lineBreak'

export interface Slip {
  kind: SlipKind
  /** Where it is in the checked text. */
  start: number
  end: number
  /** The words around it, to show where it is. */
  context: string
  /** The whole text with this slip fixed and nothing else changed. */
  fixed: string
}

export interface CorrectionCheck {
  /** False when the text, as the server stores it, is the one she started from. */
  changed: boolean
  /** Her text as the server stores it: the slips' positions are in it. */
  text: string
  slips: Slip[]
}

/**
 * The text as the server stores a correction: line breaks as `\n`, runs of spaces and tabs as one space, the ends
 * trimmed. A copy of `ReviewService.translation()` in `api/src/portal/translate/review-service.ts`; keep them alike.
 */
export function storedForm(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim()
}

/** A run of letters or digits, a run of whitespace, or any other single character. */
const TOKEN = /[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu

function tokens(text: string): string[] {
  return text.match(TOKEN) ?? []
}

interface Diff {
  /** Ranges of the new text that her edit added. */
  added: Array<[number, number]>
  /** Tokens her edit removed, with where they were in the new text. */
  removed: Array<{ text: string; at: number }>
}

/** A longest-common-subsequence diff over tokens that keep whitespace: what her edit added and removed. */
function diff(before: string, after: string): Diff {
  const a = tokens(before)
  const b = tokens(after)
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  const added: Array<[number, number]> = []
  const removed: Array<{ text: string; at: number }> = []
  let i = 0
  let j = 0
  let at = 0
  const add = (text: string) => {
    added.push([at, at + text.length])
    at += text.length
  }
  const remove = (text: string) => {
    removed.push({ text, at })
  }
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      at += b[j]!.length
      i++
      j++
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) remove(a[i++]!)
    else add(b[j++]!)
  }
  while (i < a.length) remove(a[i++]!)
  while (j < b.length) add(b[j++]!)
  return { added, removed }
}

/** A found occurrence and how it is fixed: `[from, to)` of the text replaced with `replacement`. */
interface Found {
  kind: SlipKind
  start: number
  end: number
  from: number
  to: number
  replacement: string
}

const SPACE = '[ \\u00A0]'

/** The occurrences in a text of every rule that a single match finds. */
function occurrences(text: string): Found[] {
  const found: Found[] = []
  const each = (kind: SlipKind, pattern: RegExp, fix: (match: RegExpMatchArray) => { from: number; to: number; replacement: string }) => {
    for (const match of text.matchAll(pattern)) {
      const start = match.index!
      found.push({ kind, start, end: start + match[0].length, ...fix(match) })
    }
  }
  const whole = (replacement: (match: RegExpMatchArray) => string) => (match: RegExpMatchArray) => ({ from: match.index!, to: match.index! + match[0].length, replacement: replacement(match) })

  each('doubleSpace', new RegExp(`(?<=\\S)${SPACE}{2,}(?=\\S)`, 'gu'), whole(() => ' '))
  // «::», «;;», «,,», «!!», «??», and exactly two full stops: three are an ellipsis.
  each('doubledMark', /([:;,!?])\1+/gu, whole((match) => match[1]!))
  each('doubledMark', /(?<!\.)\.\.(?!\.)/gu, whole(() => '.'))
  each('doubledQuote', /(["'«»“”‘’])\1+/gu, whole((match) => match[1]!))
  // Only before marks no language spaces: French spaces «;», «:», «?», «!» and «»».
  each('spaceBefore', new RegExp(`(?<=\\S)${SPACE}+(?=[,)\\]]|\\.(?!\\.\\.))`, 'gu'), whole(() => ''))
  each('spaceAfter', new RegExp(`(?<=[(\\[¿¡])${SPACE}+`, 'gu'), whole(() => ''))
  each('repeatedWord', new RegExp(`(?<![\\p{L}\\p{N}])([\\p{L}\\p{N}]+)(${SPACE}+)\\1(?![\\p{L}\\p{N}])`, 'giu'), (match) => {
    // The second word goes, with the space before it.
    const second = match.index! + match[1]!.length
    return { from: second, to: match.index! + match[0].length, replacement: '' }
  })
  each('lineBreak', /[ \t]*\n[ \t\n]*/gu, whole(() => ' '))
  return found
}

/** Pairs whose marks must balance: opening and closing, or a straight quote whose count must be even. */
const PAIRS: Array<{ open: string; close: string }> = [
  { open: '«', close: '»' },
  { open: '“', close: '”' },
  { open: '(', close: ')' },
  { open: '"', close: '"' },
]

function balanced(text: string, pair: { open: string; close: string }): boolean {
  if (pair.open === pair.close) return [...text].filter((c) => c === pair.open).length % 2 === 0
  let depth = 0
  for (const c of text) {
    if (c === pair.open) depth++
    else if (c === pair.close && --depth < 0) return false
  }
  return depth === 0
}

function contextOf(text: string, start: number, end: number): string {
  const from = Math.max(0, start - 24)
  const to = Math.min(text.length, end + 24)
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}

export function checkCorrection(startedFrom: string, edited: string): CorrectionCheck {
  const before = storedForm(startedFrom)
  const after = storedForm(edited)
  const { added, removed } = diff(before, after)
  const touches = (start: number, end: number) => added.some(([from, to]) => from < Math.max(end, start + 1) && to > start)
  const slips: Slip[] = []
  for (const found of occurrences(after)) {
    if (!touches(found.start, found.end)) continue
    slips.push({
      kind: found.kind,
      start: found.start,
      end: found.end,
      context: contextOf(after, found.start, found.end),
      fixed: after.slice(0, found.from) + found.replacement + after.slice(found.to),
    })
  }
  // A pair balanced before and not now: the mark her edit added goes, or the one it removed comes back.
  for (const pair of PAIRS) {
    if (!balanced(before, pair) || balanced(after, pair)) continue
    const marks = new Set([pair.open, pair.close])
    const addedMark = [...added].reverse().find(([from, to]) => marks.has(after.slice(from, to)))
    if (addedMark !== undefined) {
      const [from, to] = addedMark
      slips.push({ kind: 'unbalanced', start: from, end: to, context: contextOf(after, from, to), fixed: after.slice(0, from) + after.slice(to) })
      continue
    }
    const removedMark = [...removed].reverse().find((item) => marks.has(item.text))
    if (removedMark !== undefined) {
      const at = removedMark.at
      slips.push({ kind: 'unbalanced', start: at, end: at, context: contextOf(after, at, at), fixed: after.slice(0, at) + removedMark.text + after.slice(at) })
    }
  }
  slips.sort((x, y) => x.start - y.start)
  return { changed: before !== after, text: after, slips }
}
