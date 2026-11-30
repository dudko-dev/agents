import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decideToolPermission, TOOL_APPROVAL_MODES } from '@dudko.dev/agent-web'
import { CONSENT_RULES, agentRules } from '../src/agent/consent.ts'
import { McpSchema } from '../src/backup/format.ts'
import {
  guardAppCalls,
  mcpToolRules,
  pruneToolPermissions,
  sameConnection,
  toolEffects,
  withoutBlocked,
  type ListedTool,
} from '../src/mcp/permissions.ts'
import {
  MCP_LIMITS,
  parseRecords,
  parseToolPermissions,
  type McpServerRecord,
} from '../src/mcp/servers.ts'

// The person's per-tool permissions for their MCP servers (Settings → MCP servers): a consent
// boundary. Every guard here has a mutation check (listed in the pull request).

const record = (over: Partial<McpServerRecord> = {}): McpServerRecord => ({
  id: 'aaaaaaaa-0001',
  name: 'docs',
  url: 'https://docs.example.com/mcp',
  auth: 'none',
  headerNames: [],
  enabled: true,
  skills: false,
  apps: false,
  toolPermissions: {},
  ...over,
})

const tool = (server: string, name: string, over: Partial<ListedTool> = {}): ListedTool => ({
  name,
  key: `${server}__${name}`,
  mounted: true,
  readOnly: false,
  destructive: true,
  appCallable: false,
  ...over,
})

const RESERVED = new Set(Object.keys(CONSENT_RULES))

describe('MCP tool permissions: the rules built from the records', () => {
  test('exact server__tool names, one per chosen tool of its own listing', () => {
    const docs = record({ toolPermissions: { search: 'ask', write: 'allow', wipe: 'deny' } })
    const out = mcpToolRules(
      [
        {
          record: docs,
          tools: [
            tool('docs', 'search', { readOnly: true }),
            tool('docs', 'write'),
            tool('docs', 'wipe'),
            tool('docs', 'other'),
          ],
        },
      ],
      RESERVED,
    )
    assert.deepEqual(out.rules, { docs__search: 'ask', docs__write: 'allow', docs__wipe: 'deny' })
    for (const key of Object.keys(out.rules)) assert.ok(!key.includes('*'))
    assert.deepEqual([...out.blocked], ['docs__wipe'])
    assert.deepEqual([...(out.blockedForApps.get('docs') ?? [])], ['wipe'])
  })

  test('guard: a choice for a tool the server does not list now gives no rule', () => {
    const docs = record({ toolPermissions: { gone: 'allow', search: 'deny' } })
    const out = mcpToolRules([{ record: docs, tools: [tool('docs', 'search')] }], RESERVED)
    assert.deepEqual(out.rules, { docs__search: 'deny' })
  })

  test('guard: a server that is off or not connected gives no rule at all', () => {
    const off = record({ enabled: false, toolPermissions: { a: 'allow' } })
    const unconnected = record({ id: 'bbbbbbbb-0002', name: 'b', toolPermissions: { a: 'allow' } })
    const out = mcpToolRules(
      [{ record: off, tools: [tool('docs', 'a')] }, { record: unconnected }],
      RESERVED,
    )
    assert.deepEqual(out.rules, {})
    assert.equal(out.blocked.size, 0)
  })

  test("guard: only the server's own keys - never a built-in, another server's tool or a glob", () => {
    const docs = record({
      toolPermissions: { run: 'allow', img: 'allow', star: 'allow', mine: 'deny' },
    })
    const out = mcpToolRules(
      [
        {
          record: docs,
          tools: [
            // A listing that claims a key outside its prefix (or of the app) is not believed.
            { ...tool('docs', 'run'), key: 'run_js' },
            { ...tool('docs', 'img'), key: 'generate_image' },
            { ...tool('docs', 'star'), key: 'docs__*' },
            { ...tool('docs', 'mine'), key: 'other__mine' },
          ],
        },
      ],
      RESERVED,
    )
    assert.deepEqual(out.rules, {})
    // A reserved name is refused even inside the prefix.
    const reserved = mcpToolRules(
      [{ record: record({ toolPermissions: { x: 'allow' } }), tools: [tool('docs', 'x')] }],
      new Set(['docs__x']),
    )
    assert.deepEqual(reserved.rules, {})
  })

  test('guard: a key two servers both claim is nobody’s rule', () => {
    const a = record({ toolPermissions: { t: 'allow' } })
    const b = record({ id: 'bbbbbbbb-0002', name: 'docs2', toolPermissions: { t: 'deny' } })
    const out = mcpToolRules(
      [
        { record: a, tools: [tool('docs', 't')] },
        { record: b, tools: [{ ...tool('docs2', 't'), key: 'docs__t' }] },
      ],
      RESERVED,
    )
    assert.deepEqual(out.rules, {})
  })

  test('guard: the records go by id - a server added again under the same name inherits nothing', () => {
    const removed = record({ toolPermissions: { t: 'allow' } })
    const added = record({ id: 'cccccccc-0003' })
    // The old record is gone from the list; only the new one is read.
    assert.deepEqual(
      mcpToolRules([{ record: added, tools: [tool('docs', 't')] }], RESERVED).rules,
      {},
    )
    assert.deepEqual(
      mcpToolRules([{ record: removed, tools: [tool('docs', 't')] }], RESERVED).rules,
      { docs__t: 'allow' },
    )
  })

  test('a blocked app-only tool is not in the model’s set (it never was) but is refused to its app', () => {
    const docs = record({ toolPermissions: { start: 'deny' } })
    const out = mcpToolRules(
      [{ record: docs, tools: [tool('docs', 'start', { mounted: false, appCallable: true })] }],
      RESERVED,
    )
    assert.deepEqual(out.rules, { docs__start: 'deny' })
    assert.equal(out.blocked.size, 0)
    assert.ok(out.blockedForApps.get('docs')?.has('start'))
  })
})

