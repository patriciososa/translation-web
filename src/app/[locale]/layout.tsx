import type { Metadata, Viewport } from 'next'
import { Inter, Space_Grotesk } from 'next/font/google'
import Script from 'next/script'
import { notFound } from 'next/navigation'
import { hasLocale, NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server'
import { SITE_NAME } from '@/content/site'
import { TrackedAnchor } from '@/components/ui/tracked'
import { GA_DIMENSION_DEFAULTS } from '@/lib/ga-dimensions'
import { gaInitScript } from '@/lib/ga-tag'
import { BASE_URL } from '@/lib/urls'
import { routing } from '@/i18n/routing'
import type { Locale } from '@/i18n/routing'
import '../globals.css'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
})

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-space-grotesk',
})

// Google Analytics loads only when a measurement id is configured, so
// development and preview builds never send traffic.
const GA_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID

// es is es_AR, not es_ES: the paid campaigns target Argentina.
const OG_LOCALES: Record<Locale, string> = {
  en: 'en_US',
  es: 'es_AR',
  fr: 'fr_FR',
}

/**
 * The only message namespaces client components read (header, the quote
 * assistant and its chat, upload errors). Everything else is rendered on the
 * server, so sending the full catalog would put ~20 KB of unused copy — the
 * portal, careers and landing texts included — into every page. A component
 * that becomes a client component must have its namespace added here, or its
 * messages will be missing in the browser.
 */
const CLIENT_NAMESPACES = ['header', 'assistant', 'chat', 'errors'] as const

interface LocaleLayoutProps {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }))
}

export async function generateMetadata({
  params,
}: Pick<LocaleLayoutProps, 'params'>): Promise<Metadata> {
  const { locale } = await params
  if (!hasLocale(routing.locales, locale)) notFound()
  const t = await getTranslations({ locale, namespace: 'metadata' })
  const title = t('title', { companyName: SITE_NAME })
  const description = t('description')

  return {
    metadataBase: new URL(BASE_URL),
    title,
    description,
    openGraph: {
      title,
      description,
      siteName: SITE_NAME,
      type: 'website',
      locale: OG_LOCALES[locale],
    },
    twitter: { card: 'summary', title, description },
    // Search Console ownership of https://translations.bluelab.ar/. Keep it:
    // removing the tag un-verifies the property. (GA verification can't work
    // here — gtag.js is injected client-side, so the server HTML
    // Search Console reads only carries a preload link.)
    verification: { google: 'bnNQHV1LlLvspcu4KrvpBq7HYMgs7xw2TJ86mqJIUXo' },
  }
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ecf0f7' },
    { media: '(prefers-color-scheme: dark)', color: '#04060c' },
  ],
}

export default async function LocaleLayout({ children, params }: LocaleLayoutProps) {
  const { locale } = await params
  if (!hasLocale(routing.locales, locale)) notFound()
  setRequestLocale(locale)
  const [t, messages] = await Promise.all([getTranslations('common'), getMessages()])
  const clientMessages = Object.fromEntries(
    CLIENT_NAMESPACES.map((namespace) => [namespace, messages[namespace]]),
  )

  return (
    <html lang={locale}>
      <body className={`${inter.variable} ${spaceGrotesk.variable} font-sans antialiased`}>
        <NextIntlClientProvider messages={clientMessages}>
          <TrackedAnchor
            href="#main"
            event="skip_to_content_click"
            eventParams={{ link_id: 'skip-to-content', section: 'header' }}
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary focus:shadow-raised"
          >
            {t('skipToContent')}
          </TrackedAnchor>
          {children}
        </NextIntlClientProvider>
      </body>
      {GA_MEASUREMENT_ID ? (
        <>
          {/* Google's own snippet rather than @next/third-parties' component,
              which has no way to pass parameters to `config`: that is the only
              place the tag reads them for its automatic events (page_view,
              scroll…). Before interactive, so `config` is always queued ahead
              of the first trackEvent. */}
          <Script id="ga-init" strategy="beforeInteractive">
            {gaInitScript(GA_MEASUREMENT_ID, GA_DIMENSION_DEFAULTS)}
          </Script>
          <Script
            id="ga-tag"
            src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
          />
        </>
      ) : null}
    </html>
  )
}
