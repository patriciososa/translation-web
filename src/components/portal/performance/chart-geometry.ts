/**
 * The numbers behind the performance report's charts (OpenSpec change
 * add-translator-performance-module, design 8): pure, so what is drawn can be
 * tested without a browser.
 */

/** `part` over `whole` as a fraction; 0 of nothing is 0. */
export function share(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0
}

/** How many of the 100 marks are drawn as changed; more words changed than written fills them all. */
export function changedMarks(changedWords: number, words: number): number {
  return Math.min(100, Math.round(share(changedWords, words) * 100))
}

const STEPS = [1, 2, 5]

/** A round top for an axis of `max`, with its ticks from 0: at most five of them. */
export function axis(max: number): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] }
  const magnitude = 10 ** Math.floor(Math.log10(max / 4))
  // Rounded before comparing: 0.3 / 0.1 is not 3 in floating point.
  const step = [...STEPS, 10].map((n) => n * magnitude).find((candidate) => Number((max / candidate).toFixed(9)) <= 4)!
  const count = Math.ceil(Number((max / step).toFixed(9)))
  const clean = (n: number) => Number((n * step).toPrecision(12))
  return { top: clean(count), ticks: Array.from({ length: count + 1 }, (_, i) => clean(i)) }
}

/** A mark's length in percent of the plot: something small stays visible, and nothing is nothing. */
export function length(value: number, top: number): number {
  if (value <= 0 || top <= 0) return 0
  return Math.min(100, Math.max(1.5, (value / top) * 100))
}

/** Which of `count` labels are written so that at most `room` of them are: evenly spaced, the first always. */
export function shownLabels(count: number, room: number): boolean[] {
  const every = Math.max(1, Math.ceil(count / Math.max(1, room)))
  return Array.from({ length: count }, (_, i) => i % every === 0)
}
