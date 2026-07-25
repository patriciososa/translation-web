'use client'

import { forwardRef } from 'react'
import type { ReactNode } from 'react'
import type { DiffPart, Emphasis, EmphasisStyle, Flag, GlossaryTerm, SegmentView } from '@/types/portal-ai'

/**
 * Highlights as decorations over plain text (design D16). Model output is
 * never rendered as HTML: every piece of text goes through React as a string,
 * and a highlight is a <mark> around a slice of it.
 *
 * The positions are computed here, in the browser, from what the segment
 * response carries — the glossary entries that apply, the memory matches, the
 * values a flag names — so they follow the text as the translator edits it.
 */

export type DecorationKind = 'glossary' | 'memory' | 'value'

export interface Decoration {
  start: number
  end: number
  kind: DecorationKind
  /** What the highlight is, shown when it is pointed at. */
  title: string
}

/** Each kind has its own shape as well as its own colour, so colour is never the only signal. */
const KIND_CLASS: Record<DecorationKind, string> = {
  glossary: 'bg-transparent text-inherit underline decoration-primary decoration-2 underline-offset-4',
  memory: 'bg-success/15 text-inherit rounded-[3px]',
  value: 'bg-error/15 text-inherit rounded-[3px] outline outline-1 outline-error/50',
}

/** The glossary underline, for text the paragraph view renders itself (change show-glossary-terms-to-reviewer). */
export const GLOSSARY_CLASS = KIND_CLASS.glossary

/**
 * Where glossary entries occur in a text, longest first: their translations, or, in the source, the term and its
 * variants. The paragraph view's counterpart of `decorate` (change show-glossary-terms-to-reviewer).
 */
export function glossaryDecorations(text: string, entries: GlossaryTerm[], side: 'source' | 'target', title: (entry: GlossaryTerm) => string): Decoration[] {
  return entries
    .flatMap((entry) =>
      (side === 'source' ? [entry.source, ...entry.variants] : [entry.target]).flatMap((form) => termSpans(text, form).map((span) => ({ ...span, kind: 'glossary' as const, title: title(entry) }))),
    )
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Where a term occurs in a text as whole words, whatever the case and spacing. */
export function termSpans(text: string, term: string): Array<{ start: number; end: number }> {
  const words = term.trim().split(/\s+/u).filter((word) => word !== '').map(escapeRegExp)
  if (words.length === 0) return []
  const pattern = new RegExp(String.raw`(?<![\p{L}\p{N}])${words.join(String.raw`\s+`)}(?![\p{L}\p{N}])`, 'giu')
  return [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
}

/** Where a literal value occurs in a text. */
/**
 * A memory match's text as the reader sees it: the memory keeps a sentence with its emphasis as inline tags
 * (<i>, <b>, <bi>, <sup>), which were shown and inserted as typed characters (Kaleck s-172: «<b>EN POCAS
 * PALABRAS</b>»). The emphasis itself is the proposal's to carry, not the match line's.
 */
export function withoutEmphasisTags(text: string): string {
  return text.replace(/<\/?(?:i|b|bi|sup)>/g, '')
}

export function literalSpans(text: string, value: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  if (value === '') return out
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) out.push({ start: at, end: at + value.length })
  return out
}

export interface DecorationLabels {
  glossary: (source: string, target: string, required: boolean) => string
  memory: (kind: string, score: number) => string
  value: (flag: Flag) => string
}

/** The highlights of a segment's source and of the text in its editor. */
export function decorate(segment: SegmentView, proposal: string, labels: DecorationLabels): { source: Decoration[]; proposal: Decoration[] } {
  const source: Decoration[] = []
  const target: Decoration[] = []
  for (const entry of segment.highlights.glossary) {
    const title = labels.glossary(entry.source, entry.target, entry.required)
    for (const span of entry.inSource) source.push({ ...span, kind: 'glossary', title })
    for (const span of termSpans(proposal, entry.target)) target.push({ ...span, kind: 'glossary', title })
  }
  for (const sentence of segment.proposal?.matches ?? []) {
    const match = sentence.matches[0]
    if (match === undefined) continue
    const title = labels.memory(match.kind, match.score)
    for (const span of literalSpans(segment.text, sentence.sentence)) source.push({ ...span, kind: 'memory', title })
    for (const span of literalSpans(proposal, withoutEmphasisTags(match.target))) target.push({ ...span, kind: 'memory', title })
  }
  for (const flag of segment.flags) {
    const title = labels.value(flag)
    for (const value of flag.source) for (const span of literalSpans(segment.text, value)) source.push({ ...span, kind: 'value', title })
    for (const value of flag.target) for (const span of literalSpans(proposal, value)) target.push({ ...span, kind: 'value', title })
  }
  return { source, proposal: target }
}

/** Text cut at every decoration and emphasis boundary; where decorations overlap, the most important kind shows. */
function pieces(text: string, decorations: Decoration[], emphasis: Emphasis[] = []): Array<{ start: number; text: string; decoration: Decoration | null; emphasis: EmphasisStyle | null }> {
  const cuts = [...new Set([0, text.length, ...decorations.flatMap((d) => [d.start, d.end]), ...emphasis.flatMap((e) => [e.start, e.end])])]
    .filter((at) => at >= 0 && at <= text.length)
    .sort((a, b) => a - b)
  const rank: DecorationKind[] = ['value', 'glossary', 'memory']
  const out: Array<{ start: number; text: string; decoration: Decoration | null; emphasis: EmphasisStyle | null }> = []
  for (let i = 0; i + 1 < cuts.length; i++) {
    const start = cuts[i]!
    const end = cuts[i + 1]!
    const covering = decorations.filter((d) => d.start <= start && d.end >= end).sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind))
    const emphasised = emphasis.find((e) => e.start <= start && e.end >= end)
    out.push({ start, text: text.slice(start, end), decoration: covering[0] ?? null, emphasis: emphasised?.style ?? null })
  }
  return out
}

