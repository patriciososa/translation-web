import { io } from 'socket.io-client'
import type { PerformanceReport } from '@/types/portal-performance'
import type { Socket } from 'socket.io-client'
import { API_BASE_URL } from './api'
import type {
  CommentEventKind,
  PortalAuditEntry,
  PortalComment,
  PortalParagraph,
  PortalProgress,
  PortalSnapshot,
} from '@/types/portal'
import type {
  ActivityEntry,
  AiEventHandlers,
  DeliveryStatus,
  GlossaryEntry,
  GlossaryTerm,
  JobView,
  SegmentHistory,
  SetupView,
  SourceView,
  BuildView,
  FinalPdfSettings,
  Emphasis,
  StretchEstimate,
  PersonRef,
  TermView,
  TranslatorWords,
  WorkspaceView,
} from '@/types/portal-ai'

/**
 * Translation status portal: the link token, the REST calls and the live
 * /portal socket. Components never touch fetch or the socket directly.
 *
 * The token arrives in the link's fragment, `/portal#token=…`. A fragment is
 * the one part of a URL the browser keeps to itself: it is in no request, so
 * the link secret reaches neither this server nor its access log. Links issued
 * before 2026-11-10 carry it as `?token=` instead — those did land in the log
 * — and keep working until they expire.
 *
 * Either way it is moved into sessionStorage and stripped from the address bar
 * before anything else runs, so it never reaches the browser history entry, a
 * bookmark, a screenshot or a Referer. sessionStorage is per tab: an operator
 * can hold the client, translator and reviewer links in three tabs side by
 * side.
 */
const STORAGE_KEY = 'portal-token'

