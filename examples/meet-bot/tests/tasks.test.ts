import assert from 'node:assert/strict'
import test from 'node:test'
import type { IToolApprovalRequest } from '@dudko.dev/agent'
import { onAutopilot } from '../src/tasks.ts'

const ask = (extra: object, answer = true) => {
  const announced: string[] = []
  const { onRequest } = onAutopilot({}, async (tool) => {
    announced.push(tool)
    return answer
  })
  const request = { id: '1', toolName: 'mail__send', input: {}, readOnly: false, ...extra }
  return Promise.resolve(
    onRequest!(request as IToolApprovalRequest, { signal: new AbortController().signal }),
  ).then((decision) => ({ allowed: decision === true, announced }))
}

test('what the core asks about is announced, and done unless somebody objects', async () => {
  assert.deepEqual(await ask({}), { allowed: true, announced: ['mail__send'] })
  assert.deepEqual(await ask({}, false), { allowed: false, announced: ['mail__send'] })
})

test('guard: what only a person may approve is refused, not announced', async () => {
  for (const extra of [{ rule: 'mail__*' }, { skill: { name: 's' } }, { mcpSkills: ['s'] }])
    assert.deepEqual(await ask(extra), { allowed: false, announced: [] })
})
