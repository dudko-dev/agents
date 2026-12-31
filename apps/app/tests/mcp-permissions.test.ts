import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  appGrantKey,
  createAgent,
  decideToolPermission,
  ToolDeniedError,
  TOOL_APPROVAL_MODES,
} from '@dudko.dev/agent-web'
import { MockLanguageModelV4 } from 'ai/test'
import { CONSENT_RULES, agentRules } from '../src/agent/consent.ts'
import { McpSchema } from '../src/backup/format.ts'
import {
  TOOL_GROUPS,
  adoptKeyChoices,
  allowNeedsWarning,
  allowWarningCount,
  choiceCounts,
  choicesAfterListing,
  effectCounts,
  guardAppCalls,
  isDestructive,
  mcpToolRules,
  pickerValue,
  pruneToolPermissions,
  sameConnection,
  strictestOf,
  toolEffects,
  toolGroup,
  unlistedChoices,
  withoutBlocked,
  type ListedTool,
} from '../src/mcp/permissions.ts'
import {
  MCP_LIMITS,
  parseRecords,
  parseToolPermissions,
  toolPermissionProblem,
  toolPermissionsProblem,
  withToolPermissions,
  type McpServerRecord,
  type McpToolPermission,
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
    // What each row is told: the rule its key gets.
    const rows = out.outcomes.get(docs.id)!
    assert.deepEqual(rows.get('write'), { rule: 'allow', appBlocked: false, shared: false })
    assert.deepEqual(rows.get('wipe'), { rule: 'deny', appBlocked: true, shared: false })
    assert.deepEqual(rows.get('other'), { appBlocked: false, shared: false })
  })

  test('guard: a choice for a tool the server does not list now gives no rule', () => {
    const docs = record({ toolPermissions: { gone: 'deny', search: 'deny' } })
    const out = mcpToolRules([{ record: docs, tools: [tool('docs', 'search')] }], RESERVED)
    assert.deepEqual(out.rules, { docs__search: 'deny' })
    assert.deepEqual([...(out.blockedForApps.get('docs') ?? [])], ['search'])
  })

  test('guard: a server that is off or not connected gives no rule at all', () => {
    const off = record({ enabled: false, toolPermissions: { a: 'deny' } })
    const unconnected = record({ id: 'bbbbbbbb-0002', name: 'b', toolPermissions: { a: 'deny' } })
    const out = mcpToolRules(
      [{ record: off, tools: [tool('docs', 'a')] }, { record: unconnected }],
      RESERVED,
    )
    assert.deepEqual(out.rules, {})
    assert.equal(out.blocked.size, 0)
    assert.equal(out.blockedForApps.size, 0)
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
    assert.equal(out.blocked.size, 0)
    // The app's refusal goes by the tool's own name: no key can widen it.
    assert.deepEqual([...(out.blockedForApps.get('docs') ?? [])], ['mine'])
    // A reserved name is refused even inside the prefix.
    const reserved = mcpToolRules(
      [{ record: record({ toolPermissions: { x: 'allow' } }), tools: [tool('docs', 'x')] }],
      new Set(['docs__x']),
    )
    assert.deepEqual(reserved.rules, {})
  })

  test('guard: a key several tools claim gets the strictest of their choices, never none', () => {
    // Two tools of ONE server on one key (a listing written by hand; the core gives each its own).
    const shared = (choices: Record<string, 'allow' | 'ask' | 'deny'>) =>
      mcpToolRules(
        [
          {
            record: record({ toolPermissions: choices }),
            tools: [
              { ...tool('docs', 'a.b', { mounted: false, appCallable: true }), key: 'docs__a_b' },
              tool('docs', 'a_b'),
            ],
          },
        ],
        RESERVED,
      )
    const blocked = shared({ a_b: 'deny' })
    assert.deepEqual(blocked.rules, { docs__a_b: 'deny' })
    // The mounted one is left out of the model's set, whichever claimant chose the block...
    assert.deepEqual([...blocked.blocked], ['docs__a_b'])
    // ...and each row says so - and that the key is shared.
    assert.deepEqual(blocked.outcomes.get(record().id)!.get('a.b'), {
      rule: 'deny',
      appBlocked: false,
      shared: true,
    })
    assert.deepEqual(shared({ 'a.b': 'deny', a_b: 'allow' }).rules, { docs__a_b: 'deny' })
    assert.deepEqual(shared({ 'a.b': 'ask' }).rules, { docs__a_b: 'ask' })
    assert.deepEqual(shared({ 'a.b': 'ask', a_b: 'allow' }).rules, { docs__a_b: 'ask' })
    // An allow loosens only when every claimant chose it: "By mode" is stricter than allow.
    assert.deepEqual(shared({ a_b: 'allow' }).rules, {})
    assert.deepEqual(shared({ 'a.b': 'allow', a_b: 'allow' }).rules, { docs__a_b: 'allow' })
    // The app's refusal is by name: the blocked app-only tool is refused, the other is not.
    const app = shared({ 'a.b': 'deny' })
    assert.deepEqual([...(app.blockedForApps.get('docs') ?? [])], ['a.b'])
    assert.deepEqual(strictestOf([]), undefined)
    assert.deepEqual(strictestOf([undefined, 'allow']), undefined)
  })

  test('guard: across two servers too - one key, the strictest choice', () => {
    const a = record({ toolPermissions: { t: 'allow' } })
    const b = record({ id: 'bbbbbbbb-0002', name: 'docs2', toolPermissions: { t: 'deny' } })
    const out = mcpToolRules(
      [
        { record: a, tools: [tool('docs', 't')] },
        // A key outside the claimant's own prefix: no rule at all for that key.
        { record: b, tools: [{ ...tool('docs2', 't'), key: 'docs__t' }] },
      ],
      RESERVED,
    )
    assert.deepEqual(out.rules, {})
    assert.deepEqual([...(out.blockedForApps.get('docs2') ?? [])], ['t'])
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
  test('guard: its "Always allow" goes; its "Always ask" and "Block" stay (no rule while it is gone)', () => {
    assert.deepEqual(
      pruneToolPermissions({ a: 'allow', gone: 'allow', held: 'deny', asked: 'ask' }, [
        { name: 'a' },
        { name: 'b' },
      ]),
      { a: 'allow', held: 'deny', asked: 'ask' },
    )
    assert.equal(pruneToolPermissions({ a: 'allow', held: 'deny' }, [{ name: 'a' }]), undefined)
    assert.equal(pruneToolPermissions({}, []), undefined)
    assert.deepEqual(unlistedChoices({ a: 'allow', held: 'deny' }, [{ name: 'a' }]), ['held'])
    // Kept, but no rule for it until the server lists it again.
    const docs = record({ toolPermissions: { held: 'deny' } })
    assert.deepEqual(
      mcpToolRules([{ record: docs, tools: [tool('docs', 'a')] }], RESERVED).rules,
      {},
    )
    assert.deepEqual(
      mcpToolRules([{ record: docs, tools: [tool('docs', 'held')] }], RESERVED).rules,
      { docs__held: 'deny' },
    )
  })
})

