import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import vm from 'node:vm'
import { gaInitScript } from './ga-tag.ts'

const ID = 'G-TEST'

/** Loads a page: runs the script as the browser does, and says whether the tag is off and what it was given. */
function load(search: string, store: Map<string, string> | null) {
  const window: Record<string, unknown> = {}
  const localStorage = {
    getItem: (key: string) => {
      if (!store) throw new Error('storage is blocked')
      return store.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (!store) throw new Error('storage is blocked')
      store.set(key, value)
    },
    removeItem: (key: string) => {
      if (!store) throw new Error('storage is blocked')
      store.delete(key)
    },
  }
  vm.runInNewContext(gaInitScript(ID, { section: 'other' }), { window, localStorage, location: { search }, URLSearchParams })
  const commands = (window.dataLayer as ArrayLike<unknown>[]).map((command) => Array.from(command))
  return { off: window[`ga-disable-${ID}`] === true, config: JSON.stringify(commands[1]) }
}

describe('the switch that keeps our tests out of Google Analytics', () => {
  it('leaves visitors measured, with the parameters of the tag', () => {
    const page = load('?gclid=abc', new Map())
    assert.equal(page.off, false)
    assert.equal(page.config, JSON.stringify(['config', ID, { section: 'other' }]))
  })

  it('is remembered by the browser until it is turned back on', () => {
    const store = new Map<string, string>()
    assert.equal(load('?interno=1', store).off, true)
    assert.equal(load('', store).off, true)
    assert.equal(load('?interno=0', store).off, false)
    assert.equal(load('', store).off, false)
  })

  it('works for the page alone where storage is blocked, and never breaks the tag', () => {
    assert.equal(load('?interno=1', null).off, true)
    assert.equal(load('', null).off, false)
    assert.ok(load('', null).config)
  })
})
