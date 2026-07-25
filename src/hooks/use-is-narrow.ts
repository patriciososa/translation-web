'use client'

import { useSyncExternalStore } from 'react'

/** Below Tailwind's `lg` breakpoint (1024 px): the width the workspace lays out for a phone. */
const NARROW_QUERY = '(max-width: 1023.98px)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** Whether the screen is below `lg` right now; for code outside rendering, such as an effect. */
export function isNarrowNow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches
}

/**
 * Whether the screen is below `lg`. False on the server and on the first
 * paint, so the markup hydrates as rendered; it follows the width from then on.
 */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(subscribe, isNarrowNow, () => false)
}
