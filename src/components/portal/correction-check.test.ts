import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkCorrection, storedForm, type SlipKind } from './correction-check.ts'

/** The slips of one kind that the edit from `before` to `after` introduced. */
const slips = (before: string, after: string, kind: SlipKind) => checkCorrection(before, after).slips.filter((slip) => slip.kind === kind)

/** Each kind: a slip introduced, the same slip already there, and the text once fixed. */
const cases: Array<{ kind: SlipKind; before: string; after: string; fixed: string; already: string; alreadyAfter: string }> = [
  // Only a run the server keeps: a no-break space next to a space.
  { kind: 'doubleSpace', before: 'Los datos son consistentes.', after: 'Los datos\u00A0 son coherentes.', fixed: 'Los datos son coherentes.', already: 'Los\u00A0 datos son consistentes.', alreadyAfter: 'Los\u00A0 datos son coherentes.' },
  { kind: 'doubledMark', before: 'Dijo lo siguiente: nada.', after: 'Dijo lo siguiente:: nada más.', fixed: 'Dijo lo siguiente: nada más.', already: 'Dijo lo siguiente:: nada.', alreadyAfter: 'Dijo lo siguiente:: nada más.' },
  { kind: 'doubledQuote', before: 'La «ley» rige.', after: 'La ««ley» rige hoy.', fixed: 'La «ley» rige hoy.', already: 'La ««ley» rige.', alreadyAfter: 'La ««ley» rige hoy.' },
  { kind: 'spaceBefore', before: 'Primero, después.', after: 'Primero , luego.', fixed: 'Primero, luego.', already: 'Primero , después.', alreadyAfter: 'Primero , luego.' },
  { kind: 'spaceAfter', before: 'El tribunal (CPI) falló.', after: 'El tribunal ( CPI) decidió.', fixed: 'El tribunal (CPI) decidió.', already: 'El tribunal ( CPI) falló.', alreadyAfter: 'El tribunal ( CPI) decidió.' },
  { kind: 'repeatedWord', before: 'Es el derecho vigente.', after: 'Es el el derecho aplicable.', fixed: 'Es el derecho aplicable.', already: 'Es el el derecho vigente.', alreadyAfter: 'Es el el derecho aplicable.' },
  { kind: 'lineBreak', before: 'Una oración y otra.', after: 'Una oración\ny otra más.', fixed: 'Una oración y otra más.', already: 'Una oración\ny otra.', alreadyAfter: 'Una oración\ny otra más.' },
]

describe('checkCorrection (change show-source-beside-and-check-corrections)', () => {
  for (const item of cases) {
    describe(item.kind, () => {
      it('is found when her edit introduces it, and its fix changes only that occurrence', () => {
        const found = slips(item.before, item.after, item.kind)
        assert.equal(found.length, 1)
        assert.equal(found[0]!.fixed, item.fixed)
      })
      it('is not found when the text she started from had it', () => {
        assert.deepEqual(slips(item.already, item.already, item.kind), [])
        assert.deepEqual(slips(item.already, item.alreadyAfter, item.kind), [])
      })
    })
  }

  it('fixes one occurrence and leaves another she also added', () => {
    const found = slips('A: b; c.', 'A:: b;; c.', 'doubledMark')
    assert.equal(found.length, 2)
    assert.equal(found[0]!.fixed, 'A: b;; c.')
    assert.equal(found[1]!.fixed, 'A:: b; c.')
  })

  it('takes neither «...» nor «…» for a doubled mark', () => {
    assert.deepEqual(checkCorrection('Y luego.', 'Y luego...').slips, [])
    assert.deepEqual(checkCorrection('Y luego.', 'Y luego…').slips, [])
    assert.deepEqual(checkCorrection('Y luego.', 'Y luego..').slips.map((slip) => [slip.kind, slip.fixed]), [['doubledMark', 'Y luego.']])
  })

  it('does not take the spaces French puts before «;» or inside «» for slips', () => {
    assert.deepEqual(checkCorrection('Il dit : oui.', 'Il dit : « oui » ; non.').slips, [])
  })

  describe('unbalanced', () => {
    it('is found when she adds an opening mark, and its fix removes the mark she added', () => {
      const found = slips('La ley rige.', 'La «ley rige.', 'unbalanced')
      assert.equal(found.length, 1)
      assert.equal(found[0]!.fixed, 'La ley rige.')
    })
    it('is found when she removes a closing mark, and its fix puts it back', () => {
      const found = slips('La «ley» rige.', 'La «ley rige.', 'unbalanced')
      assert.equal(found.length, 1)
      assert.equal(found[0]!.fixed, 'La «ley» rige.')
    })
    it('is not found when the text she started from was already unbalanced', () => {
      assert.deepEqual(slips('La «ley rige.', 'La «ley rige hoy.', 'unbalanced'), [])
    })
    it('counts straight quotes by pairs', () => {
      assert.equal(slips('Dijo "sí".', 'Dijo "sí.', 'unbalanced')[0]!.fixed, 'Dijo "sí".')
      assert.deepEqual(slips('Dijo sí.', 'Dijo "sí".', 'unbalanced'), [])
    })
  })

  describe('the text as the server stores it (change save-correction-without-review-step)', () => {
    it('collapses runs of spaces and tabs, trims the ends and turns CR LF into a line break', () => {
      assert.equal(storedForm('  Uno  dos\t\ttres\r\ncuatro\rcinco \u00A0seis  '), 'Uno dos tres\ncuatro\ncinco \u00A0seis')
    })
    it('takes neither ordinary doubled spaces nor edge spaces for slips', () => {
      const check = checkCorrection('Los datos son consistentes.', ' Los datos  son coherentes. ')
      assert.deepEqual(check.slips, [])
      assert.equal(check.text, 'Los datos son coherentes.')
    })
    it('gives a fix that is the stored text with the slip fixed', () => {
      const found = slips('la Corte: el tribunal', 'la Corte::  el  tribunal', 'doubledMark')
      assert.equal(found.length, 1)
      assert.equal(found[0]!.fixed, 'la Corte: el tribunal')
    })
    it('places each slip in the stored text', () => {
      const check = checkCorrection('a: b', 'a  ::  b')
      const slip = check.slips.find((item) => item.kind === 'doubledMark')!
      assert.equal(check.text.slice(slip.start, slip.end), '::')
    })
    it('says nothing changed when only spaces the server cleans changed', () => {
      assert.equal(checkCorrection('Igual.', '  Igual. ').changed, false)
      assert.equal(checkCorrection('Igual.', 'Igual.').changed, false)
      assert.equal(checkCorrection('Igual.', 'Distinto.').changed, true)
    })
  })
})