/** An app's call of `docs__t`, as the React package's frame asks the gate. */
const appCall = (readOnly: boolean) => ({
  tool: 'docs__t',
  toolName: 't',
  server: 'docs',
  serverId: 'conn-1',
  resourceUri: 'ui://docs/app.html',
  input: {},
  readOnly,
})

/** What a real agent's gate does with an app's call: runs, asks first, or refuses. */
const appGate = async (
  mode: (typeof TOOL_APPROVAL_MODES)[number],
  rule: 'allow' | 'ask' | 'deny' | undefined,
  readOnly: boolean,
  grants?: Set<string>,
): Promise<'runs' | 'asks' | 'blocked'> => {
  let asked = false
  const agent = await createAgent({
    model: new MockLanguageModelV4({ provider: 'test', modelId: 'gate' }),
    toolMode: 'native',
    toolApproval: {
      mode,
      rules: rule ? { docs__t: rule } : {},
      onRequest: () => {
        asked = true
        return true
      },
    },
  })
  try {
    await agent.approveAppToolCall(
      appCall(readOnly),
      undefined,
      undefined,
      grants ? { remembered: grants } : undefined,
    )
  } catch (err) {
    assert.ok(err instanceof ToolDeniedError, String(err))
    assert.equal(asked, false, 'a refusal that asked first')
    return 'blocked'
  }
  return asked ? 'asks' : 'runs'
}