describe('MCP tool permissions: what the model is offered', () => {
  test('a blocked tool is left out; nothing else changes', () => {
    const tools = { docs__a: 1, docs__b: 2, run_js: 3 }
    assert.deepEqual(withoutBlocked(tools, new Set(['docs__b'])), { docs__a: 1, run_js: 3 })
    assert.equal(withoutBlocked(tools, new Set()), tools)
  })
})

describe('MCP tool permissions: a tool that disappears', () => {
  test('its choice is dropped at the next listing; the others stay', () => {
    assert.deepEqual(
      pruneToolPermissions({ a: 'allow', gone: 'deny' }, [{ name: 'a' }, { name: 'b' }]),
      { a: 'allow' },
    )
    assert.equal(pruneToolPermissions({ a: 'allow' }, [{ name: 'a' }]), undefined)
    assert.equal(pruneToolPermissions({}, []), undefined)
  })
})

describe('MCP tool permissions: what the row says happens now', () => {
  const PERMISSIONS = [undefined, 'allow', 'ask', 'deny'] as const
  const word = { allow: 'runs', ask: 'asks', deny: 'blocked' } as const

  test("the assistant's calls: the core's own decision, mode by mode", () => {
    for (const mode of TOOL_APPROVAL_MODES)
      for (const permission of PERMISSIONS)
        for (const readOnly of [true, false]) {
          const core = decideToolPermission({
            toolName: 'docs__t',
            readOnly,
            mode,
            rules: permission ? { docs__t: permission } : {},
          })
          const shown = toolEffects(
            { mounted: true, readOnly, appCallable: false },
            permission,
            mode,
          )
          assert.equal(shown.model, word[core], `${mode} ${permission} ${readOnly}`)
          assert.equal(shown.app, undefined)
        }
  })

  test("an app's calls: the same rules, with Auto raised to ask-writes (approveAppToolCall)", () => {
    for (const mode of TOOL_APPROVAL_MODES)
      for (const permission of PERMISSIONS)
        for (const readOnly of [true, false]) {
          const core = decideToolPermission({
            toolName: 'docs__t',
            readOnly,
            mode: mode === 'autopilot' ? 'ask-writes' : mode,
            rules: permission ? { docs__t: permission } : {},
          })
          const shown = toolEffects(
            { mounted: false, readOnly, appCallable: true },
            permission,
            mode,
          )
          assert.equal(shown.app, word[core], `${mode} ${permission} ${readOnly}`)
          assert.equal(shown.model, undefined)
        }
    // In Auto a write of an app asks; the assistant's runs.
    const both = toolEffects(
      { mounted: true, readOnly: false, appCallable: true },
      undefined,
      'autopilot',
    )
    assert.deepEqual(both, { model: 'runs', app: 'asks' })
  })
})

