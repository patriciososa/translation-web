import { GA_DIMENSION_DEFAULTS } from './ga-dimensions'

/**
 * Google Analytics custom events. No-ops when NEXT_PUBLIC_GA_MEASUREMENT_ID
 * is unset (development builds), matching the gate on the tag in the layout.
 */
const GA_ENABLED = Boolean(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID)

declare global {
  interface Window {
    dataLayer?: unknown[]
  }
}

/** Google's gtag(): the tag only reads commands queued as an `arguments` object, never as an array. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- declared for its type only
function gtag(..._command: [command: 'event', name: string, params: Record<string, string>]): void {
  window.dataLayer ??= []
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments)
}

export function trackEvent(name: string, params: Record<string, string> = {}): void {
  if (!GA_ENABLED) return
  // The dimension defaults are already set on the tag in the layout, so this
  // spread is only belt-and-braces — except for link_id, which defaults to the
  // event name here (more useful than a bare "none" for events that don't name
  // a specific control). Explicit params always win.
  gtag('event', name, { ...GA_DIMENSION_DEFAULTS, link_id: name, ...params })
}
