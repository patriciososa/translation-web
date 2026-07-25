import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { axis, changedMarks, length, share, shownLabels } from './chart-geometry.ts'

describe('The performance charts\' numbers', () => {
  it('draw the changed share as marks of a hundred', () => {
    assert.equal(changedMarks(0, 500), 0)
    assert.equal(changedMarks(115, 500), 23)
    assert.equal(changedMarks(900, 500), 100)
    assert.equal(changedMarks(0, 0), 0)
    assert.equal(share(3, 0), 0)
  })

  it('give an axis a round top and few ticks', () => {
    assert.deepEqual(axis(0.27), { top: 0.3, ticks: [0, 0.1, 0.2, 0.3] })
    assert.deepEqual(axis(0.3), { top: 0.3, ticks: [0, 0.1, 0.2, 0.3] })
    assert.deepEqual(axis(121), { top: 150, ticks: [0, 50, 100, 150] })
    assert.deepEqual(axis(0), { top: 1, ticks: [0, 1] })
    for (const max of [0.013, 0.09, 1, 3, 7, 41, 99, 100, 101, 837]) {
      const { top, ticks } = axis(max)
      assert.ok(top >= max && ticks.length <= 5 && ticks.at(-1) === top, String(max))
    }
  })

  it('keep a very small mark visible and an empty one empty', () => {
    assert.equal(length(1, 1000), 1.5)
    assert.equal(length(0, 1000), 0)
    assert.equal(length(50, 100), 50)
    assert.equal(length(5, 0), 0)
  })

  it('thin the labels to the room there is', () => {
    assert.deepEqual(shownLabels(1, 6), [true])
    assert.equal(shownLabels(17, 6).filter(Boolean).length, 6)
    assert.deepEqual(shownLabels(4, 6), [true, true, true, true])
    assert.deepEqual(shownLabels(0, 6), [])
  })
})