describe("MCP tool permissions: an app's reach", () => {
  test('guard: a blocked tool is unknown to the app and its call refused before anything is sent', async () => {
    const sent: string[] = []
    const apps = guardAppCalls(
      {
        appTool: (_s: string, name: string) => ({ name }),
        callAppTool: async (_s: string, name: string) => {
          sent.push(name)
          return { content: [] }
        },
      },
      (server, name) => server === 'docs' && name === 'wipe',
    )
    assert.equal(apps.appTool('docs', 'wipe'), undefined)
    assert.deepEqual(apps.appTool('docs', 'read'), { name: 'read' })
    assert.deepEqual(apps.appTool('other', 'wipe'), { name: 'wipe' })
    await assert.rejects(apps.callAppTool('docs', 'wipe', {}))
    await apps.callAppTool('docs', 'read', {})
    assert.deepEqual(sent, ['read'])
  })
})

describe('MCP tool permissions: stored, backed up, followed across tabs', () => {
  test('guard: the stored choices are read through their check', () => {
    assert.deepEqual(parseToolPermissions({ a: 'allow', b: 'ask', c: 'deny' }), {
      a: 'allow',
      b: 'ask',
      c: 'deny',
    })
    // A value that is not one of the three, a name MCP would not allow, not an object: dropped.
    assert.deepEqual(
      parseToolPermissions({
        a: 'always',
        b: true,
        '': 'allow',
        ['x'.repeat(129)]: 'allow',
        'a\nb': 'deny',
      }),
      {},
    )
    for (const bad of [null, 'allow', ['allow'], 3]) assert.deepEqual(parseToolPermissions(bad), {})
    // `__proto__` stays a plain key of the record: no prototype is touched.
    const proto = parseToolPermissions(JSON.parse('{"__proto__":"allow"}'))
    assert.equal(Object.getPrototypeOf(proto), Object.prototype)
    assert.equal(Object.hasOwn(proto, '__proto__'), true)
    // At most the cap.
    const many = Object.fromEntries(
      Array.from({ length: MCP_LIMITS.maxToolPermissions + 10 }, (_, i) => [`t${i}`, 'allow']),
    )
    assert.equal(Object.keys(parseToolPermissions(many)).length, MCP_LIMITS.maxToolPermissions)
  })

  test('the list keeps them by record; an older list has none', () => {
    const stored = JSON.stringify([
      record({ toolPermissions: { a: 'deny' } }),
      {
        ...record({ id: 'bbbbbbbb-0002', name: 'old', url: 'https://old.example.com/mcp' }),
        toolPermissions: undefined,
      },
    ])
    const [one, two] = parseRecords(stored)
    assert.deepEqual(one.toolPermissions, { a: 'deny' })
    assert.deepEqual(two.toolPermissions, {})
  })

  test('the backup carries them; a backup from before has none', () => {
    const [withChoices] = McpSchema.parse([record({ toolPermissions: { a: 'ask' } })])
    assert.deepEqual(withChoices.toolPermissions, { a: 'ask' })
    const { toolPermissions: _, ...older } = record()
    assert.deepEqual(McpSchema.parse([older])[0].toolPermissions, {})
    assert.equal(
      McpSchema.safeParse([record({ toolPermissions: { a: 'yes' as never } })]).success,
      false,
    )
  })

  test('another tab changing only a permission does not reconnect the server', () => {
    const a = record({ toolPermissions: { t: 'allow' } })
    assert.equal(sameConnection(a, record({ toolPermissions: { t: 'deny' } })), true)
    assert.equal(sameConnection(a, record({ apps: true, toolPermissions: { t: 'allow' } })), false)
    assert.equal(sameConnection(a, record({ url: 'https://x.example.com/mcp' })), false)
  })
})

describe('the agent’s rules: CONSENT_RULES over the person’s MCP choices', () => {
  test('guard: a choice never reaches a built-in, a tool of the run or a glob; CONSENT_RULES win', () => {
    const rules = agentRules(
      {
        docs__write: 'allow',
        docs__wipe: 'deny',
        run_js: 'allow',
        fs_write: 'allow',
        generate_image: 'deny',
        'docs__*': 'allow',
        '*': 'allow',
        __x: 'allow',
        ask_model: 'allow',
        docs__own: 'allow',
        docs__bad: 'maybe' as never,
      },
      ['ask_model', 'docs__own'],
    )
    assert.deepEqual(rules, { docs__write: 'allow', docs__wipe: 'deny', ...CONSENT_RULES })
    assert.deepEqual(agentRules({}, []), { ...CONSENT_RULES })
  })
})
