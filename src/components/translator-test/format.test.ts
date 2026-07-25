import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatMoment } from './format.ts'

describe('moments of a translator test', () => {
  it("are in the clock of the candidate's country, without naming it", () => {
    const at = Date.UTC(2027, 6, 1, 15)
    assert.equal(formatMoment(at, 'es', 'America/Santiago'), '1 de julio de 2027, 11:00')
    assert.equal(formatMoment(at, 'es', 'America/Lima'), '1 de julio de 2027, 10:00')
    assert.equal(formatMoment(at, 'en', 'America/Argentina/Buenos_Aires'), '1 July 2027, 12:00')
  })
})
