/**
 * Fallback values for the 10 registered GA4 custom dimensions.
 *
 * The layout passes them as parameters of the tag's `config` call, which is
 * what keeps GA's automatic events — page_view, scroll, user_engagement — out
 * of the "(not set)" bucket: those never pass through `trackEvent`, so a
 * per-event default cannot reach them. `gtag('set', …)` does not do it: the tag
 * ignores it for these events, whether it runs before or after `config`
 * (checked on 2026-12-31 against the requests it sends).
 *
 * Kept free of imports so both the server-rendered layout and the client
 * analytics module can read the same list.
 */
export const GA_DIMENSION_DEFAULTS: Record<string, string> = {
  link_id: 'none',
  section: 'other',
  location: 'none',
  action: 'none',
  href: 'none',
  from_locale: 'none',
  to_locale: 'none',
  service_id: 'none',
  faq_id: 'none',
  topic: 'none',
}
