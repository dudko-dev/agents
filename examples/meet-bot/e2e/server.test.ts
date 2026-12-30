import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test, { after, type TestContext } from 'node:test'
import type { Page } from 'playwright'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import {
  startLocalOpenAI,
  systemOf,
  toolResults,
  userOf,
} from '../../../packages/agent/tests/helpers/openai-server.ts'
import type { CallView } from '../src/call.ts'
import { parseConfig } from '../src/config.ts'
import { HEARD_RATE } from '../src/page/audio.ts'
import { hashOf, newToken } from '../src/people.ts'
import { startMeetServer } from '../src/server.ts'
import { act, fakeMeet, levelOf, seen, strength, until } from './fake-meet.ts'
import { fakeVoice, type FakeTalk } from './fake-voice.ts'

// The whole server over real sockets, in a real browser, against a stand-in for Meet, a scripted
// voice and a scripted model. What no test here can show is how Meet itself behaves.

const LINKS = {
  a: 'https://meet.google.com/aaa-aaaa-aaa',
  b: 'https://meet.google.com/bbb-bbbb-bbb',
  c: 'https://meet.google.com/ccc-cccc-ccc',
}
const TONES: Record<string, number> = { 'aaa-aaaa-aaa': 900, 'bbb-bbbb-bbb': 1300 }

/** A task told to "think" waits for this. */
let thought = Promise.withResolvers<void>()

/** The task's model: calls the tool the task names ("use mail__send"), then tells the result. */
const model = await startLocalOpenAI((request) => {
  const system = systemOf(request)
  if (system.includes('You are the Triage'))
    return { text: '{"route":"direct","reason":"one thing"}' }
  if (system.includes('You are the Synthesizer')) return { text: 'That is what the tool said.' }
  if (/\bthink\b/.test(userOf(request))) return { text: 'Thought.', after: thought.promise }
  const results = toolResults(request)
  if (results.length) return { text: `The tool said: ${results.at(-1)}` }
  const helper = /helper (\w+)/.exec(userOf(request))?.[1]
  if (helper) {
    const args = { role: 'helper', task: `use ${helper}`, tools: [helper] }
    return { toolCalls: [{ name: 'spawn_subagent', args }] }
  }
  const name = /use (\w+)/.exec(userOf(request))?.[1]
  return name ? { toolCalls: [{ name, args: { text: 'to Bob' } }] } : { text: 'Nothing to do.' }
})
const mcp = await startLocalMcpServer({ protocol: 'modern' })
mcp.addTool('send')
mcp.addTool('tag')
mcp.addTool('look', { annotations: { readOnlyHint: true } })
mcp.addTool('erase')
mcp.addTool('wire')
after(async () => {
  await model.close()
  await mcp.close()
})