export function takeToken(): string | null {
  const url = new URL(window.location.href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const fromUrl = fragment.get('token') || url.searchParams.get('token')
  if (fromUrl !== null && fromUrl !== '') {
    try {
      sessionStorage.setItem(STORAGE_KEY, fromUrl)
    } catch {
      // Storage blocked (private mode on some browsers): the token still works
      // for this page view, it just will not survive a reload.
    }
    url.searchParams.delete('token')
    fragment.delete('token')
    const hash = fragment.toString()
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${hash === '' ? '' : `#${hash}`}`,
    )
    return fromUrl
  }
  try {
    return sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function forgetToken(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing stored, nothing to forget.
  }
}

/** A failed call, with the backend's status and its user-facing message. */
export class PortalApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The rest of the error body: for a segment another translator has, `{reason: 'held'|'owned', holder|owner: {alias}}`. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'PortalApiError'
  }
}

/**
 * A request that never reached the backend (status 0), or that the proxy answered for it while it was down or
 * restarting (502/503/504 with no backend wording): there is nothing of the backend's to show, only that the server
 * could not be reached, in the viewer's language. The backend's own 502/503 refusals carry their message and are not this.
 */
export function connectionFailed(error: unknown): boolean {
  if (!(error instanceof PortalApiError)) return false
  return error.status === 0 || ((error.status === 502 || error.status === 503 || error.status === 504) && error.message === `Error ${error.status}`)
}

/** Who has the segment a 409 refused, when it is another translator (change add-parallel-translators). */
export function takenBy(error: unknown): { reason: 'held' | 'owned'; alias: string } | null {
  if (!(error instanceof PortalApiError) || error.status !== 409) return null
  const reason = error.details['reason']
  const who = (reason === 'held' ? error.details['holder'] : reason === 'owned' ? error.details['owner'] : null) as { alias?: unknown } | null
  return (reason === 'held' || reason === 'owned') && typeof who?.alias === 'string' ? { reason, alias: who.alias } : null
}

/** Which paragraph holds which source segment; translator and reviewer links also get its sender and glossary entries. */
export interface PortalLink {
  paragraphIndex: number
  segmentId: string
  sentBy?: string | null
  terms?: string[]
  /** The segment's page and text, for translator and reviewer links (change show-source-beside-and-check-corrections). */
  source?: { page: number; text: string } | null
}

/** The kinds of work a segment can wait for, as the backend names them; `null`: marked as being generated, task unknown. */
export type QueuedTask = 'draft' | 'note' | 'refine' | 'judge' | 'judge-followup' | null
const QUEUED_TASKS: ReadonlyArray<Exclude<QueuedTask, null>> = ['draft', 'note', 'refine', 'judge', 'judge-followup']

/**
 * A 409 for work asked on a segment that has other work queued (change clarify-queued-segment-requests):
 * the number the workspace shows and what it waits for, for the portal to word. Null for any other error.
 */
export function queuedRefusal(error: unknown): { order: number; task: QueuedTask } | null {
  if (!(error instanceof PortalApiError) || error.status !== 409 || error.details['reason'] !== 'queued') return null
  const order = error.details['order']
  const task = error.details['task']
  if (typeof order !== 'number') return null
  return { order, task: typeof task === 'string' && (QUEUED_TASKS as readonly string[]).includes(task) ? (task as QueuedTask) : null }
}

export class PortalClient {
  constructor(
    private readonly token: string,
    /** The link stopped working: any call answered 401. The page leaves the document, live connection or not. */
    private readonly onInvalid: () => void = () => undefined,
  ) {}

  private refused(status: number, message = `Error ${status}`, details: Record<string, unknown> = {}): PortalApiError {
    if (status === 401) this.onInvalid()
    return new PortalApiError(status, message, details)
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw new PortalApiError(0, 'The server could not be reached.')
    }
    const body = (await response.json().catch(() => ({}))) as { error?: string } & Record<string, unknown>
    if (!response.ok) {
      const { error, ...details } = body
      throw this.refused(response.status, error, details)
    }
    return body as T
  }

  snapshot(): Promise<PortalSnapshot> {
    return this.call('/api/portal/me')
  }

  setParagraphState(
    documentId: string,
    index: number,
    change: { reviewed: boolean },
  ): Promise<{ paragraph: PortalParagraph; progress: PortalProgress }> {
    return this.call(`/api/portal/documents/${documentId}/paragraphs/${index}`, {
      method: 'PATCH',
      body: JSON.stringify(change),
    })
  }

  async createComment(
    documentId: string,
    input: { paragraphIndex: number; start: number; end: number; quote: string; text: string },
  ): Promise<PortalComment> {
    const { comment } = await this.call<{ comment: PortalComment }>(`/api/portal/documents/${documentId}/comments`, {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return comment
  }

  async editComment(documentId: string, commentId: string, text: string): Promise<PortalComment> {
    const { comment } = await this.call<{ comment: PortalComment }>(
      `/api/portal/documents/${documentId}/comments/${commentId}`,
      { method: 'PATCH', body: JSON.stringify({ text }) },
    )
    return comment
  }

  async resolveComment(documentId: string, commentId: string, resolution: string): Promise<PortalComment> {
    const { comment } = await this.call<{ comment: PortalComment }>(
      `/api/portal/documents/${documentId}/comments/${commentId}/resolve`,
      { method: 'POST', body: JSON.stringify(resolution.trim() === '' ? {} : { resolution }) },
    )
    return comment
  }

  async reopenComment(documentId: string, commentId: string): Promise<PortalComment> {
    const { comment } = await this.call<{ comment: PortalComment }>(
      `/api/portal/documents/${documentId}/comments/${commentId}/reopen`,
      { method: 'POST', body: '{}' },
    )
    return comment
  }

  async deleteComment(documentId: string, commentId: string): Promise<void> {
    await this.call(`/api/portal/documents/${documentId}/comments/${commentId}`, { method: 'DELETE' })
  }

  audit(documentId: string, before: number | null): Promise<{ entries: PortalAuditEntry[]; next: number | null }> {
    const query = before === null ? '' : `?before=${before}`
    return this.call(`/api/portal/documents/${documentId}/audit${query}`)
  }

  // ------------------------------------------------------------------------
  // AI translation. Translator only, except `links` and `sourceSegment`, which
  // the reviewer also reads, and the client for the paragraphs in the Google Doc. Every call names the link's own document; the
  // backend answers 404 for any other.

  private post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.call(path, { method: 'POST', body: JSON.stringify(body) })
  }

  private send<T>(method: 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    return this.call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  }

  private source(documentId: string): string {
    return `/api/portal/documents/${documentId}/source`
  }

  private translation(documentId: string): string {
    return `/api/portal/documents/${documentId}/translation`
  }

  // -- final PDF (translator and operator; client and reviewer links get 403)

  private finalPdf(documentId: string): string {
    return `/api/portal/documents/${documentId}/final-pdf`
  }

  /** This translator's own performance report; null when none is published, or on a backend from before it. */
  async performance(documentId: string): Promise<PerformanceReport | null> {
    try {
      return (await this.call<{ report: PerformanceReport | null }>(`/api/portal/documents/${documentId}/performance`)).report
    } catch (error) {
      if (error instanceof PortalApiError && error.status === 404) return null
      throw error
    }
  }

  async builds(documentId: string): Promise<BuildView[]> {
    return (await this.call<{ builds: BuildView[] }>(`${this.finalPdf(documentId)}/builds`)).builds
  }

  async startBuild(documentId: string): Promise<BuildView> {
    return (await this.post<{ build: BuildView }>(`${this.finalPdf(documentId)}/builds`)).build
  }

  async finalPdfSettings(documentId: string): Promise<FinalPdfSettings> {
    return (await this.call<{ settings: FinalPdfSettings }>(`${this.finalPdf(documentId)}/settings`)).settings
  }

  async setRunningHeads(documentId: string, runningHeads: Record<string, string>): Promise<FinalPdfSettings> {
    return (await this.send<{ settings: FinalPdfSettings }>('PUT', `${this.finalPdf(documentId)}/settings/running-heads`, { runningHeads })).settings
  }

  /** A finished build's PDF, fetched with the link token in a header (never in an address) and handed over as a file. */
  async buildPdf(documentId: string, buildId: string): Promise<Blob> {
    let response: Response
    try {
      response = await fetch(`${API_BASE_URL}${this.finalPdf(documentId)}/builds/${buildId}/pdf`, {
        headers: { authorization: `Bearer ${this.token}` },
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw new PortalApiError(0, 'The server could not be reached.')
    }
    if (!response.ok) throw this.refused(response.status)
    return await response.blob()
  }

  // -- source review

  async sourceView(documentId: string): Promise<SourceView> {
    return (await this.call<{ source: SourceView }>(this.source(documentId))).source
  }

  async editSourceSegment(
    documentId: string,
    segmentId: string,
    change: { text?: string; kind?: string; level?: number | null; excluded?: boolean; spans?: Emphasis[] },
  ): Promise<SourceView> {
    return (await this.send<{ source: SourceView }>('PATCH', `${this.source(documentId)}/segments/${segmentId}`, change)).source
  }

  async sourceSegmentAction(
    documentId: string,
    segmentId: string,
    action: 'merge' | 'split' | 'clear-flags',
    body: { position?: number } = {},
  ): Promise<SourceView> {
    return (await this.post<{ source: SourceView }>(`${this.source(documentId)}/segments/${segmentId}/${action}`, body)).source
  }

  /** What preparing the pages up to `to` would read and cost; nothing is started. `from` only for the first stretch. */
  async estimateStretch(documentId: string, range: { from?: number; to: number }): Promise<StretchEstimate> {
    const query = new URLSearchParams({ to: String(range.to), ...(range.from === undefined ? {} : { from: String(range.from) }) })
    return (await this.call<{ estimate: StretchEstimate }>(`${this.source(documentId)}/stretches/estimate?${query.toString()}`)).estimate
  }

  /** Starts the next stretch: its pages are extracted, then reviewed and confirmed on their own. */
  async startStretch(documentId: string, range: { from?: number; to: number }): Promise<SourceView> {
    return (await this.post<{ source: SourceView }>(`${this.source(documentId)}/stretches`, range)).source
  }

  async confirmSource(documentId: string): Promise<SourceView> {
    return (await this.post<{ source: SourceView }>(`${this.source(documentId)}/confirm`)).source
  }

  /**
   * The source PDF as an object URL, for the browser's own viewer. Fetched
   * with the link token in a header — an iframe pointed at the endpoint could
   * not send one, and the token must stay out of every URL. The caller revokes
   * the URL when it is done with it.
   */
  async sourcePdfUrl(documentId: string): Promise<string> {
    let response: Response
    try {
      response = await fetch(`${API_BASE_URL}${this.source(documentId)}/pdf`, {
        headers: { authorization: `Bearer ${this.token}` },
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw new PortalApiError(0, 'The server could not be reached.')
    }
    if (!response.ok) throw this.refused(response.status)
    return URL.createObjectURL(await response.blob())
  }

  async sourceSegment(documentId: string, segmentId: string): Promise<{ id: string; page: number; kind: string; text: string }> {
    return (await this.call<{ segment: { id: string; page: number; kind: string; text: string } }>(`${this.source(documentId)}/segments/${segmentId}`)).segment
  }

  /**
   * Each linked paragraph's segment; translator and reviewer links also get who sent it, the glossary entries it
   * uses (`terms`, ids into `glossary`; change show-glossary-terms-to-reviewer) and its source (`source`; change
   * show-source-beside-and-check-corrections). An older backend sends none of them.
   */
  async links(documentId: string): Promise<{ links: PortalLink[]; glossary: GlossaryTerm[] }> {
    const body = await this.call<{ links: PortalLink[]; glossary?: GlossaryTerm[] }>(`${this.translation(documentId)}/links`)
    return { links: body.links, glossary: body.glossary ?? [] }
  }

  /** Each translator's credited words (reviewer link only): aliases and figures. */
  async translatorWords(documentId: string): Promise<TranslatorWords[]> {
    return (await this.call<{ translators: TranslatorWords[] }>(`${this.translation(documentId)}/translators/words`)).translators
  }

  /** Takes or renews the claim of a segment open on this screen; 409 with who has it otherwise. */
  async claim(documentId: string, segmentId: string): Promise<{ claim: PersonRef }> {
    return await this.post<{ claim: PersonRef }>(`${this.translation(documentId)}/segments/${segmentId}/claim`)
  }

  /** Releases this translator's claim of a segment. */
  async releaseClaim(documentId: string, segmentId: string): Promise<void> {
    await this.send('DELETE', `${this.translation(documentId)}/segments/${segmentId}/claim`)
  }

  /**
   * Releases the claim as the page goes away: `keepalive` lets the request outlive the page. Best effort; the
   * disconnect grace and the idle limit release it anyway.
   */
  releaseClaimOnExit(documentId: string, segmentId: string): void {
    void fetch(`${API_BASE_URL}${this.translation(documentId)}/segments/${segmentId}/claim`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${this.token}` },
      keepalive: true,
      referrerPolicy: 'no-referrer',
    }).catch(() => undefined)
  }

  /** The reviewer's correction of a delivered paragraph (reviewer link only): the text it starts from. */
  async correctionText(documentId: string, paragraphIndex: number): Promise<{ paragraphIndex: number; segmentId: string; text: string; spans: Emphasis[] }> {
    return (await this.call<{ correction: { paragraphIndex: number; segmentId: string; text: string; spans: Emphasis[] } }>(`${this.translation(documentId)}/paragraphs/${paragraphIndex}/correction`)).correction
  }

  /** Saves the reviewer's correction: it replaces the paragraph in the Google Doc. */
  async correctParagraph(documentId: string, paragraphIndex: number, text: string, spans: Emphasis[]): Promise<{ segmentId: string; changed: boolean }> {
    return (await this.post<{ correction: { segmentId: string; changed: boolean } }>(`${this.translation(documentId)}/paragraphs/${paragraphIndex}/correction`, { text, spans })).correction
  }

  // -- settings, analysis, glossary, complex marks

  async setup(documentId: string): Promise<SetupView> {
    return (await this.call<{ translation: SetupView }>(`${this.translation(documentId)}/settings`)).translation
  }

  async putSettings(documentId: string, settings: Record<string, unknown>): Promise<SetupView> {
    return (await this.send<{ translation: SetupView }>('PUT', `${this.translation(documentId)}/settings`, settings)).translation
  }

  async reanalyse(documentId: string): Promise<SetupView> {
    return (await this.post<{ translation: SetupView }>(`${this.translation(documentId)}/analysis`)).translation
  }

  async editAnalysis(documentId: string, change: Record<string, unknown>): Promise<SetupView> {
    return (await this.send<{ translation: SetupView }>('PATCH', `${this.translation(documentId)}/analysis`, change)).translation
  }

  /** Confirms the glossary before the first draft; the work session can start afterwards. */
  async confirmGlossary(documentId: string): Promise<SetupView> {
    return (await this.post<{ translation: SetupView }>(`${this.translation(documentId)}/glossary/confirm`)).translation
  }

  async saveGlossaryEntry(documentId: string, entryId: string | null, entry: Partial<GlossaryEntry>): Promise<SetupView> {
    const base = `${this.translation(documentId)}/glossary`
    const answer =
      entryId === null
        ? await this.post<{ translation: SetupView }>(base, entry)
        : await this.send<{ translation: SetupView }>('PATCH', `${base}/${entryId}`, entry)
    return answer.translation
  }

  async removeGlossaryEntry(documentId: string, entryId: string): Promise<SetupView> {
    return (await this.send<{ translation: SetupView }>('DELETE', `${this.translation(documentId)}/glossary/${entryId}`)).translation
  }

  async setComplex(documentId: string, segmentId: string, complex: boolean, reason?: string): Promise<void> {
    const path = `${this.translation(documentId)}/complex/${segmentId}`
    await (complex ? this.send('PUT', path, reason === undefined || reason === '' ? {} : { reason }) : this.send('DELETE', path))
  }

  // -- workspace

  async workspace(documentId: string): Promise<WorkspaceView> {
    return (await this.call<{ workspace: WorkspaceView }>(`${this.translation(documentId)}/workspace`)).workspace
  }

  /** Opens the work session: the first batch is generated when nothing is ready. */
  async openSession(documentId: string): Promise<WorkspaceView> {
    return (await this.post<{ workspace: WorkspaceView }>(`${this.translation(documentId)}/session`)).workspace
  }

  history(documentId: string, segmentId: string): Promise<SegmentHistory> {
    return this.call(`${this.translation(documentId)}/segments/${segmentId}/history`)
  }

  activity(documentId: string, before: number | null): Promise<{ entries: ActivityEntry[]; next: number | null }> {
    return this.call(`${this.translation(documentId)}/activity${before === null ? '' : `?before=${before}`}`)
  }

  async seen(documentId: string, segmentId: string): Promise<void> {
    await this.post(`${this.translation(documentId)}/segments/${segmentId}/seen`)
  }

  async saveEdit(documentId: string, segmentId: string, text: string, spans?: Emphasis[]): Promise<void> {
    await this.send('PUT', `${this.translation(documentId)}/segments/${segmentId}/edit`, { text, ...(spans === undefined ? {} : { spans }) })
  }

  async discardEdit(documentId: string, segmentId: string): Promise<void> {
    await this.send('DELETE', `${this.translation(documentId)}/segments/${segmentId}/edit`)
  }

  accept(
    documentId: string,
    segmentId: string,
    body: { text?: string; spans?: Emphasis[]; confirmReplace?: boolean },
  ): Promise<{ status: string; dueAt: number | null }> {
    return this.post(`${this.translation(documentId)}/segments/${segmentId}/accept`, body)
  }

  async segmentAction(documentId: string, segmentId: string, action: 'undo' | 'refine' | 'judge'): Promise<void> {
    await this.post(`${this.translation(documentId)}/segments/${segmentId}/${action}`)
  }

  async regenerate(documentId: string, segmentId: string, body: { note?: string; reinforce?: boolean; commentId?: string; findingId?: string; findingIds?: string[] }): Promise<void> {
    await this.post(`${this.translation(documentId)}/segments/${segmentId}/regenerate`, body)
  }

  async generate(documentId: string, segmentIds: string[]): Promise<JobView> {
    return (await this.post<{ job: JobView }>(`${this.translation(documentId)}/generate`, { segmentIds })).job
  }

  async cancelJob(documentId: string): Promise<void> {
    await this.send('DELETE', `${this.translation(documentId)}/run`)
  }

  // -- terminology

  terms(documentId: string): Promise<{ terms: TermView[]; pendingSuggestions: number }> {
    return this.call(`${this.translation(documentId)}/terms`)
  }

  async termAction(documentId: string, termId: string, action: 'dismiss' | 'suggestion/accept' | 'suggestion/reject', target?: string): Promise<void> {
    await this.post(`${this.translation(documentId)}/terms/${encodeURIComponent(termId)}/${action}`, target === undefined ? {} : { target })
  }

  async applySuggestion(documentId: string, segmentId: string, confirm: boolean): Promise<void> {
    await this.post(`${this.translation(documentId)}/segments/${segmentId}/suggestion/apply`, { confirm })
  }

  async dismissSuggestion(documentId: string, segmentId: string): Promise<void> {
    await this.send('DELETE', `${this.translation(documentId)}/segments/${segmentId}/suggestion`)
  }

  async applyAllSuggestions(documentId: string, confirm: boolean): Promise<void> {
    await this.post(`${this.translation(documentId)}/suggestions/apply`, { confirm })
  }

  async dismissInconsistency(documentId: string, sentence: string): Promise<void> {
    await this.post(`${this.translation(documentId)}/consistency/dismiss`, { sentence })
  }

  // -- delivery

  private async delivery(documentId: string, action: string, body: unknown): Promise<DeliveryStatus> {
    return (await this.post<{ delivery: DeliveryStatus }>(`${this.translation(documentId)}/delivery/${action}`, body)).delivery
  }

  skip(documentId: string, segmentIds: string[]): Promise<DeliveryStatus> {
    return this.delivery(documentId, 'skip', { segmentIds })
  }

  unskip(documentId: string, segmentId: string): Promise<DeliveryStatus> {
    return this.delivery(documentId, 'unskip', { segmentId })
  }

  resumeDelivery(documentId: string): Promise<DeliveryStatus> {
    return this.delivery(documentId, 'resume', {})
  }

  /** Shows a segment's paragraph to the client or hides it; delivery is unchanged. */
  async setClientVisibility(documentId: string, segmentId: string, visible: boolean): Promise<boolean> {
    return (await this.send<{ clientVisible: boolean }>('PUT', `${this.translation(documentId)}/segments/${segmentId}/client-visibility`, { visible })).clientVisible
  }
}

