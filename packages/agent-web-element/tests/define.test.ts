import assert from 'node:assert/strict'
import test from 'node:test'

// defineAgentChat against a stand-in registry (no DOM in Node): a tag that is defined is never
// redefined; each name gets a class of its own; nothing is defined on import of ./element.

class Registry {
  map = new Map<string, unknown>()
  defined: string[] = []
  get(name: string) {
    return this.map.get(name)
  }
  define(name: string, ctor: unknown) {
    if (this.map.has(name)) throw new Error(`redefined ${name}`)
    for (const c of this.map.values()) if (c === ctor) throw new Error('constructor reused')
    this.map.set(name, ctor)
    this.defined.push(name)
  }
}
const registry = new Registry()
;(globalThis as unknown as { customElements: Registry }).customElements = registry
const warnings: string[] = []
console.warn = (msg: string) => warnings.push(String(msg))

const { AgentChatElement, defineAgentChat, AGENT_CHAT_TAG } = await import('../dist/element.js')

test('./element defines nothing by itself', () => {
  assert.deepEqual(registry.defined, [])
})

test('defineAgentChat: dd-agent-chat by default, another name on request, a class each', () => {
  const a = defineAgentChat()
  const b = defineAgentChat('my-chat')
  assert.equal(registry.get(AGENT_CHAT_TAG), a)
  assert.equal(registry.get('my-chat'), b)
  assert.notEqual(a, b)
  assert.ok(a!.prototype instanceof AgentChatElement)
  assert.ok(b!.prototype instanceof AgentChatElement)
})

test('guard redefine: a defined tag is returned as it is, never defined again', () => {
  const first = registry.get('my-chat')
  assert.equal(defineAgentChat('my-chat'), first)
  class Other {}
  registry.map.set('other-chat', Other)
  assert.equal(defineAgentChat('other-chat'), Other)
  assert.ok(warnings.some((w) => w.includes('<other-chat> is already defined')))
  assert.deepEqual(registry.defined, ['dd-agent-chat', 'my-chat'])
})

test('styles: false - the class says it adopts no stylesheet', () => {
  const C = defineAgentChat('plain-chat', { styles: false }) as unknown as { adoptsStyles: boolean }
  assert.equal(C.adoptsStyles, false)
  assert.equal((registry.get('my-chat') as { adoptsStyles: boolean }).adoptsStyles, true)
})

test('shadow: a shadow root by default; shadow: false keeps every element of the tag in light DOM', () => {
  assert.equal((registry.get('my-chat') as { shadow: boolean }).shadow, true)
  assert.equal(AgentChatElement.shadow, true)
  const C = defineAgentChat('light-chat', { shadow: false }) as unknown as { shadow: boolean }
  assert.equal(C.shadow, false)
})

test('the main entry defines dd-agent-chat on import (once)', async () => {
  await import('../dist/index.js')
  assert.equal(registry.defined.filter((n) => n === 'dd-agent-chat').length, 1)
})