const setup = async (t: TestContext, change: object = {}, spokenOver = 0) => {
  const tokens = {
    anna: newToken(),
    bob: newToken(),
    ops: newToken(),
    mailbox: newToken(),
  }
  const config = parseConfig(
    {
      name: 'Nova',
      lang: 'en-US',
      transcript: true,
      pauseSeconds: 1,
      exchangeSeconds: 0.3,
      people: [
        { id: 'anna', tokenSha256: hashOf(tokens.anna) },
        { id: 'bob', tokenSha256: hashOf(tokens.bob) },
      ],
      operators: [{ id: 'ops', tokenSha256: hashOf(tokens.ops) }],
      receivers: [{ id: 'mailbox', tokenSha256: hashOf(tokens.mailbox), for: ['anna'] }],
      voice: { provider: 'gemini-live', keyEnv: 'KEY' },
      agent: {
        provider: 'openai-compatible',
        model: 'scripted',
        keyEnv: 'KEY',
        baseURL: model.baseURL,
      },
      mcpServers: { mail: { url: mcp.url, protocol: 'modern' } },
      toolApproval: { rules: { mail__erase: 'deny', mail__tag: 'allow', mail__wire: 'ask' } },
      ...change,
    },
    { KEY: 'not-a-key' },
  )
  const voice = fakeVoice({ spokenOver })
  const log: string[] = []
  let skew = 0
  const pages = new Map<string, Page>()
  const server = await startMeetServer({
    config,
    port: 0,
    host: '127.0.0.1',
    log: (line) => log.push(line),
    createTransport: voice.createTransport,
    pollMs: 50,
    now: () => performance.now() + skew,
    page: (id) => ({
      sandbox: false,
      prepare: async (context) => {
        await fakeMeet({ tones: TONES }).prepare(context)
        context.on('page', (page) => pages.set(id, page))
      },
    }),
  })
  t.after(() => server.close())
  const api = async (who: string | undefined, method: string, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      headers: {
        ...(who && { authorization: `Bearer ${tokens[who as keyof typeof tokens] ?? who}` }),
        'content-type': 'application/json',
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: JSON.parse(text) as any }
  }
  const view = async (who: string, id: string) =>
    (await api(who, 'GET', `/calls/${id}`)).body as CallView
  const reaches = (who: string, id: string, state: string) =>
    until(
      () => view(who, id),
      (v) => v.state === state,
      state,
    )
  /** Send the link, admit the guest, wait for the greeting. */
  const join = async (who: string, link: string, more: object = {}) => {
    const { status, body } = await api(who, 'POST', '/calls', { link, ...more })
    assert.equal(status, 201, JSON.stringify(body))
    const id = body.id as string
    await reaches(who, id, 'waiting')
    const page = pages.get(id) as Page
    const before = voice.talks.length
    await act(page, 'admit')
    const talk = (await until(
      () => voice.talks[before],
      (v) => (v?.said.length ?? 0) > 0,
      'the greeting',
    )) as FakeTalk
    await new Promise((resolve) => setTimeout(resolve, 200))
    return { id, page, talk }
  }
  /** The exchanges' clock goes on. */
  const later = (ms: number) => void (skew += ms)
  return { server, api, view, reaches, join, voice, log, pages, tokens, later }
}

const start = (tool: string) => ({ title: `Use ${tool}`, instructions: `use ${tool}` })
const over = (view: CallView) =>
  view.tasks.length > 0 && view.tasks.every((t) => /done|failed|stopped/.test(t.state))
const called = (name: string) => mcp.calls.filter((c) => c.name === name).length

test('a call from its link to its end: states, name, greeting, words, leaving', async (t) => {
  const { api, join, view, reaches, log } = await setup(t)
  const { id, page, talk } = await join('anna', LINKS.a, { name: 'Max Power' })
  assert.deepEqual(await seen(page), {
    askedAs: 'Max Power (AI assistant)',
    microphones: ['Max Power'],
  })
  assert.match(talk.said[0]!, /I am Max Power, an AI assistant\. I listen to this call/)
  await talk.hears('so who starts?')
  await talk.hears('max power, are you there?')
  assert.deepEqual(talk.released, ['max power, are you there?'])
  const now = await view('anna', id)
  assert.deepEqual([now.state, now.name, now.meeting], ['in-call', 'Max Power', 'aaa-aaaa-aaa'])
  assert.deepEqual(now.transcript?.map((l) => [l.who, l.text]).slice(1), [
    ['call', 'so who starts?'],
    ['call', 'max power, are you there?'],
  ])
  assert.equal((await api('anna', 'POST', `/calls/${id}/leave`)).status, 202)
  assert.equal((await reaches('anna', id, 'ended')).reason, 'left')
  assert.ok(talk.closed && page.isClosed())
  // guard: the log holds neither links, tokens nor words.
  assert.doesNotMatch(log.join('\n'), /aaa-aaaa|mb_|Max|power|anna/i)
  const told = log.filter((line) => line.startsWith('tools '))
  assert.match(told[0]!, /^tools that read: .*mail__look/)
  assert.match(told[1]!, /^tools that MAY CHANGE SOMETHING, announced first: .*mail__send/)
  assert.deepEqual(told.slice(2), [
    'tools that MAY CHANGE SOMETHING, run at once (a rule "allow"): mail__tag',
    'tools refused (a rule "deny"): mail__erase',
    'tools refused, since nobody can be asked in a call (a rule "ask"): mail__wire',
  ])
})

