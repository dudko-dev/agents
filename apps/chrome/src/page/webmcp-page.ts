/**
 * The function injected into a page's MAIN world (`chrome.scripting.executeScript({ world:
 * 'MAIN', func })`) to list the page's WebMCP tools and to call one: Chrome serializes it, so it
 * must stand alone - no import, no closure, every constant inside.
 *
 * WebMCP (https://webmachinelearning.github.io/webmcp/) lives in the page's own JavaScript world:
 * an isolated world (the page agent's) does not see `document.modelContext`. Two consumer shapes
 * are read, as the core's `@dudko.dev/agent-web/webmcp` does: `getTools()` / `executeTool(tool,
 * input)` on `document.modelContext` or `navigator.modelContext`, and Chrome's early preview's
 * `navigator.modelContextTesting` (`listTools()` / `executeTool(name, json)`).
 *
 * The page is UNTRUSTED and runs in this world too: it can redefine anything this function uses.
 * So this function only gathers and returns plain strings and booleans, cut to a size; the service
 * worker validates all of it again (`webmcp.ts`), and nothing here decides anything.
 */

export type WebMcpPageCommand =
  { cmd: 'list' } | { cmd: 'call'; name: string; input: string; timeoutMs: number }

export const runWebMcpCommand = async (command: WebMcpPageCommand): Promise<unknown> => {
  // Over these the worker refuses or clips (`webmcp.ts`): one more character marks "too long".
  const MAX_TOOLS = 60
  const MAX_NAME = 129
  const MAX_DESCRIPTION = 1201
  const MAX_SCHEMA = 6001
  const MAX_RESULT = 12_001
  const MAX_ERROR = 301
  const cut = (value: unknown, max: number): string => {
    try {
      return String(value).slice(0, max)
    } catch {
      return ''
    }
  }
  const json = (value: unknown): string => {
    if (typeof value === 'string') return value
    try {
      const text = JSON.stringify(value)
      return typeof text === 'string' ? text : ''
    } catch {
      return ''
    }
  }
  try {
    const g = globalThis as unknown as {
      document?: { modelContext?: unknown }
      navigator?: { modelContext?: unknown; modelContextTesting?: unknown }
    }
    type Ctx = {
      getTools?: () => Promise<unknown[]>
      executeTool?: (tool: unknown, input: unknown) => Promise<unknown>
    }
    type Testing = {
      listTools?: () => unknown[] | Promise<unknown[]>
      executeTool?: (name: string, input: string) => Promise<unknown>
    }
    const contexts = [g.document?.modelContext, g.navigator?.modelContext].filter(
      (c): c is Ctx => !!c && (typeof c === 'object' || typeof c === 'function'),
    )
    const ctx = contexts.find(
      (c) => typeof c.getTools === 'function' && typeof c.executeTool === 'function',
    )
    const testing = g.navigator?.modelContextTesting as Testing | undefined
    const viaTesting =
      !ctx &&
      !!testing &&
      typeof testing.listTools === 'function' &&
      typeof testing.executeTool === 'function'
    if (!ctx && !viaTesting)
      return { available: false, present: contexts.length > 0 || testing !== undefined }

    const listAll = async (): Promise<unknown[]> => {
      const raw = ctx ? await ctx.getTools!() : await testing!.listTools!()
      return Array.isArray(raw) ? raw : []
    }

    if (command.cmd === 'list') {
      const all = await listAll()
      const tools: { name: string; description: string; inputSchema: string; readOnly: boolean }[] =
        []
      for (const t of all.slice(0, MAX_TOOLS)) {
        try {
          const tool = t as {
            name?: unknown
            description?: unknown
            inputSchema?: unknown
            annotations?: { readOnlyHint?: unknown }
          }
          tools.push({
            name: typeof tool.name === 'string' ? tool.name.slice(0, MAX_NAME) : '',
            description:
              typeof tool.description === 'string' ? cut(tool.description, MAX_DESCRIPTION) : '',
            inputSchema:
              tool.inputSchema === undefined ? '' : cut(json(tool.inputSchema), MAX_SCHEMA),
            readOnly: tool.annotations?.readOnlyHint === true,
          })
        } catch {
          /* a tool that throws on reading is left out */
        }
      }
      return { available: true, tools, more: Math.max(0, all.length - MAX_TOOLS) }
    }

    // A call: the tool by its exact name in the page's list right now.
    const all = await listAll()
    const found = all.find((t) => {
      try {
        return (t as { name?: unknown }).name === command.name
      } catch {
        return false
      }
    })
    if (!found) return { available: true, missing: true }
    let input: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(command.input)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed
    } catch {
      /* the worker sent JSON: never here */
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    // Its own timeout is told apart from anything the site throws (an object only this call
    // holds): a call that did not answer may still have run, which the worker says.
    const timedOut = {}
    const run = ctx
      ? ctx.executeTool!(found, input)
      : testing!.executeTool!(command.name, command.input)
    const raw = await Promise.race([
      Promise.resolve(run),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timedOut), command.timeoutMs)
      }),
    ])
      .catch((err: unknown) => {
        if (err === timedOut) return timedOut
        throw err
      })
      .finally(() => clearTimeout(timer))
    if (raw === timedOut) return { available: true, ok: false, timedOut: true }
    return { available: true, ok: true, text: cut(json(raw), MAX_RESULT) }
  } catch (err) {
    const message = err instanceof Error ? err.message : err
    return { available: true, ok: false, error: cut(message, MAX_ERROR) || 'the tool failed' }
  }
}
