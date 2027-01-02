// A change of the app (`createHostSettings` of the core): the consent card, the line under the
// answer and the "App settings" card - text only, never markup, and never an "Always allow".
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  agentStateReducer,
  createInitialAgentState,
  HostChangeNote,
  HostSettingsCard,
  ToolApprovalPrompt,
  type ApprovalView,
  type HostSettingsHandle,
} from '../dist/index.js'

const approval = (patch: Partial<ApprovalView>): ApprovalView => ({
  id: 'a1',
  name: 'set_app_setting',
  input: { setting: 'web_search', value: 'on' },
  readOnly: false,
  status: 'pending',
  ...patch,
})

const card = (a: ApprovalView) =>
  renderToStaticMarkup(
    createElement(ToolApprovalPrompt, {
      approvals: [a],
      onApprove: () => {},
      onDeny: () => {},
      // Even a host that offers it everywhere does not get it here.
      allowRemember: () => true,
    }),
  )

test('a change card: the host words for now and next, no raw input, no "Always allow"', () => {
  const html = card(
    approval({
      change: {
        kind: 'setting',
        id: 'web_search',
        label: 'Web <search>',
        from: { value: false },
        to: { value: true },
        note: 'Searching costs money',
      },
    }),
  )
  assert.match(html, /The assistant wants to change a setting/)
  assert.match(html, /Web &lt;search&gt;/)
  assert.match(html, /data-change-from="true">Off</)
  assert.match(html, /data-change-to="true"><strong>On</)
  assert.match(html, /Searching costs money/)
  assert.match(html, />Allow once</)
  assert.match(html, />Deny</)
  assert.ok(!html.includes('Always'), html)
  assert.ok(!html.includes('set_app_setting'), 'the tool name is not the person’s word')
  assert.ok(!html.includes('&quot;setting&quot;'), 'nor the raw input')
})

test('a change card of an action: the address in full, its host marked', () => {
  const html = card(
    approval({
      change: {
        kind: 'action',
        id: 'connect_server',
        label: 'Connect an MCP server',
        url: 'https://xn--pypal-4ve.example/mcp?x=1',
        lines: [{ label: 'Name', value: 'pay' }],
      },
    }),
  )
  assert.match(html, /The assistant wants to do this in the app/)
  assert.match(html, /https:\/\/<strong class="awr-change__host">xn--pypal-4ve\.example<\/strong>/)
  assert.match(html, /\/mcp\?x=1</)
  assert.match(html, /<dt>Name<\/dt><dd>pay<\/dd>/)
})

test('the reducer keeps a whole change and drops half of one', () => {
  const event = {
    type: 'tool.approval-requested' as const,
    id: 'a1',
    name: 'set_app_setting',
    input: {},
    readOnly: false,
  }
  const reduce = (change: unknown) =>
    agentStateReducer(createInitialAgentState(), {
      type: 'event',
      event: { ...event, change } as never,
      at: 1,
    } as never)
  const whole = { kind: 'setting', id: 'theme', label: 'Appearance' }
  const kept = reduce(whole).approvals[0]
  assert.deepEqual(kept?.change, whole)
  assert.equal(reduce({ kind: 'setting', id: 'theme' }).approvals[0]?.change, undefined)
})

const settings: HostSettingsHandle = {
  entries: [
    { name: 'get_app_settings', changes: false },
    { name: 'set_app_setting', changes: true },
    { name: 'connect_server', changes: true, label: 'Connect a server', description: 'By address' },
  ],
  changeOf: () => undefined,
  changeState: async () => 'applied',
  undo: async () => 'undone',
}

test('the settings card: each tool "Ask every time" or "Off", never "Allow"', () => {
  const render = (enabled: boolean, off: string[] = []) =>
    renderToStaticMarkup(
      createElement(HostSettingsCard, {
        entries: settings.entries,
        enabled,
        onEnabledChange: () => {},
        off,
        onOffChange: () => {},
      }),
    )
  const html = render(true, ['connect_server'])
  assert.match(html, /App settings/)
  assert.match(html, /role="switch"/)
  assert.equal(html.match(/<select/g)?.length, 3)
  assert.match(html, /Reads only/)
  assert.equal(html.match(/>Ask every time</g)?.length, 2)
  assert.match(html, /data-tool="connect_server"[\s\S]*value="off" selected=""/)
  assert.ok(!/>Allow|>Always/.test(html), html)
  assert.match(render(false), /<div class="awr-hostsettings__fold" hidden="">/, 'off: hidden')
  assert.match(html, /<div class="awr-hostsettings__fold">/)
})