test('guard: nothing without a token, and a receiver only hands links on for its people', async (t) => {
  const { api, reaches } = await setup(t)
  for (const who of [undefined, 'nonsense', newToken()]) {
    assert.equal((await api(who, 'GET', '/calls')).status, 401)
    assert.equal((await api(who, 'POST', '/calls', { link: LINKS.a })).status, 401)
  }
  assert.equal((await api('mailbox', 'POST', '/calls', { link: LINKS.a })).status, 403)
  assert.equal((await api('mailbox', 'POST', '/calls', { link: LINKS.a, for: 'bob' })).status, 403)
  assert.equal((await api('anna', 'POST', '/calls', { link: LINKS.a, for: 'bob' })).status, 403)
  assert.equal((await api('ops', 'POST', '/calls', { link: LINKS.a, for: 'anna' })).status, 403)
  const sent = await api('mailbox', 'POST', '/calls', { link: LINKS.a, for: 'anna' })
  assert.deepEqual([sent.status, sent.body.owner], [201, 'anna'])
  await reaches('anna', sent.body.id, 'waiting')
  assert.deepEqual((await api('mailbox', 'GET', '/calls')).body, { calls: [] })
  assert.equal((await api('mailbox', 'GET', `/calls/${sent.body.id}`)).status, 404)
  assert.equal((await api('mailbox', 'POST', `/calls/${sent.body.id}/leave`)).status, 404)
})

test('guard: only the link of a meeting, and only what the API knows', async (t) => {
  const { api, server, tokens } = await setup(t)
  for (const body of [
    { link: 'https://evil.example/aaa-aaaa-aaa' },
    { link: `${LINKS.a}@evil.example` },
    { link: LINKS.a, autoApprove: true },
    { link: LINKS.a, name: 'Nova\u202e' },
    { link: LINKS.a, tools: ['mail__erase'] },
    { link: LINKS.a, toolApproval: { rules: {} } },
    { link: LINKS.a, sender: { name: 'x'.repeat(100) } },
    'x',
  ])
    assert.equal(
      (await api('anna', 'POST', '/calls', body)).status,
      400,
      JSON.stringify(body).slice(0, 80),
    )
  const long = await fetch(`http://127.0.0.1:${server.port}/calls`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.anna}`, 'content-type': 'application/json' },
    body: JSON.stringify({ link: LINKS.a }) + ' '.repeat(20_000),
  })
  assert.equal(long.status, 413)
  const form = await fetch(`http://127.0.0.1:${server.port}/calls`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.anna}`, 'content-type': 'text/plain' },
    body: JSON.stringify({ link: LINKS.a }),
  })
  assert.equal(form.status, 415)
  assert.deepEqual((await api('anna', 'GET', '/calls')).body, { calls: [] })
})

test('turned down, and not admitted in time: said plainly', async (t) => {
  const { api, reaches, pages } = await setup(t, { waitMinutes: 0.1 })
  const first = await api('anna', 'POST', '/calls', { link: LINKS.a })
  await reaches('anna', first.body.id, 'waiting')
  await act(pages.get(first.body.id)!, 'deny')
  assert.equal((await reaches('anna', first.body.id, 'ended')).reason, 'refused')
  const second = await api('anna', 'POST', '/calls', { link: LINKS.a })
  assert.match((await reaches('anna', second.body.id, 'waiting')).hint!, /second list/)
  const end = await reaches('anna', second.body.id, 'ended')
  assert.equal(end.reason, 'not-admitted')
  assert.match(end.hint!, /second list/)
})

test('a task: started when asked, its tool announced, its result said', async (t) => {
  const { join, view } = await setup(t)
  const { id, talk } = await join('anna', LINKS.a)
  const sent = called('send')
  await talk.hears('Nova, send it to Bob')
  assert.equal((await talk.calls('task_start', start('mail__send'))).ok, true)
  await until(
    () => talk.said,
    (s) => s.length > 1,
    'the announcement',
  )
  assert.match(talk.said[1]!, /^I am about to do this: mail send, text: to Bob\. Say stop/)
  assert.equal(called('send'), sent, 'not before the pause')
  await talk.hears('Go ahead.')
  await until(() => view('anna', id), over, 'the task')
  assert.equal(called('send'), sent + 1)
  await until(
    () => talk.said,
    (s) => s.length > 2,
    'the outcome',
  )
  assert.match(talk.said[2]!, /^Finished: Use mail send\. The tool said:.*send:ok/)
})

