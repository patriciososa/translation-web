'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

/** The heading of a screen that replaced another: it takes the focus, so that the keyboard and a screen reader start there. */
export function ScreenTitle({ children, focus = true }: { children: ReactNode; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true })
  }, [focus])
  return (
    <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold text-foreground outline-none sm:text-3xl">
      {children}
    </h1>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-14"><div className="space-y-6 rounded-xl border border-border bg-surface p-5 shadow-soft sm:p-8">{children}</div></main>
}

/**
 * A modal over the page. The browser's own dialog keeps the focus inside;
 * Escape cancels, and the focus goes back to where it was.
 */
export function Modal({ title, children, onCancel }: { title: string; children: ReactNode; onCancel?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Before the element is taken out of the page, while the focus can still be handed back.
  useLayoutEffect(() => {
    const element = dialog.current
    const before = document.activeElement
    if (element !== null && !element.open) element.showModal()
    return () => {
      element?.close()
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="modal-title"
      onCancel={(event) => {
        event.preventDefault()
        onCancel?.()
      }}
      // Chrome closes a dialog on a second Escape whatever `cancel` said.
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel?.()
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-6 text-foreground shadow-lifted backdrop:bg-navy-ink/60"
    >
      <h2 id="modal-title" className="font-display text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-4 text-[15px] text-foreground-secondary">{children}</div>
    </dialog>
  )
}
