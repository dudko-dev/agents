// The harness first: it puts React's mock scheduler in place before React DOM loads.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { ApiKeyForm, useCredentials } from '../dist/index.js'

// The key form over a store that refuses: the reason is on the form, nothing is lost, and the
// next try works.

class RefusingStore {
  readonly keys = new Map<string, string>()
  /** What the next calls throw, while set. */
  refuse: string | undefined
  #check() {
    if (this.refuse) throw new Error(this.refuse)
  }
  async getApiKey(ref: string) {
    return this.keys.get(ref)
  }
  async setApiKey(ref: string, key: string) {
    this.#check()
    this.keys.set(ref, key)
  }
  async deleteApiKey(ref: string) {
    this.#check()
    this.keys.delete(ref)
  }
}

type Props = Record<string, unknown> & { children?: ReactNode }

/** Every element of a tree, in order. */
const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}

const formOver = (store: RefusingStore) => {
  const told: boolean[] = []
  const h = renderHook(
    () =>
      ApiKeyForm({
        credentials: useCredentials(store),
        credentialRef: 'main',
        onChange: (present) => told.push(present),
      }),
    undefined,
  )
  const all = () => elements(h.result.current)
  const button = (name: string) =>
    all().find((e) => e.type === 'button' && e.props.children === name)?.props
  const input = () => all().find((e) => e.type === 'input')!.props
  return {
    ...h,
    told,
    button,
    input,
    alert: () => all().find((e) => e.props.role === 'alert')?.props.children,
    type: async (value: string) => {
      ;(input().onChange as (e: unknown) => void)({ target: { value } })
      await h.settle(() => input().value === value, 'the typed key')
    },
    press: (name: string) => (button(name)!.onClick as () => void)(),
  }
}

test('ApiKeyForm: a key that could not be saved is said, and stays in the field', async () => {
  const store = new RefusingStore()
  const form = formOver(store)
  await form.settle()
  await form.type('new-key')
  store.refuse = 'the keychain is locked'
  form.press('Save')
  await form.settle(() => form.alert() !== undefined, 'the refusal')
  assert.equal(form.alert(), 'The key was not saved: the keychain is locked')
  assert.equal(form.input().value, 'new-key')
  assert.equal(form.input().disabled, false)
  assert.deepEqual(form.told, [])

  store.refuse = undefined
  form.press('Save')
  await form.settle(() => form.told.length > 0, 'the save')
  assert.equal(form.alert(), undefined)
  assert.equal(form.input().value, '')
  assert.equal(store.keys.get('main'), 'new-key')
  await form.unmount()
})

test('ApiKeyForm: a key that could not be removed is said, and is still shown as stored', async () => {
  const store = new RefusingStore()
  store.keys.set('main', 'old-key')
  const form = formOver(store)
  await form.settle(() => form.button('Remove') !== undefined, 'the stored key')
  store.refuse = 'the keychain is locked'
  form.press('Remove')
  await form.settle(() => form.alert() !== undefined, 'the refusal')
  assert.equal(form.alert(), 'The key was not removed: the keychain is locked')
  assert.ok(form.button('Remove'), 'the key is still there to remove')
  assert.deepEqual(form.told, [])

  store.refuse = undefined
  form.press('Remove')
  await form.settle(() => form.told.length > 0, 'the removal')
  assert.equal(form.alert(), undefined)
  assert.equal(form.button('Remove'), undefined)
  assert.equal(store.keys.size, 0)
  await form.unmount()
})

test('ApiKeyForm: a key is replaced in place, without being removed first', async () => {
  const store = new RefusingStore()
  store.keys.set('main', 'expired-key')
  const form = formOver(store)
  await form.settle(() => form.button('Remove') !== undefined, 'the stored key')
  await form.type('new-key')
  form.press('Save')
  await form.settle(() => form.told.length > 0, 'the save')
  assert.equal(store.keys.get('main'), 'new-key')
  assert.deepEqual(form.told, [true])
  await form.unmount()
})