test('guard: what was spoken over is said again, a failure too', async (t) => {
  const { join, view } = await setup(t, {}, 2)
  const { id, talk } = await join('anna', LINKS.a)
  await until(
    () => talk.said,
    (s) => s.length === 3,
    'the greeting, again and in short',
  )
  assert.equal(talk.said[1], talk.said[0])
  assert.equal(talk.said[2], 'I am an AI assistant, and I listen to this call.')
  await talk.hears('Nova, wire it')
  talk.spokenOver = 3
  await talk.calls('task_start', start('mail__wire'))
  await until(() => view('anna', id), over, 'the task')
  await until(
    () => talk.said,
    (s) => s.length === 7,
    'the outcome, again and in short',
  )
  for (const text of talk.said.slice(3)) assert.match(text, /not everything worked/)
  assert.match(talk.said[6]!, /Use mail wire\. There is more, ask me for it\.$/)
  assert.equal(talk.spokenOver, 0)
})

test('guard: until the call has heard that it is an AI and listens, it answers and does nothing', async (t) => {
  const { join, view } = await setup(t, {}, 7)
  const { id, talk } = await join('anna', LINKS.a)
  await talk.hears('Nova, look for it')
  assert.deepEqual(talk.released, [])
  assert.equal((await talk.calls('task_start', start('mail__look'))).error, 'not-asked')
  assert.deepEqual((await view('anna', id)).tasks, [])
  await until(
    () => talk.said.length,
    (n) => n === 8,
    'the greeting, as often as it takes',
  )
  await new Promise((resolve) => setTimeout(resolve, 200))
  await talk.hears('Nova, look for it')
  assert.equal(talk.released.length, 1)
  assert.equal((await talk.calls('task_start', start('mail__look'))).ok, true)
})

test('guard: a bot that is muted has said nothing: neither what it is nor how a task went', async (t) => {
  const { api, pages, reaches, view, voice } = await setup(t, {}, 1)
  const { id } = (await api('anna', 'POST', '/calls', { link: LINKS.a })).body
  await reaches('anna', id, 'waiting')
  const page = pages.get(id)!
  await act(page, 'admitMuted')
  const talk = (await until(
    () => voice.talks[0],
    (v) => v !== undefined,
    'the voice',
  )) as FakeTalk
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
  await settle()
  await talk.hears('Nova, tag it')
  assert.deepEqual([talk.said, talk.released], [[], []])
  assert.match((await view('anna', id)).hint ?? '', /does not hear it/)
  await act(page, 'unmute')
  await until(
    () => talk.said.length,
    (n) => n === 2,
    'the greeting',
  )
  await settle()
  assert.equal((await view('anna', id)).hint, undefined)
  await talk.hears('Nova, tag it')
  assert.equal(talk.released.length, 1)
  await act(page, 'mute')
  await settle()
  talk.answers()
  await talk.hears('and lunch?')
  assert.equal(talk.released.length, 1, 'an answer nobody heard goes on no exchange')
  await talk.calls('task_start', start('mail__tag'))
  await until(() => view('anna', id), over, 'the task')
  await settle()
  assert.equal(talk.said.length, 2)
  await act(page, 'unmute')
  await until(
    () => talk.said[2],
    (s) => s?.startsWith('Finished') ?? false,
    'the outcome',
  )
})