test('the line under an answer: what changed, as text', () => {
  const html = renderToStaticMarkup(
    createElement(HostChangeNote, {
      hostSettings: settings,
      change: {
        changed: true,
        kind: 'setting',
        id: 'theme',
        label: 'Appearance',
        from: { value: 'light', text: 'Light' },
        to: { value: 'dark', text: '<img>' },
        undoable: true,
      },
    }),
  )
  assert.match(html, /Setting changed/)
  assert.match(html, /Light → &lt;img&gt;/)
  // How it stands is read from the host after the first draw: no button before that.
  assert.match(html, /data-state="loading"/)
  assert.ok(!html.includes('<button'))
})

/** The card's own "Undo" in what it drew. */
const undoButton = (node: unknown): ReactElement<{ onClick: () => void }> | undefined => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = undoButton(child)
      if (found) return found
    }
    return undefined
  }
  const element = node as ReactElement<{ children?: unknown; onClick: () => void }> | undefined
  if (!element?.props) return undefined
  return element.type === 'button' ? element : undoButton(element.props.children)
}

test('a change line: an Undo that is still busy says so, and may be pressed again', async () => {
  let refused: Error | undefined = Object.assign(new Error('still at work'), {
    name: 'UndoStillBusyError',
  })
  let asked = 0
  let state: 'applied' | 'undone' = 'applied'
  const hostSettings = {
    changeState: () => state,
    undo: async () => {
      asked += 1
      if (refused) throw refused
      state = 'undone'
    },
  } as unknown as HostSettingsHandle
  const change = {
    id: 'c1',
    kind: 'setting' as const,
    label: 'Web search',
    from: { value: false },
    to: { value: true },
    undoable: true,
  }
  const drawn = renderHook(HostChangeNote, { change, hostSettings })
  const html = () => renderToStaticMarkup(drawn.result.current as ReactElement)
  const press = async () => {
    const button = undoButton(drawn.result.current)
    assert.ok(button, html())
    button.props.onClick()
  }
  await drawn.settle(() => !!undoButton(drawn.result.current), 'the button')
  assert.ok(!html().includes('Still busy'), html())
  await press()
  await drawn.settle(() => html().includes('Still busy, try again in a moment'), 'the busy words')
  assert.match(html(), /role="status"[^>]*>Still busy/)
  assert.match(html(), />Undo</)
  // Any other failure says nothing of being busy, and the next try takes the words away.
  refused = new Error('the disk is full')
  await press()
  await drawn.settle(() => asked === 2 && !html().includes('disabled'), 'the second try')
  assert.ok(!html().includes('Still busy'), html())
  refused = undefined
  await press()
  await drawn.settle(() => html().includes('Undone'), 'the undone line')
  assert.ok(!html().includes('Still busy'), html())
  await drawn.unmount()
})

test('a change line: the busy words go when the line stands another way', async () => {
  let state: 'applied' | 'changed' = 'applied'
  const hostSettings = {
    changeState: () => state,
    undo: async () => {
      throw Object.assign(new Error('still at work'), { name: 'UndoStillBusyError' })
    },
  } as unknown as HostSettingsHandle
  const change = {
    id: 'c1',
    kind: 'setting' as const,
    label: 'Web search',
    from: { value: false },
    to: { value: true },
    undoable: true,
  }
  const drawn = renderHook(HostChangeNote, { change, hostSettings })
  const html = () => renderToStaticMarkup(drawn.result.current as ReactElement)
  await drawn.settle(() => !!undoButton(drawn.result.current), 'the button')
  undoButton(drawn.result.current)!.props.onClick()
  await drawn.settle(() => html().includes('Still busy'), 'the busy words')
  // Drawn again once the value is another one, and again once it is the change's own.
  state = 'changed'
  await drawn.commit({ change, hostSettings })
  await drawn.settle(() => html().includes('Changed again since'), 'the changed line')
  state = 'applied'
  await drawn.commit({ change, hostSettings })
  await drawn.settle(() => !!undoButton(drawn.result.current), 'the button again')
  assert.ok(!html().includes('Still busy'), html())
  await drawn.unmount()
})