/**
 * Emphasis as the text is set: italic, bold, raised. In the editor the copy
 * under the textarea must keep every glyph's width, so there it is shown by
 * marks that do not change it: a dotted underline for italics, a tint for
 * bold, a tinted box for a footnote mark.
 */
const EMPHASIS_READ: Record<EmphasisStyle, string> = {
  italic: 'italic',
  bold: 'font-semibold',
  'bold-italic': 'italic font-semibold',
  superscript: 'align-super text-[0.7em]',
}
const EMPHASIS_EDIT: Record<EmphasisStyle, string> = {
  italic: 'underline decoration-dotted decoration-foreground/70 underline-offset-[5px]',
  bold: 'bg-foreground/10 rounded-[2px]',
  'bold-italic': 'bg-foreground/10 rounded-[2px] underline decoration-dotted decoration-foreground/70 underline-offset-[5px]',
  superscript: 'bg-primary/15 rounded-[2px]',
}

const TAG_STYLE: Record<string, EmphasisStyle> = { i: 'italic', b: 'bold', bi: 'bold-italic', sup: 'superscript' }

/**
 * Tagged text (<i>, <b>, <bi>, <sup>) set as it reads, for text only shown,
 * such as a flag's detail. Each run is still a React string, never HTML.
 */
export function TaggedText({ text }: { text: string }) {
  const open: string[] = []
  // The capture keeps the tags: they fall on the odd positions.
  return text.split(/(<\/?(?:i|b|bi|sup)>)/).map((part, index) => {
    if (index % 2 === 1) {
      const name = part.replace(/[</>]/g, '')
      if (!part.startsWith('</')) open.push(name)
      else if (open.includes(name)) open.splice(open.lastIndexOf(name), 1)
      return null
    }
    if (part === '' || open.length === 0) return part
    return (
      <span key={index} className={open.map((name) => EMPHASIS_READ[TAG_STYLE[name]!]).join(' ')}>
        {part}
      </span>
    )
  })
}

function render(text: string, decorations: Decoration[], emphasis: Emphasis[] = [], editor = false): ReactNode {
  return pieces(text, decorations, emphasis).map((piece) => {
    const style = piece.emphasis === null ? '' : (editor ? EMPHASIS_EDIT : EMPHASIS_READ)[piece.emphasis]
    const body = piece.emphasis === 'superscript' && !editor ? <sup className={style}>{piece.text}</sup> : piece.text
    return piece.decoration === null ? (
      <span key={piece.start} className={piece.emphasis === 'superscript' && !editor ? undefined : style || undefined}>
        {body}
      </span>
    ) : (
      <mark key={piece.start} title={piece.decoration.title} className={`${KIND_CLASS[piece.decoration.kind]} ${piece.emphasis === 'superscript' && !editor ? '' : style}`}>
        {body}
      </mark>
    )
  })
}