test('guard: a bot that is muted while it greets has not been heard', async (t) => {
  const { api, pages, reaches, voice } = await setup(t)
  const { id } = (await api('anna', 'POST', '/calls', { link: LINKS.a })).body
  await reaches('anna', id, 'waiting')
  const page = pages.get(id)!
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
  voice.slowly(300)
  await act(page, 'admit')
  const talk = (await until(
    () => voice.talks[0],
    (v) => v?.said.length === 1,
    'the greeting',
  )) as FakeTalk
  await act(page, 'mute')
  await settle()
  await talk.hears('Nova, look for it')
  assert.deepEqual([talk.said.length, talk.released], [1, []])
  await act(page, 'unmute')
  await until(
    () => talk.said.length,
    (n) => n === 2,
    'the greeting again',
  )
  await settle()
  await talk.hears('Nova, look for it')
  assert.equal(talk.released.length, 1)
})

test('guard: a call of the model long after it was asked starts nothing', async (t) => {
  const { join, view, later } = await setup(t)
  const { id, talk } = await join('anna', LINKS.a)
  await talk.hears('Nova, look for it')
  later(31_000)
  assert.equal((await talk.calls('task_start', start('mail__look'))).error, 'not-asked')
  assert.deepEqual((await view('anna', id)).tasks, [])
  await talk.hears('Nova, look for it')
  assert.equal((await talk.calls('task_start', start('mail__look'))).ok, true)
})

test('guard: nothing is done while the call and the bot do not hear each other', async (t) => {
  const { join, view } = await setup(t)
  const { id, page, talk } = await join('anna', LINKS.a)
  const sent = called('send')
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300))
  let tasks = 0
  const attempt = async () => {
    await talk.hears('Nova, send it')
    await talk.calls('task_start', start('mail__send'))
    tasks += 1
  }
  const ended = () =>
    until(
      () => view('anna', id),
      (v) => v.tasks.length === tasks && over(v),
      'the task',
    )
  const announced = () => talk.said.filter((s) => s.startsWith('I am about to')).length

  // Before it is announced.
  for (const [off, on] of [
    [() => talk.reconnecting(true), () => talk.reconnecting(false)],
    [() => act(page, 'mute'), () => act(page, 'unmute')],
    [() => act(page, 'away'), () => act(page, 'back')],
  ] as const) {
    await off()
    await settle()
    await attempt()
    await ended()
    await on()
    await settle()
    assert.deepEqual([called('send'), announced()], [sent, 0], String(off))
    // Told while it is heard, and not saved up while it is not.
    assert.equal(talk.said.filter((s) => s.startsWith('Cancelled')).length, 1, String(off))
  }
  // In the pause, and over before it ends.
  let before = 0
  for (const [off, on] of [
    [() => talk.reconnecting(true), () => talk.reconnecting(false)],
    [() => act(page, 'away'), () => act(page, 'back')],
  ] as const) {
    await attempt()
    await until(announced, (n) => n > before, 'the announcement')
    before = announced()
    await off()
    // A reconnection is known at once, however short.
    if (before > 1) await settle()
    await on()
    await settle()
    await ended()
    assert.equal(called('send'), sent, String(off))
  }
  await attempt()
  await ended()
  assert.equal(called('send'), sent + 1, 'and again when they do')
})

test('guard: silence does not end a call while a task runs; then it does, and says why', async (t) => {
  thought = Promise.withResolvers<void>()
  t.after(() => thought.resolve())
  const { join, view, reaches } = await setup(t, { silenceMinutes: 0.1 })
  const { id, talk } = await join('anna', LINKS.a)
  await talk.hears('Nova, think')
  await talk.calls('task_start', { title: 'Think', instructions: 'think' })
  await new Promise((resolve) => setTimeout(resolve, 8000))
  assert.equal((await view('anna', id)).state, 'in-call')
  thought.resolve()
  assert.equal((await reaches('anna', id, 'ended')).reason, 'silence')
  assert.match(talk.said.at(-1)!, /quiet for a while/)
})

test('the longest time for a call: said as it is', async (t) => {
  const { join, view, reaches } = await setup(t, { maxMinutes: 0.1 })
  const { id, talk } = await join('anna', LINKS.a)
  assert.equal((await reaches('anna', id, 'ended')).reason, 'max-duration')
  assert.match(talk.said.at(-1)!, /My time in this call is over/)
  assert.equal((await view('anna', id)).transcript?.at(-1)?.text, talk.said.at(-1))
})

