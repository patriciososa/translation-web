'use client'

import dynamic from 'next/dynamic'
import type { TestMessages } from './test-app'

/** In the browser only, like the translation portal: all it starts from (the link, the time, the language) is there. */
const TestApp = dynamic(() => import('./test-app').then((m) => m.TestApp), {
  ssr: false,
  loading: () => (
    <main className="grid min-h-dvh place-items-center p-6">
      <span aria-hidden="true" className="size-6 animate-spin rounded-full border-2 border-muted/30 border-t-primary" />
    </main>
  ),
})

export function TestRoot({ messages }: { messages: TestMessages }) {
  return <TestApp messages={messages} />
}
