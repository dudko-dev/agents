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
  allowNeedsWarning,
  guardAppCalls,
  isDestructive,
  mayRemember,
  mcpToolRules,
  newlyAsked,
  pruneToolPermissions,
  sameConnection,
  strictestOf,
  toolEffects,
  unlistedChoices,
  withoutBlocked,
  type ListedTool,
} from '../src/mcp/permissions.ts'
import {
  MCP_LIMITS,
  parseRecords,
  parseToolPermissions,
  toolPermissionProblem,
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

  test('guard: "Always ask" set after an app\'s "Always allow" asks again once the grants are forgotten', async () => {
    // The core lets an app's grant answer an 'ask' rule ("Always allow" was the answer to it)...
    const grants = new Set([appGrantKey(appCall(false))])
    assert.equal(await appGate('ask-writes', 'ask', false, grants), 'runs')
    // ...so a tool newly set to "Always ask" makes the app forget its grants (`newlyAsked`).
    assert.equal(newlyAsked({ t: 'allow' }, { t: 'ask' }), true)
    assert.equal(newlyAsked(undefined, { t: 'ask' }), true)
    assert.equal(newlyAsked({}, { t: 'ask' }), true)
    assert.equal(newlyAsked({ t: 'ask' }, { t: 'ask' }), false)
    assert.equal(newlyAsked({ t: 'ask' }, { t: 'deny' }), false)
    assert.equal(newlyAsked({}, { t: 'deny', u: 'allow' }), false)
    grants.clear()
    assert.equal(await appGate('ask-writes', 'ask', false, grants), 'asks')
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

  test('guard: a card offers no "Always allow" for a tool set to "Always ask"', () => {
    const rules = { docs__a: 'ask', docs__b: 'allow', docs__c: 'deny' } as const
    assert.equal(mayRemember(rules, 'docs__a'), false)
    assert.equal(mayRemember(rules, 'docs__b'), true)
    assert.equal(mayRemember(rules, 'docs__x'), true)
    assert.equal(mayRemember(rules, 'load_skill'), true)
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
