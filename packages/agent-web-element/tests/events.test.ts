import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AGENT_EVENTS,
  EVENT_INIT,
  attachmentNames,
  elementEventsOf,
  runEndOf,
  runFailedOf,
} from '../dist/element.js'

// The element's events: names and detail shapes (the browser tests see them on a page).

test('names: dd-agent-*, as documented', () => {
  assert.deepEqual(AGENT_EVENTS, {
    ready: 'dd-agent-ready',
    message: 'dd-agent-message',
    runStart: 'dd-agent-run-start',
    runEnd: 'dd-agent-run-end',
    error: 'dd-agent-error',
    approvalRequested: 'dd-agent-approval-requested',
    event: 'dd-agent-event',
    session: 'dd-agent-session',
    chatChange: 'dd-agent-chat-change',
    toolResult: 'dd-agent-tool-result',
    thinkingChange: 'dd-agent-thinking-change',
  })
  assert.deepEqual(EVENT_INIT, { bubbles: true, composed: true, cancelable: false })
})

test('run.start → run-start (+ the raw event)', () => {
  const event = { type: 'run.start', goal: 'hi', runId: 'r1', at: 1 } as never
  assert.deepEqual(elementEventsOf(event), [
    { name: 'dd-agent-event', detail: { event } },
    { name: 'dd-agent-run-start', detail: { goal: 'hi', runId: 'r1' } },
  ])
})

test('error → error with phase and code', () => {
  const out = elementEventsOf({
    type: 'error',
    phase: 'plan',
    error: 'bad',
    code: 'no-plan',
  } as never)
  assert.deepEqual(out[1], {
    name: 'dd-agent-error',
    detail: { error: 'bad', phase: 'plan', code: 'no-plan' },
  })
})

test('approval: the request’s fields; a helper’s request lifted out of subagent.event', () => {
  const ask = {
    type: 'tool.approval-requested',
    id: 'a1',
    name: 'fs_write',
    input: { path: '/x' },
    readOnly: false,
  }
  assert.deepEqual(elementEventsOf(ask as never)[1], {
    name: 'dd-agent-approval-requested',
    detail: { id: 'a1', name: 'fs_write', input: { path: '/x' }, readOnly: false },
  })
  const wrapped = { type: 'subagent.event', id: 's1', name: 'helper', event: ask }
  assert.deepEqual(elementEventsOf(wrapped as never)[1].detail, {
    id: 'a1',
    name: 'fs_write',
    input: { path: '/x' },
    readOnly: false,
    subagent: { id: 's1', name: 'helper' },
  })
})

test('approval: a site question carries its host and address, a helper’s too', () => {
  const site = { host: 'example.com', url: 'https://example.com/pricing' }
  const ask = {
    type: 'tool.approval-requested',
    id: 'a2',
    name: 'web_fetch',
    input: { url: 'HTTPS://Example.com/pricing' },
    readOnly: true,
    site,
  }
  assert.deepEqual((elementEventsOf(ask as never)[1].detail as { site?: unknown }).site, site)
  const wrapped = { type: 'subagent.event', id: 's1', name: 'helper', event: ask }
  assert.deepEqual((elementEventsOf(wrapped as never)[1].detail as { site?: unknown }).site, site)
})

test('approval: a write question carries what will be sent - the names of the headers, a helper’s too', () => {
  const siteWrite = {
    method: 'POST',
    url: 'https://api.example.com/x',
    host: 'api.example.com',
    body: '{}',
    contentType: 'application/json',
    headers: ['Authorization'],
  }
  const ask = {
    type: 'tool.approval-requested',
    id: 'a3',
    name: 'web_fetch',
    input: { url: 'https://api.example.com/x', method: 'post' },
    readOnly: false,
    siteWrite,
  }
  const of = (event: unknown) =>
    (elementEventsOf(event as never)[1].detail as { siteWrite?: unknown }).siteWrite
  assert.deepEqual(of(ask), siteWrite)
  assert.deepEqual(of({ type: 'subagent.event', id: 's1', name: 'helper', event: ask }), siteWrite)
})

test('step.tool-result → tool-result: the tool, its output, ok, and live / the id as told', () => {
  const step = { id: 's1', description: 'open' }
  const event = {
    type: 'step.tool-result',
    step,
    name: 'open_site_page',
    output: { url: 'https://agent.dudko.dev/studio/' },
    ok: true,
  } as never
  assert.deepEqual(elementEventsOf(event, { live: true, id: '3:1:7' })[1], {
    name: 'dd-agent-tool-result',
    detail: {
      tool: 'open_site_page',
      callId: '3:1:7',
      ok: true,
      output: { url: 'https://agent.dudko.dev/studio/' },
      live: true,
    },
  })
  // A replayed one says so.
  const replayed = elementEventsOf(event, { live: false, id: '3:1:7' })[1]!
  assert.equal((replayed.detail as { live: boolean }).live, false)
  // A failed call: ok false, the error as output.
  const failed = elementEventsOf(
    { type: 'step.tool-result', step, name: 't', output: 'boom', ok: false } as never,
    { live: true, id: 'local-1' },
  )[1]!
  assert.deepEqual(failed.detail, {
    tool: 't',
    callId: 'local-1',
    ok: false,
    output: 'boom',
    live: true,
  })
  // A helper's call (wrapped in subagent.event) is not the run's.
  const wrapped = elementEventsOf({
    type: 'subagent.event',
    id: 'h1',
    name: 'helper',
    event,
  } as never)
  assert.deepEqual(
    wrapped.map((o) => o.name),
    ['dd-agent-event'],
  )
})

test('other events: the raw event only', () => {
  assert.deepEqual(
    elementEventsOf({ type: 'final', text: 'x' } as never).map((e) => e.name),
    ['dd-agent-event'],
  )
})

test('run-end details; attachment names, never contents', () => {
  const result = { final: 'ok', stopped: false } as never
  assert.deepEqual(runEndOf(result), { result, stopped: false })
  assert.deepEqual(runEndOf({ final: '', stopped: true } as never).stopped, true)
  assert.deepEqual(runFailedOf(new Error('boom')), { stopped: false, error: 'boom' })
  assert.deepEqual(
    attachmentNames([{ name: 'a.pdf', dataUrl: 'data:…' }, { path: '/b.txt' }, 'c', 3, null]),
    ['a.pdf', '/b.txt', 'c'],
  )
  assert.deepEqual(attachmentNames(undefined), [])
})
