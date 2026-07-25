'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import type { PortalClient } from '@/services/portal'
import type { GlossaryEntry, SegmentView, SetupView, TermView } from '@/types/portal-ai'
import { AuditLine, ConfirmChange, DoubtLine, RowSkeleton, ToolButton, useFindingText, useReasonText } from './pieces'
import { DiffText, diffWords } from './text'

/**
 * Terminology (translator only): terms rendered in two ways, suggested
 * glossary entries, the glossary itself, and — after a glossary change — the
 * accepted or delivered segments it would alter, each with its suggested text.
 * Nothing here interrupts the translator's flow: it is answered now or later.
 */
export function TerminologyPanel({
  client,
  documentId,
  segments,
  version,
  onJump,
  onChanged,
  onError,
}: {
  client: PortalClient
  documentId: string
  segments: SegmentView[]
  /** Bumped by live events, so the panel reloads. */
  version: number
  onJump: (segmentId: string) => void
  onChanged: () => void
  onError: (error: unknown) => void
}) {
  const t = useTranslations('portal.ai')
  const reasonText = useReasonText()
  const findingText = useFindingText()
  const format = useFormatter()
  const [terms, setTerms] = useState<TermView[] | null>(null)
  const [setup, setSetup] = useState<SetupView | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string | null; source: string; target: string; required: boolean } | null>(null)
  const [suggestionTarget, setSuggestionTarget] = useState<Record<string, string>>({})
  const [confirmAll, setConfirmAll] = useState(false)

  const load = useCallback(async () => {
    try {
      const [list, view] = await Promise.all([client.terms(documentId), client.setup(documentId)])
      setTerms(list.terms)
      setSetup(view)
    } catch (error) {
      onError(error)
    }
  }, [client, documentId, onError])

  useEffect(() => {
    let current = true
    Promise.all([client.terms(documentId), client.setup(documentId)])
      .then(([list, view]) => {
        if (!current) return
        setTerms(list.terms)
        setSetup(view)
      })
      .catch(onError)
    return () => {
      current = false
    }
  }, [client, documentId, onError, version])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      await load()
      onChanged()
    } catch (error) {
      onError(error)
    } finally {
      setBusy(false)
    }
  }

  if (terms === null || setup === null) return <RowSkeleton rows={5} label={t('loadingTerminology')} />

  const drift = terms.filter((term) => term.drift)
  const suggestions = terms.filter((term) => term.suggestion?.status === 'pending')
  const affected = segments.filter((segment) => segment.suggestion !== null)
  const delivered = affected.filter((segment) => segment.delivery.state === 'delivered' || segment.delivery.state === 'in-document')
  const regenerated = segments.filter((segment) => segment.updated !== null && (segment.updated.reason ?? '').startsWith('glossary change'))
  // Alphabetical by the original term, for reading only: the stored order is left as it is.
  const glossary = [...setup.glossary].sort((a, b) => a.source.localeCompare(b.source, undefined, { sensitivity: 'base', numeric: true }))

  return (
    <div className="space-y-5 p-1 text-sm">
      <section>
        <h3 className="mb-2 font-semibold text-foreground">{t('driftTitle', { count: drift.length })}</h3>
        {drift.length === 0 ? (
          <p className="text-muted">{t('noDrift')}</p>
        ) : (
          <ul className="space-y-2">
            {drift.map((term) => (
              <li key={term.id} className="rounded-md border border-warning/40 bg-warning/10 p-2">
                <p className="font-semibold text-foreground">{term.source}</p>
                <ul className="mt-1 space-y-0.5 text-foreground-secondary">
                  {term.renderings.map((rendering) => (
                    <li key={rendering.target}>
                      “{rendering.target}” —{' '}
                      {rendering.segmentIds.map((id) => (
                        <button key={id} type="button" onClick={() => onJump(id)} className="mr-1 cursor-pointer text-primary underline underline-offset-2">
                          {id}
                        </button>
                      ))}
                    </li>
                  ))}
                </ul>
                <button type="button" disabled={busy} onClick={() => void run(() => client.termAction(documentId, term.id, 'dismiss'))} className="mt-1 cursor-pointer text-xs text-muted underline underline-offset-2">
                  {t('variationIntended')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 font-semibold text-foreground">{t('suggestionsTitle', { count: suggestions.length })}</h3>
        {suggestions.length === 0 ? (
          <p className="text-muted">{t('noSuggestions')}</p>
        ) : (
          <ul className="space-y-2">
            {suggestions.map((term) => {
              const suggestion = term.suggestion!
              const value = suggestionTarget[term.id] ?? suggestion.target
              return (
                <li key={term.id} className="rounded-md border border-border p-2">
                  <p className="text-foreground">
                    <span className="font-semibold">{term.source}</span> → {suggestion.kind === 'correction' && <del className="text-muted">{suggestion.replaced}</del>}{' '}
                    <span className="font-semibold">{suggestion.target}</span>
                  </p>
                  {/* What triggered it: every suggestion says where it comes from. */}
                  <p className="text-xs text-foreground-secondary">
                    {suggestion.kind === 'correction'
                      ? t('suggestionFromEdit', { segment: suggestion.fromSegmentId, replaced: suggestion.replaced ?? '', by: suggestion.target })
                      : t('suggestionFromDraft', { segment: suggestion.fromSegmentId, count: suggestion.segments })}{' '}
                    <button type="button" onClick={() => onJump(suggestion.fromSegmentId)} className="cursor-pointer text-primary underline underline-offset-2">
                      {suggestion.fromSegmentId}
                    </button>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      aria-label={t('translationOf', { term: term.source })}
                      value={value}
                      onChange={(event) => setSuggestionTarget((current) => ({ ...current, [term.id]: event.target.value }))}
                      className="min-h-9 flex-1 rounded-md border border-border-strong bg-surface px-2 text-sm"
                    />
                    <ToolButton primary disabled={busy || value.trim() === ''} onClick={() => void run(() => client.termAction(documentId, term.id, 'suggestion/accept', value.trim()))}>
                      {value.trim() === suggestion.target ? t('acceptSuggestion') : t('editAndAccept')}
                    </ToolButton>
                    <ToolButton disabled={busy} onClick={() => void run(() => client.termAction(documentId, term.id, 'suggestion/reject'))}>
                      {t('rejectSuggestion')}
                    </ToolButton>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {(affected.length > 0 || regenerated.length > 0) && (
        <section>
          <h3 className="mb-2 font-semibold text-foreground">{t('affectedTitle')}</h3>
          {regenerated.length > 0 && (
            <p className="mb-2 text-foreground-secondary">
              {t('regeneratedAfterChange', { count: regenerated.length })}{' '}
              {regenerated.map((segment) => (
                <button key={segment.id} type="button" onClick={() => onJump(segment.id)} className="mr-1 cursor-pointer text-primary underline underline-offset-2">
                  {segment.id}
                </button>
              ))}
            </p>
          )}
          <ul className="space-y-2">
            {affected.map((segment) => (
              <li key={segment.id} className="rounded-md border border-accent/40 bg-accent-soft p-2">
                <p className="text-xs font-semibold text-foreground">
                  <button type="button" onClick={() => onJump(segment.id)} className="cursor-pointer text-primary underline underline-offset-2">
                    {segment.id}
                  </button>{' '}
                  · {t(`status.${segment.status}`)} · {reasonText(segment.suggestion!.reason)}
                </p>
                {segment.suggestion!.kind === 'substitution' ? (
                  <DiffText parts={diffWords(segment.accepted?.text ?? '', segment.suggestion!.text)} className="mt-1 text-foreground-secondary" />
                ) : (
                  <p className="mt-1 text-foreground-secondary">{t('suggestionRegenerate', { instruction: findingText.note(segment.suggestion!.text) })}</p>
                )}
                <p className="mt-1 text-xs text-muted">{t('applyInSegment')}</p>
              </li>
            ))}
          </ul>
          {affected.length > 1 && (
            <div className="mt-2">
              <ToolButton disabled={busy} onClick={() => (delivered.length > 0 ? setConfirmAll(true) : void run(() => client.applyAllSuggestions(documentId, false)))}>
                {t('applyAll', { count: affected.length })}
              </ToolButton>
            </div>
          )}
        </section>
      )}

      <section>
        <h3 className="mb-2 font-semibold text-foreground">{t('glossaryTitle', { count: setup.glossary.length })}</h3>
        {setup.needsGlossaryConfirmation === true && <AuditLine audit={setup.glossaryAudit ?? null} />}
        {setup.glossaryConfirmation != null && (
          <p className="mb-2 text-xs text-muted">
            {t('glossaryConfirm.confirmedBy', { alias: setup.glossaryConfirmation.byAlias, date: format.dateTime(setup.glossaryConfirmation.at, { dateStyle: 'medium', timeStyle: 'short' }) })}
          </p>
        )}
        <ul className="divide-y divide-border rounded-md border border-border">
          {glossary.map((entry: GlossaryEntry) =>
            editing?.id === entry.id ? null : (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2 px-2 py-1.5">
                <span className="font-semibold text-foreground">{entry.source}</span>
                <span className="text-foreground-secondary">→ {entry.target}</span>
                {entry.required && <span className="rounded-full bg-primary-soft px-2 text-xs font-semibold text-primary">{t('required')}</span>}
                {setup.needsGlossaryConfirmation === true && <DoubtLine doubt={setup.glossaryAudit?.doubts.find((doubt) => doubt.entryId === entry.id) ?? null} />}
                <span className="text-xs text-muted">{t(`glossaryOrigin.${entry.origin}`)}</span>
                <span className="flex-1" />
                <button type="button" onClick={() => setEditing({ id: entry.id, source: entry.source, target: entry.target, required: entry.required })} className="cursor-pointer text-xs text-primary underline underline-offset-2">
                  {t('editEntry')}
                </button>
              </li>
            ),
          )}
          {setup.glossary.length === 0 && <li className="px-2 py-2 text-muted">{t('glossaryEmpty')}</li>}
        </ul>
        {editing === null ? (
          <button type="button" onClick={() => setEditing({ id: null, source: '', target: '', required: false })} className="mt-2 cursor-pointer text-xs text-primary underline underline-offset-2">
            {t('addEntry')}
          </button>
        ) : (
          <form
            className="mt-2 space-y-2 rounded-md border border-border p-2"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                await client.saveGlossaryEntry(documentId, editing.id, { source: editing.source, target: editing.target, required: editing.required })
                setEditing(null)
              })
            }}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted">
                {t('term')}
                <input required value={editing.source} onChange={(event) => setEditing({ ...editing, source: event.target.value })} className="mt-1 block min-h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm font-normal text-foreground" />
              </label>
              <label className="text-xs font-semibold text-muted">
                {t('translation')}
                <input required value={editing.target} onChange={(event) => setEditing({ ...editing, target: event.target.value })} className="mt-1 block min-h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm font-normal text-foreground" />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={editing.required} onChange={(event) => setEditing({ ...editing, required: event.target.checked })} />
              {t('requiredHint')}
            </label>
            {editing.id !== null && <p className="text-xs text-foreground-secondary">{t('glossaryChangeHint')}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className="min-h-9 cursor-pointer rounded-md bg-primary px-3 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50">
                {t('saveEntry')}
              </button>
              <button type="button" onClick={() => setEditing(null)} className="min-h-9 cursor-pointer px-2 text-sm text-muted underline">
                {t('cancel')}
              </button>
              {editing.id !== null && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.removeGlossaryEntry(documentId, editing.id!)
                      setEditing(null)
                    })
                  }
                  className="ml-auto min-h-9 cursor-pointer px-2 text-sm text-error underline"
                >
                  {t('removeEntry')}
                </button>
              )}
            </div>
          </form>
        )}
      </section>

      {confirmAll && (
        <ConfirmChange
          title={t('applyAllTitle', { count: affected.length })}
          before={
            <ul className="space-y-2">
              {affected.map((segment) => (
                <li key={segment.id}>
                  <span className="font-semibold">{segment.id}</span>: {segment.accepted?.text}
                </li>
              ))}
            </ul>
          }
          after={
            <ul className="space-y-2">
              {affected.map((segment) => (
                <li key={segment.id}>
                  <span className="font-semibold">{segment.id}</span>:{' '}
                  {segment.suggestion!.kind === 'substitution' ? segment.suggestion!.text : t('suggestionRegenerate', { instruction: findingText.note(segment.suggestion!.text) })}
                </li>
              ))}
            </ul>
          }
          consequences={[t('consequenceDeliveredCount', { count: delivered.length }), t('consequenceReviewAll')]}
          confirmLabel={t('applyAll', { count: affected.length })}
          busy={busy}
          onCancel={() => setConfirmAll(false)}
          onConfirm={() =>
            void run(async () => {
              await client.applyAllSuggestions(documentId, true)
              setConfirmAll(false)
            })
          }
        />
      )}
    </div>
  )
}
