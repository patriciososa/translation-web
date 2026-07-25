import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { SegmentView } from '@/types/portal-ai'
import { regenerationFailure, shownStatus, showsSkeleton, whileGenerating } from './segment-view.ts'

const proposal = (more: Partial<NonNullable<SegmentView['proposal']>> = {}): SegmentView['proposal'] => ({
  version: 1, text: 'Versión 1.', origin: null, versionReason: null, judgment: { model: 'gemini', judgments: null, notJudged: 'x', at: 1 } as never, matches: [],
  reinforced: 'no', refined: true, failure: null, stale: null, ...more,
})
const segment = (more: Partial<SegmentView> = {}): SegmentView => ({
  id: 's-1', order: 1, page: 1, kind: 'paragraph', text: 'Quelle.', spans: [], words: 1, status: 'proposed', stage: null, generating: false, followUp: null,
  proposal: proposal(), complex: { reason: 'dense', by: 'judge', at: 1 }, flags: [{ type: 'number' } as never], level: 'warning', openFindings: [{ findingId: 'F1' } as never],
  updated: { seenVersion: 1, reason: null }, editDraft: null, accepted: null, delivery: { state: 'none', dueAt: null, waitingFor: null, replacing: false },
  link: null, clientVisible: true, suggestion: { kind: 'regeneration' } as never, ...more,
} as SegmentView)
const accepted = (at: number) => ({ text: 'Aceptado.', at, by: 'Ana', version: 1 })
const followUp = { why: 'complex', queuedAt: 1 }

describe('What a segment being generated shows', () => {
  it('reads "generating" for a regeneration in every state, except a skipped segment', () => {
    for (const status of ['generating', 'proposed', 'delivered', 'in-document', 'queued', 'waiting'] as const) {
      assert.equal(shownStatus(segment({ status, generating: true })), 'generating', status)
      assert.equal(showsSkeleton(segment({ status, generating: true }), false), true, status)
    }
    assert.equal(shownStatus(segment({ status: 'skipped', generating: true })), 'skipped')
    // An older backend does not send `generating`.
    const older = segment({ status: 'generating' })
    delete older.generating
    assert.equal(shownStatus(older), 'generating')
  })

  it('reads "generating" while the judge\'s follow-up is pending, and the stored status once it is not', () => {
    assert.equal(shownStatus(segment({ followUp })), 'generating')
    assert.equal(shownStatus(segment()), 'proposed')
    assert.equal(shownStatus(segment({ status: 'delivered', followUp })), 'delivered')
  })

  it('covers an unaccepted edit during a regeneration, never during a follow-up', () => {
    assert.equal(showsSkeleton(segment({ status: 'generating', generating: true }), true), true)
    assert.equal(showsSkeleton(segment({ followUp }), true), false)
    assert.equal(showsSkeleton(segment({ followUp }), false), true)
    assert.equal(showsSkeleton(segment(), true), false)
  })

  it('leaves out what belongs to the previous version, and keeps the source, the complexity mark and the delivery', () => {
    const delivered = segment({ status: 'delivered', generating: true, accepted: accepted(1) })
    const shown = whileGenerating(delivered)
    assert.deepEqual([shown.proposal, shown.flags, shown.openFindings, shown.updated, shown.suggestion], [null, [], [], null, null])
    assert.deepEqual([shown.text, shown.complex, shown.delivery, shown.accepted], [delivered.text, delivered.complex, delivered.delivery, delivered.accepted])
  })
})

describe('A failed regeneration says why', () => {
  const failure = { reason: 'budget exhausted', stage: null, at: 10 }
  it('on a proposed and on a delivered segment', () => {
    assert.equal(regenerationFailure(segment({ proposal: proposal({ failure }) })), 'budget exhausted')
    assert.equal(regenerationFailure(segment({ status: 'delivered', accepted: accepted(5), proposal: proposal({ failure }) })), 'budget exhausted')
  })
  it('not while another attempt runs, not after a later acceptance, not for a first generation', () => {
    assert.equal(regenerationFailure(segment({ generating: true, proposal: proposal({ failure }) })), null)
    assert.equal(regenerationFailure(segment({ status: 'delivered', accepted: accepted(20), proposal: proposal({ failure }) })), null)
    assert.equal(regenerationFailure(segment({ status: 'failed', proposal: proposal({ version: 0, text: null, failure }) })), null)
    assert.equal(regenerationFailure(segment()), null)
  })
})
