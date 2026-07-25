import type { SegmentView } from '@/types/portal-ai'

/**
 * What a segment shows while a version of it is being made (change match-regeneration-to-first-generation): the
 * same for a first generation, for every regeneration, delivered or not, and for the judge's follow-up.
 */

/** A version is being made at someone's request or by the session, whatever the delivery state. */
function inGeneration(segment: SegmentView): boolean {
  return segment.status !== 'skipped' && (segment.status === 'generating' || segment.generating === true)
}

/**
 * A segment's status as the translator sees it: `generating` while any version of it is being made, though the
 * stored status of a delivered segment is its delivery's, and that of one with a judge's follow-up is `proposed`.
 */
export function shownStatus(segment: SegmentView): SegmentView['status'] {
  const followedUp = segment.followUp != null && (segment.status === 'proposed' || segment.status === 'rejected')
  return inGeneration(segment) || followedUp ? 'generating' : segment.status
}

/**
 * Whether the skeleton takes the place of the text. It covers a delivered text and an unaccepted edit, which
 * return as they were; but a follow-up, which nobody asked for, never covers an edit (saving the edit cancels it).
 */
export function showsSkeleton(segment: SegmentView, editing: boolean): boolean {
  return shownStatus(segment) === 'generating' && (!editing || inGeneration(segment))
}

/** The segment without what belongs to its previous version. The source, the complexity mark and the delivery stay. */
export function whileGenerating(segment: SegmentView): SegmentView {
  return { ...segment, proposal: null, flags: [], openFindings: [], updated: null, suggestion: null }
}

/**
 * Why the last attempt at a new version of a segment that has a text made none; null when there is nothing to say:
 * no failure, another attempt under way, a first generation (which has its own notice), or a text accepted since.
 */
export function regenerationFailure(segment: SegmentView): string | null {
  const failure = segment.proposal?.failure ?? null
  if (failure === null || shownStatus(segment) === 'generating') return null
  if (segment.proposal!.version === 0 && segment.accepted === null) return null
  if (segment.accepted !== null && segment.accepted.at >= failure.at) return null
  return failure.reason
}
