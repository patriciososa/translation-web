'use client'

import { createContext, useContext } from 'react'

/**
 * The number a paragraph is shown with ("Párrafo 3"). Its position in the
 * Google Doc, except for a client: there the paragraphs hidden from them do
 * not count, so the numbering shows no gap (change hide-paragraphs-from-client).
 */
export const ParagraphNumber = createContext<(index: number) => number>((index) => index + 1)

export function useParagraphNumber(): (index: number) => number {
  return useContext(ParagraphNumber)
}