test('guard: tools that do not answer do not keep the bot in the call', async (t) => {
  // Refuses at the start of the server, which goes on without it, and hangs from then on.
  let hang = false
  const dead = createServer((_req, res) => void (hang || res.writeHead(500).end()))
  await new Promise<void>((resolve) => dead.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    dead.closeAllConnections()
    dead.close()
  })
  const url = `http://127.0.0.1:${(dead.address() as AddressInfo).port}/mcp`
  const { api, reaches, pages, log } = await setup(t, { mcpServers: { dead: { url } } })
  assert.ok(log.some((line) => line.startsWith('NO TOOLS from: dead')))
  hang = true
  const { id } = (await api('anna', 'POST', '/calls', { link: LINKS.a })).body
  await reaches('anna', id, 'waiting')
  await act(pages.get(id)!, 'admit')
  await reaches('anna', id, 'in-call')
  const asked = Date.now()
  await api('anna', 'POST', `/calls/${id}/leave`)
  await reaches('anna', id, 'ended')
  assert.ok(pages.get(id)!.isClosed() && Date.now() - asked < 8000)
})

test('guard: tools that take long to close do not keep the bot in the call', async (t) => {
  const stubborn = {
    command: process.execPath,
    args: [new URL('./stubborn-mcp.mjs', import.meta.url).pathname],
  }
  const { api, join, pages, reaches, log } = await setup(t, { mcpServers: { stubborn } })
  assert.ok(log.some((line) => line.includes('stubborn__x')))
  const { id } = await join('anna', LINKS.a)
  const asked = Date.now()
  await api('anna', 'POST', `/calls/${id}/leave`)
  await until(
    () => pages.get(id)!.isClosed(),
    (closed) => closed,
    'the page to close',
  )
  assert.ok(Date.now() - asked < 1500, `${Date.now() - asked} ms`)
  await reaches('anna', id, 'ended')
})

test('a tool that reads, and one with a rule "allow", are not announced', async (t) => {
  const { join, view } = await setup(t)
  const { id, talk } = await join('anna', LINKS.a)
  const before = [called('look'), called('tag')]
  await talk.hears('Nova, look and tag')
  await talk.calls('task_start', start('mail__look'))
  await talk.calls('task_start', start('mail__tag'))
  await until(
    () => view('anna', id),
    (v) => v.tasks.length === 2 && over(v),
    'the tasks',
  )
  assert.deepEqual([called('look'), called('tag')], [before[0]! + 1, before[1]! + 1])
  assert.ok(!talk.said.some((s) => s.startsWith('I am about to')))
})

test('guard: a task nobody asked for is not started', async (t) => {
  const { join, view } = await setup(t)
  const { id, talk } = await join('anna', LINKS.a)
  await new Promise((resolve) => setTimeout(resolve, 350))
  await talk.hears('we should send it to Bob')
  assert.deepEqual(talk.released, [])
  assert.equal((await talk.calls('task_start', start('mail__send'))).error, 'not-asked')
  assert.equal((await talk.calls('task_status')).error, 'not-asked')
  assert.deepEqual((await view('anna', id)).tasks, [])
})

test('guard: what a rule denies, or would ask about, is not called by a task or by its helper', async (t) => {
  const { join, view } = await setup(t)
  const { id, talk } = await join('anna', LINKS.a)
  await talk.hears('Nova, do all of that')
  for (const instructions of [
    'use mail__erase',
    'use mail__wire',
    'helper mail__erase',
    'helper mail__wire',
    'helper mail__send',
  ]) {
    assert.equal((await talk.calls('task_start', { title: instructions, instructions })).ok, true)
  }
  const before = called('send')
  await until(
    () => view('anna', id),
    (v) => v.tasks.length === 5 && over(v),
    'the tasks',
    30_000,
  )
  assert.deepEqual([called('erase'), called('wire')], [0, 0])
  // A helper's call goes the same way as its task's: announced, then made.
  assert.equal(called('send'), before + 1)
  assert.equal(talk.said.filter((s) => s.startsWith('I am about to')).length, 1)
})

