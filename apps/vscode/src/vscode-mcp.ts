// The person's MCP servers in VS Code: the setting read (`dudkoAgent.mcp.servers` - its USER
// value only, whatever a workspace says), each new server asked about in a modal before it starts
// or is connected to (`mcp-config.ts`'s fingerprint: a changed definition is asked again), OAuth
// through VS Code's own URI handler (`vscode://dudko-dev.dudko-agent/mcp-oauth`), the tokens in
// SecretStorage. The runner asks for the servers only in a trusted workspace (`agent-runner.ts`).
import * as vscode from 'vscode'
import {
  beginMcpOAuth,
  createNodeOAuthProvider,
  finishMcpOAuth,
  type IMcpHttpServerConfig,
  type IMcpServerConfig,
  type IOAuthStore,
  type NodeOAuthProvider,
} from '@dudko.dev/agent'
import {
  describeServer,
  fingerprintOf,
  readMcpServers,
  type McpConsent,
  type McpHttpServer,
  type McpServer,
} from './mcp-config.ts'
import type { McpItem } from './protocol.ts'

const CONSENT = 'dudkoAgent.mcpConsent'
const SECRET_PREFIX = 'dudkoAgent.mcpOAuth.'
export const MCP_OAUTH_PATH = '/mcp-oauth'

export interface VscodeMcp extends vscode.Disposable {
  /** The allowed, enabled servers as the core's config (asking about new ones first). */
  servers(): Promise<Record<string, IMcpServerConfig>>
  /** The panel's list. */
  items(tools: Record<string, number>): { servers: McpItem[]; skipped: string[] }
  enable(name: string, enabled: boolean): Promise<void>
  signIn(name: string): Promise<void>
  /** Forget the answers (the "allow" / "never" of every server). */
  forgetConsent(): Promise<void>
}