describe('MCP tool permissions: what the row says happens now', () => {
  const RULES = [undefined, 'allow', 'ask', 'deny'] as const
  const word = { allow: 'runs', ask: 'asks', deny: 'blocked' } as const

  test("the assistant's calls: the core's own decision, mode by mode", () => {
    for (const mode of TOOL_APPROVAL_MODES)
      for (const rule of RULES)
        for (const readOnly of [true, false]) {
          const core = decideToolPermission({
            toolName: 'docs__t',
            readOnly,
            mode,
            rules: rule ? { docs__t: rule } : {},
          })
          const shown = toolEffects(
            { mounted: true, readOnly, appCallable: false },
            { ...(rule ? { rule } : {}), appBlocked: false },
            mode,
          )
          assert.equal(shown.model, word[core], `${mode} ${rule} ${readOnly}`)
          assert.equal(shown.app, undefined)
        }
  })

  test("an app's calls: what a real agent's approveAppToolCall does, mode by mode", async () => {
    for (const mode of TOOL_APPROVAL_MODES)
      for (const rule of RULES)
        for (const readOnly of [true, false]) {
          const shown = toolEffects(
            { mounted: false, readOnly, appCallable: true },
            { ...(rule ? { rule } : {}), appBlocked: false },
            mode,
          )
          assert.equal(
            shown.app,
            await appGate(mode, rule, readOnly),
            `${mode} ${rule} ${readOnly}`,
          )
          assert.equal(shown.model, undefined)
        }
    // A tool the person blocked is refused to its app by name, whatever its key's rule says.
    for (const mode of TOOL_APPROVAL_MODES)
      assert.deepEqual(
        toolEffects(
          { mounted: true, readOnly: true, appCallable: true },
          { rule: 'allow', appBlocked: true },
          mode,
        ).app,
        'blocked',
      )
  })

  test("guard: a per-tool rule reaches an app's calls - 'deny' refuses, 'ask' asks even under Auto", async () => {
    // Auto asks an app nothing (the merged gate)...
    assert.equal(await appGate('autopilot', undefined, false), 'runs')
    // ...but the person's rule for the tool still decides.
    assert.equal(await appGate('autopilot', 'deny', true), 'blocked')
    assert.equal(await appGate('autopilot', 'ask', true), 'asks')
    assert.equal(await appGate('autopilot', 'ask', false), 'asks')
    for (const readOnly of [true, false]) {
      const app = { mounted: false, readOnly, appCallable: true }
      assert.equal(
        toolEffects(app, { rule: 'deny', appBlocked: false }, 'autopilot').app,
        'blocked',
      )
      assert.equal(toolEffects(app, { rule: 'ask', appBlocked: false }, 'autopilot').app, 'asks')
      assert.equal(toolEffects(app, { appBlocked: false }, 'autopilot').app, 'runs')
    }
  })

  test('guard: "Always ask" set after an app\'s "Always allow" asks - the core decides the rule before any grant', async () => {
    // The page's grant for this app's call, given when the mode asked...
    const grants = new Set([appGrantKey(appCall(false))])
    assert.equal(await appGate('ask-writes', undefined, false, grants), 'runs')
    // ...answers no rule: "Always ask" asks every time, under Auto too; "Block" refuses.
    for (const mode of TOOL_APPROVAL_MODES) {
      assert.equal(await appGate(mode, 'ask', false, grants), 'asks', mode)
      assert.equal(await appGate(mode, 'deny', false, grants), 'blocked', mode)
    }
    // And the row says so, whatever was granted: it reads the rule, never a grant.
    assert.equal(
      toolEffects(
        { mounted: false, readOnly: false, appCallable: true },
        { rule: 'ask', appBlocked: false },
        'autopilot',
      ).app,
      'asks',
    )
  })

  test("the row reads what the tool GETS: a shared key's stricter rule, not the stored choice", () => {
    const docs = record({ toolPermissions: { 'a.b': 'deny', a_b: 'allow' } })
    const out = mcpToolRules(
      [
        {
          record: docs,
          tools: [
            { ...tool('docs', 'a.b', { mounted: false, appCallable: true }), key: 'docs__a_b' },
            tool('docs', 'a_b'),
          ],
        },
      ],
      RESERVED,
    )
    const row = out.outcomes.get(docs.id)!.get('a_b')!
    // Stored "Always allow", but the key's rule is the block: the row says blocked.
    assert.equal(toolEffects(tool('docs', 'a_b'), row, 'autopilot').model, 'blocked')
  })

  test('destructive only where the hint means something; the warning before "Always allow" follows it', () => {
    assert.equal(isDestructive({ destructive: true, readOnly: false }), true)
    assert.equal(isDestructive({ destructive: true, readOnly: true }), false)
    assert.equal(isDestructive({ destructive: false, readOnly: false }), false)
    assert.equal(allowNeedsWarning({ destructive: true, readOnly: true }), false)
    assert.equal(allowNeedsWarning({ destructive: true, readOnly: false }), true)
  })
})