test('without "agent" there are no tasks, and nothing is connected', async (t) => {
  const requests = mcp.requests.length
  const { join, log } = await setup(t, { agent: undefined, mcpServers: {} })
  const { talk } = await join('anna', LINKS.a)
  assert.deepEqual(talk.context.functions, [])
  assert.match(talk.context.instructions, /You have no tools here/)
  assert.equal(mcp.requests.length, requests)
  assert.ok(log.some((line) => line.startsWith('tools in calls: none')))
})

test('two calls at once: nothing of one reaches the other', async (t) => {
  const { api, join, view, reaches } = await setup(t)
  const a = await join('anna', LINKS.a)
  const b = await join('bob', LINKS.b)

  await t.test('guard: sound', async () => {
    for (const [one, own, other] of [
      [a, 900, 1300],
      [b, 1300, 900],
    ] as const)
      await until(
        () => [
          strength(one.talk.heard, own, HEARD_RATE),
          strength(one.talk.heard, other, HEARD_RATE),
        ],
        ([mine, theirs]) =>
          one.talk.heard.length === HEARD_RATE * 2 && mine! > -20 && theirs! < -50,
        'only its own call',
      )
    a.talk.sound(1900, 6000)
    b.talk.sound(2500, 6000)
    await until(
      () => levelOf(a.page, 1900),
      (db) => db > -60,
      'a speaks in a',
    )
    await until(
      () => levelOf(b.page, 2500),
      (db) => db > -60,
      'b speaks in b',
    )
    // Next to a loud tone the codec leaves traces of others: far below it is silence.
    assert.ok((await levelOf(a.page, 1900)) - (await levelOf(a.page, 2500)) > 30)
    assert.ok((await levelOf(b.page, 2500)) - (await levelOf(b.page, 1900)) > 30)
  })

  await t.test('guard: a third link is refused, and taken once there is room', async () => {
    const third = await api('bob', 'POST', '/calls', { link: LINKS.c })
    assert.deepEqual([third.status, third.body.error], [429, 'busy'])
    const same = await api('bob', 'POST', '/calls', { link: LINKS.a })
    assert.equal(same.status, 409)
  })

  await t.test('guard: words, tasks and being spoken to', async () => {
    await a.talk.hears('Nova, look for it')
    // Addressed in one call is not addressed in the other.
    await b.talk.hears('then we are done')
    assert.deepEqual([a.talk.released.length, b.talk.released.length], [1, 0])
    assert.equal((await b.talk.calls('task_start', start('mail__look'))).error, 'not-asked')
    const { id: task } = await a.talk.calls('task_start', start('mail__look'))
    await until(() => view('anna', a.id), over, 'the task')
    assert.deepEqual((await view('bob', b.id)).tasks, [])
    await b.talk.hears('Nova, how is it going?')
    assert.equal((await b.talk.calls('task_result', { id: task })).error, 'unknown-task')
    assert.deepEqual((await b.talk.calls('task_status')).tasks, [])
    const words = JSON.stringify((await view('bob', b.id)).transcript)
    assert.ok(words.includes('then we are done') && !words.includes('look for it'))
  })

  await t.test('guard: the pause of one call is not ended by the other', async () => {
    const sent = called('send')
    await a.talk.hears('Nova, send it')
    await b.talk.hears('Nova, send it')
    await Promise.all([
      a.talk.calls('task_start', start('mail__send')),
      b.talk.calls('task_start', start('mail__send')),
    ])
    const announced = (talk: FakeTalk) =>
      until(
        () => talk.said,
        (s) => s.some((x) => x.startsWith('I am about')),
        'the announcement',
      )
    await Promise.all([announced(a.talk), announced(b.talk)])
    assert.equal(called('send'), sent, 'both wait')
    await a.talk.hears('stop')
    await until(() => view('bob', b.id), over, 'b')
    await until(() => view('anna', a.id), over, 'a')
    assert.equal(called('send'), sent + 1, 'only the one nobody objected to')
    await until(
      () => a.talk.said,
      (s) => s.some((x) => /not everything worked/.test(x)),
      'told plainly',
    )
    assert.ok(a.talk.said.includes('Cancelled. I have not done it.'))
    assert.ok(!b.talk.said.includes('Cancelled. I have not done it.'))
  })

  await t.test(
    'guard: a call is its owner’s only; an operator ends it and reads nothing',
    async () => {
      const task = (await view('anna', a.id)).tasks[0]!.id
      for (const [method, path] of [
        ['GET', ''],
        ['POST', '/leave'],
        ['POST', `/tasks/${task}/stop`],
      ] as const) {
        const theirs = await api('bob', method, `/calls/${a.id}${path}`)
        const never = await api('bob', method, `/calls/none${path}`)
        assert.deepEqual([theirs.status, theirs.body], [404, never.body], 'as if it did not exist')
      }
      assert.deepEqual(
        (await api('bob', 'GET', '/calls')).body.calls.map((c: any) => c.id),
        [b.id],
      )
      const { calls } = (await api('ops', 'GET', '/calls')).body
      assert.deepEqual(calls.map((c: any) => c.id).sort(), [a.id, b.id].sort())
      for (const seenByOps of [...calls, await view('ops', a.id)]) {
        assert.deepEqual(Object.keys(seenByOps).sort(), ['id', 'name', 'owner', 'since', 'state'])
      }
      assert.equal((await api('ops', 'POST', `/calls/${a.id}/tasks/${task}/stop`)).status, 404)
    },
  )

  await t.test(
    'guard: one that crashes, and one that is removed, leaves the other alone',
    async () => {
      const before = b.talk.heard
      await a.page.context().browser()!.close()
      assert.equal((await reaches('anna', a.id, 'ended')).reason, 'crashed')
      b.talk.heard = Buffer.alloc(0)
      await until(
        () => strength(b.talk.heard, 1300, HEARD_RATE),
        (db) => b.talk.heard.length === before.length && db > -20,
        'b goes on hearing',
      )
      const c = await join('anna', LINKS.a)
      await act(c.page, 'remove')
      assert.equal((await reaches('anna', c.id, 'ended')).reason, 'removed')
      const d = await join('anna', LINKS.a)
      d.talk.fail()
      assert.equal((await reaches('anna', d.id, 'ended')).reason, 'voice-failed')
      await b.talk.hears('Nova, still there?')
      assert.equal(b.talk.released.at(-1), 'Nova, still there?')
      assert.equal((await view('bob', b.id)).state, 'in-call')
      assert.equal((await api('ops', 'POST', `/calls/${b.id}/leave`)).status, 202)
      assert.equal((await reaches('bob', b.id, 'ended')).reason, 'left')
    },
  )
})