export interface PortalEventHandlers extends Partial<AiEventHandlers> {
  onParagraphs: (payload: {
    paragraphs: PortalParagraph[]
    paragraphCount: number
    progress: PortalProgress
    lastSyncedAt: number
  }) => void
  onDocument: (payload: { title: string; progress: PortalProgress }) => void
  onParagraphState: (payload: { paragraph: PortalParagraph; progress: PortalProgress }) => void
  onComment: (payload: { kind: CommentEventKind; comment: PortalComment }) => void
  onAnchors: (payload: { comments: PortalComment[] }) => void
  onSyncError: (payload: { lastSyncedAt: number }) => void
  onRevoked: () => void
  /** Connected (again): the caller refetches the snapshot to catch up. */
  onConnected: () => void
  /** Live-link state for the header indicator. */
  onStatus: (status: LiveStatus) => void
}

/**
 * connected: updates are flowing. connecting: opening or recovering after a
 * drop. offline: the browser has no network, or several attempts in a row
 * failed — Socket.IO keeps retrying, and the first success flips it back.
 */
export type LiveStatus = 'connected' | 'connecting' | 'offline'

/** Consecutive failed attempts after which the link counts as offline. */
const OFFLINE_AFTER_FAILURES = 3

/**
 * Listen-only socket on /portal. The token goes in the handshake auth payload,
 * never in the URL; the server picks the document room from it.
 */