describe("MCP tool permissions: an app's reach", () => {
  test('guard: a blocked tool is unknown to the app and its call refused before anything is sent', async () => {
    const sent: string[] = []
    const apps = guardAppCalls(
      {
        appTool: (_s: string, name: string) => ({ name }),
        callAppTool: async (_s: string, name: string, _args: Record<string, unknown>) => {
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

  test('guard: a choice the list could not keep is refused before it is written', () => {
    assert.equal(toolPermissionProblem({}, 'write', 'allow'), undefined)
    // The names a read drops: too long, empty, with a control character.
    for (const name of ['x'.repeat(MCP_LIMITS.maxToolNameChars + 1), '', 'a\nb', 'a\u007fb'])
      assert.deepEqual(toolPermissionProblem({}, name, 'deny'), { key: 'mcp.perm.badName' })
    assert.equal(
      toolPermissionProblem({}, 'x'.repeat(MCP_LIMITS.maxToolNameChars), 'deny'),
      undefined,
    )
    // At the cap: a new choice is refused; changing one it has, or "By mode", is not.
    const full = Object.fromEntries(
      Array.from({ length: MCP_LIMITS.maxToolPermissions }, (_, i) => [`t${i}`, 'deny' as const]),
    )
    assert.deepEqual(toolPermissionProblem(full, 'new', 'ask'), {
      key: 'mcp.perm.full',
      params: { max: MCP_LIMITS.maxToolPermissions },
    })
    assert.equal(toolPermissionProblem(full, 't3', 'allow'), undefined)
    assert.equal(toolPermissionProblem(full, 'new', undefined), undefined)
    // What it lets through, a read keeps whole.
    assert.deepEqual(parseToolPermissions({ ...full, t3: 'allow' }), { ...full, t3: 'allow' })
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

  test('guard: a backup keeps a server’s choices up to the SAME cap as the list - 1,024 - and no more', () => {
    assert.equal(MCP_LIMITS.maxToolPermissions, 1024)
    const choices = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, 'deny' as const]))
    const at = McpSchema.safeParse([
      record({ toolPermissions: choices(MCP_LIMITS.maxToolPermissions) }),
    ])
    assert.equal(at.success, true)
    const over = McpSchema.safeParse([
      record({ toolPermissions: choices(MCP_LIMITS.maxToolPermissions + 1) }),
    ])
    assert.equal(over.success, false)
    // What the backup takes, the list keeps whole when it is read.
    assert.equal(
      Object.keys(parseToolPermissions(choices(MCP_LIMITS.maxToolPermissions))).length,
      MCP_LIMITS.maxToolPermissions,
    )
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

describe('MCP tool groups (Settings → MCP servers): one group each, a picker over many', () => {
  test('guard: each tool is in exactly ONE group, the first that fits - the risk first', () => {
    const of = (over: Partial<ListedTool> & { app?: string }) =>
      toolGroup({ ...tool('docs', 'x'), ...over })
    // For the app only comes first, whatever the tool does: the assistant is never offered it.
    assert.equal(of({ mounted: false, readOnly: false, destructive: true }), 'app')
    assert.equal(of({ mounted: false, readOnly: true, app: 'ui://docs/app' }), 'app')
    assert.equal(of({ mounted: false, readOnly: false, app: 'ui://docs/app' }), 'app')
    // A tool that writes is in "Changes or deletes data" - with an interface too, never in
    // "Interactive": a group's "Always allow" there must not cover it.
    assert.equal(of({ readOnly: false, app: 'ui://docs/app' }), 'write')
    assert.equal(of({ readOnly: false, destructive: false }), 'write')
    assert.equal(of({ readOnly: false }), 'write')
    // Read-only: with an interface "Interactive", without "Read-only".
    assert.equal(of({ readOnly: true, app: 'ui://docs/app' }), 'interactive')
    assert.equal(of({ readOnly: true }), 'read')
    // The order the card shows them in is the precedence; every tool lands in one of them.
    assert.deepEqual(TOOL_GROUPS, ['app', 'write', 'interactive', 'read'])
    for (const mounted of [true, false])
      for (const readOnly of [true, false])
        for (const app of [undefined, 'ui://docs/app'])
          assert.ok(TOOL_GROUPS.includes(of({ mounted, readOnly, ...(app ? { app } : {}) })))
  })

  test('guard: "Custom" when the tools under a picker differ - and only then', () => {
    const choices: Record<string, McpToolPermission> = { a: 'allow', b: 'allow', c: 'ask' }
    assert.equal(pickerValue(['a', 'b'], choices), 'allow')
    assert.equal(pickerValue(['a', 'c'], choices), 'custom')
    // "By mode" is a choice like the others: a tool without one beside an allowed one differs.
    assert.equal(pickerValue(['a', 'z'], choices), 'custom')
    assert.equal(pickerValue(['y', 'z'], choices), 'mode')
    assert.equal(pickerValue([], choices), 'mode')
    // A choice of a tool outside the set changes nothing of it.
    assert.equal(pickerValue(['c'], choices), 'ask')
    // Own keys only: a name of the prototype holds no choice.
    assert.equal(pickerValue(['toString', 'z'], {}), 'mode')
    // What a Custom picker says instead of what happens now.
    assert.deepEqual([...choiceCounts(['a', 'b', 'c', 'y', 'z'], choices)].sort(), [
      ['allow', 2],
      ['ask', 1],
      ['mode', 2],
    ])
  })

  test('guard: "Always allow" over a set names how many tools that may delete data it covers', () => {
    const set = [
      tool('docs', 'wipe'),
      tool('docs', 'drop'),
      tool('docs', 'note', { destructive: false }),
      // A read-only tool never counts, whatever its hint says.
      tool('docs', 'peek', { readOnly: true, destructive: true }),
    ]
    assert.equal(allowWarningCount(set, {}), 2)
    // One of them allowed already: the warning still names both it covers.
    assert.equal(allowWarningCount(set, { wipe: 'allow' }), 2)
    assert.equal(allowWarningCount(set, { wipe: 'allow', drop: 'deny' }), 2)
    // Every one of them allowed already (each was warned of): no warning.
    assert.equal(allowWarningCount(set, { wipe: 'allow', drop: 'allow' }), 0)
    // None that may delete data: none.
    assert.equal(allowWarningCount(set.slice(2), {}), 0)
    assert.equal(allowWarningCount([], {}), 0)
  })

  test("what a group's line says happens now: how many run, ask or are refused", () => {
    const mixed = [
      { ...tool('docs', 'read', { readOnly: true, appCallable: true }), appBlocked: false },
      { ...tool('docs', 'write', { appCallable: true }), appBlocked: false },
      { ...tool('docs', 'gone', { mounted: false, appCallable: true }), appBlocked: true },
    ]
    const { model, app } = effectCounts(mixed, 'ask-writes')
    assert.deepEqual([...model].sort(), [
      ['asks', 1],
      ['runs', 1],
    ])
    assert.deepEqual([...app].sort(), [
      ['asks', 1],
      ['blocked', 1],
      ['runs', 1],
    ])
    const ruled = effectCounts(
      mixed.map((t) => ({ ...t, rule: 'ask' as const })),
      'autopilot',
    )
    assert.deepEqual([...ruled.model], [['asks', 2]])
  })

  test('guard: a batch is kept or refused WHOLE - the checks of one choice, for every one and for the total', () => {
    const batch = (entries: [string, McpToolPermission | undefined][]) => new Map(entries)
    assert.equal(
      toolPermissionsProblem(
        {},
        batch([
          ['a', 'allow'],
          ['b', 'deny'],
        ]),
      ),
      undefined,
    )
    // One name or value the list could not keep refuses all of it.
    for (const name of ['x'.repeat(MCP_LIMITS.maxToolNameChars + 1), '', 'a\nb'])
      assert.deepEqual(
        toolPermissionsProblem(
          {},
          batch([
            ['ok', 'allow'],
            [name, 'deny'],
          ]),
        ),
        { key: 'mcp.perm.batchBadName' },
      )
    assert.deepEqual(toolPermissionsProblem({}, batch([['ok', 'always' as never]])), {
      key: 'mcp.perm.batchBadName',
    })
    // "By mode" is always possible, whatever the name.
    assert.equal(toolPermissionsProblem({}, batch([['a\nb', undefined]])), undefined)
    // The cap, on what the record would hold after ALL of it.
    const max = MCP_LIMITS.maxToolPermissions
    const some = Object.fromEntries(
      Array.from({ length: max - 6 }, (_, i) => [`t${i}`, 'deny' as const]),
    )
    const adding = (n: number) =>
      batch(Array.from({ length: n }, (_, i): [string, McpToolPermission] => [`new${i}`, 'ask']))
    assert.equal(toolPermissionsProblem(some, adding(6)), undefined)
    assert.deepEqual(toolPermissionsProblem(some, adding(7)), {
      key: 'mcp.perm.batchFull',
      params: { max, count: max + 1 },
    })
    // Changing the ones it has never counts twice; a tool set back to "By mode" makes room.
    const changing = batch(Object.keys(some).map((n): [string, McpToolPermission] => [n, 'allow']))
    assert.equal(toolPermissionsProblem(some, changing), undefined)
    assert.equal(
      toolPermissionsProblem(some, new Map([...adding(7), ['t0', undefined]])),
      undefined,
    )
    // The single choice's check agrees with a batch of one at the cap.
    const full = { ...some, ...Object.fromEntries([...adding(6)]) } as Record<
      string,
      McpToolPermission
    >
    assert.ok(toolPermissionProblem(full, 'one_more', 'allow'))
    assert.ok(toolPermissionsProblem(full, batch([['one_more', 'allow']])))
  })

  test('a batch written: the others as they were, "By mode" gone, `__proto__` a key of its own', () => {
    const before: Record<string, McpToolPermission> = { a: 'allow', b: 'ask', c: 'deny' }
    const next = withToolPermissions(
      before,
      new Map<string, McpToolPermission | undefined>([
        ['b', undefined],
        ['c', 'allow'],
        ['__proto__', 'deny'],
        ['d', 'ask'],
      ]),
    )
    assert.deepEqual(Object.keys(next), ['a', 'c', '__proto__', 'd'])
    assert.equal(Object.getPrototypeOf(next), Object.prototype)
    assert.equal(Object.hasOwn(next, '__proto__'), true)
    assert.deepEqual(before, { a: 'allow', b: 'ask', c: 'deny' })
    // What it writes, a read keeps whole.
    assert.deepEqual(parseToolPermissions(JSON.parse(JSON.stringify(next))), next)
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

describe('MCP tool permissions: a choice filed under a key’s name (a Flutter backup)', () => {
  const listed = [
    { name: 'read.all', key: 'docs__read_all' },
    { name: 'list (x)', key: 'docs__list__x_' },
    { name: 'a b', key: 'docs__a_b' },
    { name: 'a.b', key: 'docs__a_b_2' },
    { name: 'plain_one', key: 'docs__plain_one' },
  ]

  test('guard: it moves to the server’s own name for the tool, and is not pruned', () => {
    const choices = {
      read_all: 'allow',
      list__x_: 'deny',
      a_b: 'ask',
      a_b_2: 'deny',
      plain_one: 'allow',
      gone: 'deny',
    } as const
    assert.deepEqual(choicesAfterListing(choices, listed, 'docs'), {
      'read.all': 'allow',
      'list (x)': 'deny',
      'a b': 'ask',
      'a.b': 'deny',
      plain_one: 'allow',
      gone: 'deny',
    })
    // Nothing left to move or prune.
    assert.equal(
      adoptKeyChoices({ 'read.all': 'allow', plain_one: 'ask' }, listed, 'docs'),
      undefined,
    )
  })

  test('guard: a name the server lists keeps its own choice; where a tool has both, the stricter', () => {
    // `a_b` is a tool of its own here: what is filed under it is its.
    const own = [...listed.slice(0, 1), { name: 'a_b', key: 'docs__a_b' }]
    assert.equal(adoptKeyChoices({ a_b: 'deny' }, own, 'docs'), undefined)
    assert.deepEqual(adoptKeyChoices({ 'read.all': 'allow', read_all: 'deny' }, listed, 'docs'), {
      'read.all': 'deny',
    })
    assert.deepEqual(adoptKeyChoices({ 'read.all': 'deny', read_all: 'allow' }, listed, 'docs'), {
      'read.all': 'deny',
    })
    // Another server's key moves nothing.
    assert.equal(adoptKeyChoices({ read_all: 'deny' }, listed, 'maps'), undefined)
  })
})