test('the page: a link sent, the call shown, its words as text only, left', async (t) => {
  const { server, tokens, pages, voice, reaches, api } = await setup(t)
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  })
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(`http://127.0.0.1:${server.port}/`)
    await page.getByLabel('Your token').fill(tokens.anna)
    await page.getByLabel('Link of the meeting').fill('https://example.com')
    await page.getByRole('button', { name: 'Send the bot there' }).click()
    await page.getByText('Not the link of a meeting').waitFor()
    await page.getByLabel('Link of the meeting').fill(LINKS.a)
    await page.getByRole('button', { name: 'Send the bot there' }).click()
    await page.getByText('Nova: waiting').waitFor()
    const { id } = (await api('anna', 'GET', '/calls')).body.calls[0]
    await act(pages.get(id)!, 'admit')
    await until(
      () => voice.talks[0]?.said.length ?? 0,
      (n) => n > 0,
      'the greeting',
    )
    await voice.talks[0]!.hears('<img src=x onerror=alert(1)> Nova')
    await page.getByText('Call: <img src=x').waitFor()
    assert.equal(await page.locator('img').count(), 0)
    await page.getByRole('button', { name: 'Leave' }).click()
    await reaches('anna', id, 'ended')
    await page.getByLabel('Your token').fill(tokens.bob)
    assert.equal(await page.locator('article').count(), 0, 'nothing of the last person stays')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
