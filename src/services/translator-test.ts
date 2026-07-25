/**
 * What the page of a translator test asks the backend (OpenSpec change
 * add-translator-test-portal). Like the translation portal, everything goes
 * with the link's token as a bearer; it is never in a URL.
 */

import { API_BASE_URL } from './api'

export type TestLocale = 'es' | 'en'

export interface StoredAnswer {
  text: string
  revision: number
  savedAt: number
}
export interface Paragraph {
  id: string
  text: string
  answer: StoredAnswer
}
/** What every screen needs, the refusals to a genuine link included. */
export interface PageInfo {
  locale: TestLocale
  contactEmail: string
  /** Of the candidate's country; null in a preview, and when it is not known. */
  timeZone: string
}
export interface TestInfo extends PageInfo {
  sourceLanguage: string
  targetLanguage: string
  durationMinutes: number
  paragraphCount: number
  words: number
  instructions: string
  accessUntil: number
  notice: { version: string }
  serverNow: number
}
export interface WaitingTest extends TestInfo {
  status: 'pending' | 'opened'
}
export interface RunningTest extends TestInfo {
  status: 'in_progress'
  startedAt: number
  deadlineAt: number
  paragraphs: Paragraph[]
}
export type TestState = WaitingTest | RunningTest
export interface PreviewedTest extends TestInfo {
  status: 'preview'
  paragraphs: Paragraph[]
  nextSteps: string
  /** Working days within which the candidate gets an answer. */
  resultDays: number
}
export interface Receipt extends PageInfo {
  referenceCode: string
  submittedAt: number
  closedBy: 'candidate' | 'time'
  empty: boolean
  nextSteps: string
  /** Working days within which the candidate gets an answer. */
  resultDays: number
  email: string
}
export interface SavedAnswer {
  revision: number
  savedAt: number
  serverNow: number
}
export interface SentAnswer {
  paragraphId: string
  text: string
  revision: number
}
export interface Conflict extends StoredAnswer {
  paragraphId: string
}
export type Signal = { type: 'submit_requested' }

/** The page talks to this, whether a test is real or a preview. */
export interface TestClient {
  readonly preview: boolean
  open(): Promise<TestState>
  state(): Promise<TestState>
  start(noticeVersion: string): Promise<TestState>
  save(paragraphId: string, text: string, revision: number): Promise<SavedAnswer>
  submit(answers: SentAnswer[]): Promise<Receipt>
  signal(signal: Signal): void
}

/** A refusal: the backend's code, which the page words, and what came with it. `status` 0: it was not reached. */
export class TestApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: { receipt?: Receipt; conflicts?: Conflict[]; locale?: TestLocale; contactEmail?: string } = {},
    readonly retryAfterMs: number | null = null,
  ) {
    super(code)
    this.name = 'TestApiError'
  }
  /** Worth trying again as it was: the network, the server, or too many at once. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

export type Link = { kind: 'token' | 'preview'; token: string }
const STORAGE_KEY = 'translator-test-link'

/**
 * The link's token, moved out of the address before anything else runs and kept
 * for this tab only, so that a reload works and two tests in two tabs do not
 * mix. A key of its own: the translation portal keeps its token beside it.
 */
export function takeLink(): Link | null {
  const { hash, pathname, search } = window.location
  const fragment = new URLSearchParams(hash.slice(1))
  for (const kind of ['token', 'preview'] as const) {
    const token = fragment.get(kind)
    if (token === null || token === '') continue
    window.history.replaceState(window.history.state, '', `${pathname}${search}`)
    const link: Link = { kind, token }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(link))
    } catch {
      // Storage blocked: the link works until the page is reloaded.
    }
    return link
  }
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Link | null
    return kept !== null && typeof kept.token === 'string' ? kept : null
  } catch {
    return null
  }
}

async function call<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/api/translator-test${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new TestApiError(0, 'OFFLINE')
  }
  if (response.status === 204) return undefined as T
  const body = (await response.json().catch(() => null)) as (Record<string, unknown> & { code?: string }) | null
  if (!response.ok) {
    const wait = Number(response.headers.get('retry-after'))
    throw new TestApiError(response.status, body?.code ?? 'UNAVAILABLE', (body ?? {}) as TestApiError['details'], Number.isFinite(wait) && wait > 0 ? wait * 1000 : null)
  }
  // Cut short on the way: as good as not answered.
  if (body === null) throw new TestApiError(0, 'OFFLINE')
  return body as T
}

export function linkClient(token: string): TestClient {
  const send = <T>(method: string, path: string, body?: unknown): Promise<T> => call<T>(token, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return {
    preview: false,
    open: () => send('POST', '/session'),
    state: () => send('GET', ''),
    start: (noticeVersion) => send('POST', '/start', { accepted: true, noticeVersion }),
    save: (paragraphId, text, revision) => send('PUT', `/answers/${encodeURIComponent(paragraphId)}`, { text, revision }),
    submit: (answers) => send('POST', '/submit', { answers }),
    // Only a note for the audit: losing one is nothing to tell the candidate.
    signal: (signal) => void send('POST', '/signals', signal).catch(() => undefined),
  }
}

/**
 * The console's preview (design D11): the content is read once, and the test is
 * then acted out here, sending nothing. The clock is the page's own.
 */
export function previewClient(token: string): TestClient {
  let content: PreviewedTest | null = null
  let started: { startedAt: number; deadlineAt: number } | null = null
  const origin = performance.now()
  const now = (): number => (content?.serverNow ?? 0) + performance.now() - origin
  const load = async (): Promise<PreviewedTest> => (content ??= await call<PreviewedTest>(token, '/preview'))
  const state = async (): Promise<TestState> => {
    const test = await load()
    return started === null ? { ...test, status: 'opened', serverNow: now() } : { ...test, ...started, status: 'in_progress', serverNow: now() }
  }
  return {
    preview: true,
    open: state,
    state,
    async start() {
      const { durationMinutes } = await load()
      started ??= { startedAt: now(), deadlineAt: now() + durationMinutes * 60_000 }
      return await state()
    },
    save: async (_id, _text, revision) => ({ revision: revision + 1, savedAt: now(), serverNow: now() }),
    async submit(answers) {
      const { locale, contactEmail, timeZone, nextSteps, resultDays } = await load()
      return {
        locale, contactEmail, timeZone, nextSteps, resultDays, referenceCode: 'BT-XXXXXXXX', submittedAt: now(), email: 'c••••@example.org',
        closedBy: started !== null && now() >= started.deadlineAt ? 'time' : 'candidate', empty: answers.every((answer) => answer.text.trim() === ''),
      }
    },
    signal() {},
  }
}
