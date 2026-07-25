'use client'

import { memo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { Paragraph } from '@/services/translator-test'
import type { Autosave, Stored } from './autosave'
import type { CountStore } from './counts'

const MAX_LENGTH = 10_000
const NEAR_LIMIT = 9_500

interface Props {
  paragraph: Paragraph
  number: number
  sourceLanguage: string
  targetLanguage: string
  autosave: Autosave
  counts: CountStore
  /** The text another window saved, while the candidate has not chosen. */
  conflict: Stored | undefined
}

/** A paragraph and its translation. It keeps its own text: nothing that happens elsewhere on the page redraws it. */
export const ParagraphField = memo(function ParagraphField({ paragraph, number, sourceLanguage, targetLanguage, autosave, counts, conflict }: Props) {
  const t = useTranslations('translatorTest.test')
  const [text, setText] = useState(paragraph.answer.text)
  const field = useRef<HTMLTextAreaElement>(null)
  const { id } = paragraph

  const change = (next: string) => {
    setText(next)
    counts.set(id, next)
  }
  const choose = (choice: string) => {
    change(choice)
    autosave.resolve(id, choice)
    field.current?.focus()
  }

  return (
    <li className="grid gap-3 rounded-xl border border-border bg-surface p-4 shadow-soft [contain-intrinsic-size:auto_24rem] [content-visibility:auto] lg:grid-cols-2 lg:gap-5 lg:p-5">
      <div>
        <h2 id={`source-${id}`} className="mb-2 text-sm font-semibold text-muted">{t('original', { number })}</h2>
        <p id={`text-${id}`} lang={sourceLanguage} className="whitespace-pre-wrap break-words leading-relaxed text-foreground">{paragraph.text}</p>
      </div>
      <div className="flex flex-col">
        <label htmlFor={`answer-${id}`} className="mb-2 text-sm font-semibold text-muted">{t('translation', { number })}</label>
        <textarea
          ref={field}
          id={`answer-${id}`}
          lang={targetLanguage}
          value={text}
          readOnly={conflict !== undefined}
          maxLength={MAX_LENGTH}
          aria-describedby={conflict === undefined ? undefined : `conflict-${id}`}
          onChange={(event) => {
            change(event.target.value)
            autosave.edit(id, event.target.value)
          }}
          onBlur={() => autosave.leave(id)}
          className="field-sizing-content min-h-36 w-full grow resize-y rounded-md border border-muted bg-background px-3 py-2.5 text-base leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary read-only:opacity-80"
        />
        {text.length >= NEAR_LIMIT ? <p className="mt-1 text-sm text-foreground-secondary">{t('length', { count: text.length, max: MAX_LENGTH })}</p> : null}
        {conflict === undefined ? null : (
          <div id={`conflict-${id}`} role="alert" className="mt-3 space-y-3 rounded-md border border-warning bg-surface p-3 text-sm">
            <p className="font-semibold text-foreground">{t('conflict.title')}</p>
            <p className="text-foreground-secondary">{t('conflict.text')}</p>
            <div>
              <p className="font-semibold text-foreground">{t('conflict.other')}</p>
              <p lang={targetLanguage} className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded bg-surface-secondary p-2 text-foreground">{conflict.text === '' ? t('conflict.empty') : conflict.text}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => choose(text)}>{t('conflict.keepMine')}</Button>
              <Button variant="outline" onClick={() => choose(conflict.text)}>{t('conflict.keepOther')}</Button>
            </div>
          </div>
        )}
      </div>
    </li>
  )
})