/** Read-only text with its highlights. */
export function DecoratedText({ text, decorations, emphasis = [], className = '', lang }: { text: string; decorations: Decoration[]; emphasis?: Emphasis[]; className?: string; lang?: string }) {
  return (
    <p lang={lang} className={`whitespace-pre-wrap break-words ${className}`}>
      {render(text, decorations, emphasis)}
    </p>
  )
}

const EDITOR_TEXT = 'whitespace-pre-wrap break-words text-[15px] leading-7 p-3 font-sans'

/**
 * An editable text with highlights under it: a plain <textarea> laid exactly
 * over a copy of its text that carries the marks. The copy gives the field
 * its height, so it grows with the text and nothing around it shifts.
 */
export const DecoratedTextarea = forwardRef<
  HTMLTextAreaElement,
  {
    value: string
    decorations: Decoration[]
    /** Shown with marks that keep the text's width, so the copy under the field stays aligned with it. */
    emphasis?: Emphasis[]
    onChange: (value: string) => void
    label: string
    lang?: string
    disabled?: boolean
    /** Readable and selectable, not editable: the reviewer's text while her check is open. */
    readOnly?: boolean
    minLines?: number
  }
>(function DecoratedTextarea({ value, decorations, emphasis = [], onChange, label, lang, disabled = false, readOnly = false, minLines = 3 }, ref) {
  return (
    <div className="relative grid rounded-md border border-border-strong bg-surface focus-within:border-primary focus-within:outline-2 focus-within:outline-primary/40">
      <div aria-hidden="true" style={{ minHeight: `${minLines * 1.75 + 1.5}rem` }} className={`pointer-events-none col-start-1 row-start-1 text-transparent ${EDITOR_TEXT}`}>
        {render(value, decorations, emphasis, true)}
        {/* A trailing line break has no height of its own. */}
        {'​'}
      </div>
      <textarea
        ref={ref}
        value={value}
        lang={lang}
        aria-label={label}
        disabled={disabled}
        readOnly={readOnly}
        spellCheck
        onChange={(event) => onChange(event.target.value)}
        className={`col-start-1 row-start-1 size-full resize-none overflow-hidden bg-transparent text-foreground caret-foreground outline-none read-only:opacity-80 disabled:cursor-not-allowed disabled:opacity-60 ${EDITOR_TEXT}`}
      />
    </div>
  )
})

/** A word-level difference as text: removed words struck through, added ones underlined, each also marked by a sign. */
export function DiffText({ parts, className = '' }: { parts: DiffPart[]; className?: string }) {
  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, index) =>
        part.op === 'same' ? (
          <span key={index}>{part.text} </span>
        ) : part.op === 'removed' ? (
          <span key={index}>
            <del className="rounded-[3px] bg-error/15 px-0.5 text-error decoration-error">
              <span aria-hidden="true">−</span>
              {part.text}
            </del>{' '}
          </span>
        ) : (
          <span key={index}>
            <ins className="rounded-[3px] bg-success/15 px-0.5 text-success no-underline">
              <span aria-hidden="true">+</span>
              {part.text}
            </ins>{' '}
          </span>
        ),
      )}
    </p>
  )
}

/** The same word-level difference the backend computes for the step history, for texts only the browser holds. */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = before.split(/\s+/u).filter((word) => word !== '')
  const b = after.split(/\s+/u).filter((word) => word !== '')
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  const parts: DiffPart[] = []
  const push = (op: DiffPart['op'], word: string) => {
    const last = parts.at(-1)
    if (last !== undefined && last.op === op) last.text += ` ${word}`
    else parts.push({ op, text: word })
  }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]!)
      i++
      j++
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) push('removed', a[i++]!)
    else push('added', b[j++]!)
  }
  while (i < a.length) push('removed', a[i++]!)
  while (j < b.length) push('added', b[j++]!)
  return parts
}