export const createVscodeMcp = (
  context: vscode.ExtensionContext,
  changed: () => void,
): VscodeMcp => {
  const config = () => vscode.workspace.getConfiguration('dudkoAgent')
  /** The USER value of the setting only: a workspace can neither add nor change a server. */
  const userValue = (): Record<string, unknown> | undefined => {
    const v = config().inspect('mcp.servers')?.globalValue
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined
  }
  const read = () => readMcpServers(userValue())
  const consent = (): McpConsent => context.globalState.get<McpConsent>(CONSENT) ?? {}
  const setConsent = (fp: string, answer: 'allowed' | 'refused') =>
    context.globalState.update(CONSENT, { ...consent(), [fp]: answer })

  // OAuth: tokens, the registration and the PKCE verifier are bearer secrets - SecretStorage.
  const store: IOAuthStore = {
    get: async (key) => context.secrets.get(`${SECRET_PREFIX}${key}`),
    set: async (key, value) => context.secrets.store(`${SECRET_PREFIX}${key}`, value),
    delete: async (key) => context.secrets.delete(`${SECRET_PREFIX}${key}`),
  }
  let redirect: string | undefined
  const redirectUrl = async (): Promise<string> => {
    if (!redirect) {
      const uri = vscode.Uri.parse(
        `${vscode.env.uriScheme}://dudko-dev.dudko-agent${MCP_OAUTH_PATH}`,
      )
      redirect = (await vscode.env.asExternalUri(uri)).toString(true)
    }
    return redirect
  }
  /** "Not now" for this window: not asked again until VS Code restarts or it is switched on. */
  const notNow = new Set<string>()
  const providers = new Map<string, NodeOAuthProvider>()
  const providerFor = async (s: McpHttpServer): Promise<NodeOAuthProvider> => {
    const key = `${s.name}\0${s.url}`
    let p = providers.get(key)
    if (!p) {
      p = createNodeOAuthProvider({
        serverUrl: s.url,
        redirectUrl: await redirectUrl(),
        clientName: 'Agent by dudko.dev (VS Code)',
        store,
        // The agent never opens a page on its own: "Sign in" in the panel does, after asking.
        onAuthorizationUrl: () => {},
      })
      providers.set(key, p)
    }
    return p
  }

  /** The modal: a new server (or a changed one) is started / connected to only on a yes. */
  const ask = async (s: McpServer): Promise<boolean> => {
    const detail =
      s.kind === 'stdio'
        ? `It runs on this computer with your rights:\n\n${describeServer(s)}\n\nIts tools are offered to the agent, and every call is asked in the chat. Allow only a server you trust.`
        : `The agent will connect to:\n\n${describeServer(s)}\n\nWhat the agent sends its tools goes there; every call is asked in the chat.`
    const allow = s.kind === 'stdio' ? 'Allow and start' : 'Allow and connect'
    const picked = await vscode.window.showWarningMessage(
      `Agent: ${s.kind === 'stdio' ? 'start' : 'connect to'} the MCP server "${s.name}"?`,
      { modal: true, detail },
      allow,
      'Never',
    )
    if (picked === allow) return true
    if (picked === 'Never') await setConsent(fingerprintOf(s), 'refused')
    else notNow.add(fingerprintOf(s))
    return false
  }

  const servers = async (): Promise<Record<string, IMcpServerConfig>> => {
    const out: Record<string, IMcpServerConfig> = {}
    for (const s of read().servers) {
      if (!s.enabled) continue
      const fp = fingerprintOf(s)
      let answer = consent()[fp]
      if (!answer && notNow.has(fp)) continue
      if (!answer) {
        if (!(await ask(s))) continue
        answer = 'allowed'
        await setConsent(fp, answer)
      }
      if (answer !== 'allowed') continue
      out[s.name] =
        s.kind === 'stdio'
          ? {
              command: s.command,
              args: s.args,
              ...(Object.keys(s.env).length ? { env: s.env } : {}),
              ...(s.cwd ? { cwd: s.cwd } : {}),
            }
          : {
              url: s.url,
              ...(s.oauth
                ? {
                    authProvider: (await providerFor(s)) as unknown as NonNullable<
                      IMcpHttpServerConfig['authProvider']
                    >,
                  }
                : {}),
            }
    }
    return out
  }

  let pending: { name: string; provider: NodeOAuthProvider } | undefined
  const signIn = async (name: string): Promise<void> => {
    const s = read().servers.find((x) => x.name === name)
    if (!s || s.kind !== 'http' || !s.oauth) return
    const provider = await providerFor(s)
    const result = await beginMcpOAuth(provider)
    if (result === 'AUTHORIZED') {
      void vscode.window.showInformationMessage(`Agent: signed in to "${name}".`)
      changed()
      return
    }
    const url = provider.authorizationUrl
    if (!url) return
    const open = await vscode.window.showInformationMessage(
      `Agent: sign in to the MCP server "${name}"?`,
      { modal: true, detail: `Its sign-in page opens in your browser:\n\n${url.origin}` },
      'Open the sign-in page',
    )
    if (!open) return
    pending = { name, provider }
    await vscode.env.openExternal(vscode.Uri.parse(url.toString()))
  }

  const handler = vscode.window.registerUriHandler({
    handleUri: async (uri) => {
      if (uri.path !== MCP_OAUTH_PATH || !pending) return
      const q = new URLSearchParams(uri.query)
      const code = q.get('code')
      const flow = pending
      pending = undefined
      if (!code) {
        void vscode.window.showErrorMessage(
          `Agent: the sign-in to "${flow.name}" was not completed${q.get('error') ? `: ${q.get('error')}` : ''}.`,
        )
        return
      }
      try {
        await finishMcpOAuth(flow.provider, {
          code,
          ...(q.get('state') ? { state: q.get('state')! } : {}),
          ...(q.get('iss') ? { iss: q.get('iss')! } : {}),
        })
        void vscode.window.showInformationMessage(`Agent: signed in to "${flow.name}".`)
        changed()
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Agent: the sign-in to "${flow.name}" failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    },
  })

  return {
    servers,
    items: (tools) => {
      const r = read()
      const answers = consent()
      return {
        servers: r.servers.map((s) => ({
          name: s.name,
          kind: s.kind,
          enabled: s.enabled,
          label: describeServer(s),
          consent: answers[fingerprintOf(s)] ?? 'ask',
          oauth: s.kind === 'http' && s.oauth,
          ...(tools[s.name] !== undefined ? { tools: tools[s.name]! } : {}),
        })),
        skipped: r.skipped,
      }
    },
    enable: async (name, enabled) => {
      const value = userValue()
      const def = value?.[name]
      if (!value || !def || typeof def !== 'object') return
      // Switched on in the panel: asked again (a "Never" or a "Not now" is taken back).
      const server = read().servers.find((x) => x.name === name)
      if (enabled && server) {
        const fp = fingerprintOf(server)
        notNow.delete(fp)
        const { [fp]: _gone, ...rest } = consent()
        await context.globalState.update(CONSENT, rest)
      }
      await config().update(
        'mcp.servers',
        { ...value, [name]: { ...(def as Record<string, unknown>), enabled } },
        vscode.ConfigurationTarget.Global,
      )
    },
    signIn,
    forgetConsent: async () => {
      await context.globalState.update(CONSENT, undefined)
      changed()
    },
    dispose: () => handler.dispose(),
  }
}
