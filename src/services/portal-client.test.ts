import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// The client is written for Next: imports without an extension, and syntax Node does not strip by itself.
registerHooks({
  resolve: (specifier, context, next) => next(specifier === './api' ? './api.ts' : specifier, context),
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context)
    const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
    return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText }
  },
})
const { PortalApiError, PortalClient } = await import('./portal.ts')

const original = globalThis.fetch
afterEach(() => {
  globalThis.fetch = original
})

function answering(status: number) {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'No.', reason: 'held' }), { status })
  let invalid = 0
  return { client: new PortalClient('token', () => void invalid++), invalid: () => invalid }
}
type Client = InstanceType<typeof PortalClient>
const calls: Array<[string, (client: Client) => Promise<unknown>]> = [
  ['a read', (client) => client.snapshot()],
  ['a change', (client) => client.setParagraphState('doc', 0, { reviewed: true })],
  ['the source PDF', (client) => client.sourcePdfUrl('doc')],
  ['a built PDF', (client) => client.buildPdf('doc', 'b')],
]

describe('A link that stopped working', () => {
  for (const [name, call] of calls) {
    it(`is told to the page by ${name} answered 401, and by no other refusal`, async () => {
      const { client, invalid } = answering(401)
      await assert.rejects(call(client), (error: unknown) => error instanceof PortalApiError && error.status === 401)
      assert.equal(invalid(), 1)
      for (const status of [400, 403, 404, 409, 429, 500, 503]) {
        const other = answering(status)
        await assert.rejects(call(other.client), (error: unknown) => error instanceof PortalApiError && error.status === status)
        assert.equal(other.invalid(), 0, String(status))
      }
    })
  }

  it('is not what an unreachable server means', async () => {
    const { client, invalid } = answering(200)
    globalThis.fetch = async () => Promise.reject(new TypeError('network'))
    await assert.rejects(client.snapshot(), (error: unknown) => error instanceof PortalApiError && error.status === 0)
    assert.equal(invalid(), 0)
  })
})
