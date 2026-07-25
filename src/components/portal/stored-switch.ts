'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * An on/off choice of the portal's view kept per browser, since portal links have no account: the sources beside each
 * paragraph (change show-source-beside-and-check-corrections, design D4) and the reviewer's side column. Each switch
 * reads its own key; a browser that refuses to keep it (private mode, a blocked iframe) keeps the choice for the page.
 */
export function storedSwitch(key: string, fallback: boolean): () => [boolean, (on: boolean) => void] {
  const listeners = new Set<() => void>()
  let unsaved: boolean | null = null

  const read = (): boolean => {
    if (unsaved !== null) return unsaved
    try {
      const value = window.localStorage.getItem(key)
      return value === null ? fallback : value === 'on'
    } catch {
      return fallback
    }
  }
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    window.addEventListener('storage', listener)
    return () => {
      listeners.delete(listener)
      window.removeEventListener('storage', listener)
    }
  }
  const serverSnapshot = () => fallback

  return function useStoredSwitch() {
    // The server renders the default; the browser's choice applies once mounted.
    const on = useSyncExternalStore(subscribe, read, serverSnapshot)
    const set = useCallback((value: boolean) => {
      try {
        window.localStorage.setItem(key, value ? 'on' : 'off')
        unsaved = null
      } catch {
        unsaved = value
      }
      for (const listener of listeners) listener()
    }, [])
    return [on, set]
  }
}

/** Whether the paragraph view shows each paragraph's source beside it: on unless this browser turned it off. */
export const useSourcesBeside = storedSwitch('portal.sourcesBeside', true)

/** Whether the reviewer's side column (words per translator, comments, history) is open: closed unless she opened it. */
export const useReviewerSidePanel = storedSwitch('portal.reviewerSidePanel', false)