export function connectPortal(token: string, handlers: PortalEventHandlers): () => void {
  const socket: Socket = io(`${API_BASE_URL}/portal`, {
    auth: { token },
    transports: ['websocket', 'polling'],
  })
  let failures = 0
  const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
  const report = () => handlers.onStatus(browserOffline() || failures >= OFFLINE_AFTER_FAILURES ? 'offline' : 'connecting')
  handlers.onStatus(browserOffline() ? 'offline' : 'connecting')

  socket.on('connect', () => {
    failures = 0
    handlers.onStatus('connected')
    handlers.onConnected()
  })
  socket.on('disconnect', report)
  socket.on('connect_error', () => {
    failures++
    report()
  })
  const onOffline = () => handlers.onStatus('offline')
  const onOnline = () => {
    failures = 0
    if (socket.connected) handlers.onStatus('connected')
    else {
      handlers.onStatus('connecting')
      socket.connect()
    }
  }
  window.addEventListener('offline', onOffline)
  window.addEventListener('online', onOnline)
  socket.on('portal:paragraphs', handlers.onParagraphs)
  socket.on('portal:document', handlers.onDocument)
  socket.on('portal:paragraph-state', handlers.onParagraphState)
  socket.on('portal:comment', handlers.onComment)
  socket.on('portal:anchors', handlers.onAnchors)
  socket.on('portal:sync-error', handlers.onSyncError)
  socket.on('portal:revoked', handlers.onRevoked)
  // AI translation notices: only a translator's socket is ever sent any.
  socket.on('portal:ai-segment', (payload) => handlers.onAiSegment?.(payload))
  socket.on('portal:ai-job', (payload) => handlers.onAiJob?.(payload))
  socket.on('portal:ai-document', (payload) => handlers.onAiDocument?.(payload))
  socket.on('portal:ai-claim', (payload) => handlers.onAiClaim?.(payload))
  socket.on('portal:ai-my-words', (payload) => handlers.onAiMyWords?.(payload))
  return () => {
    window.removeEventListener('offline', onOffline)
    window.removeEventListener('online', onOnline)
    socket.removeAllListeners()
    socket.disconnect()
  }
}
