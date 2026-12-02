// The person's MCP servers in VS Code: the setting read (`dudkoAgent.mcp.servers` - its USER
// value only, whatever a workspace says), each new server asked about in a modal before it starts
// or is connected to (`mcp-config.ts`'s fingerprint: a changed definition is asked again), OAuth
// through VS Code's own URI handler (`vscode://dudko-dev.dudko-agent/mcp-oauth`), the tokens in
// SecretStorage. The runner asks for the servers only in a trusted workspace (`agent-runner.ts`).
//
// The PROJECT's servers (`.mcp.json`, `.vscode/mcp.json` of each local workspace folder): read as
// configuration only and listed OFF; the person switches one on in the panel (a modal shows what it
// runs or where it connects - trusted workspaces only), which is remembered for THAT definition in
// this workspace (`PROJECT_ON`, by fingerprint: a change in the file turns it off again). Its
// `${input:id}` values are asked once and kept in SecretStorage; its variables are filled in only
// when it starts.
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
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
  MCP_LIMITS,
  readMcpServers,
  readProjectMcpServers,
  resolveMcpServer,
  type McpConsent,
  type McpHttpServer,
  type McpProjectFile,
  type McpServer,
} from './mcp-config.ts'
import type { McpItem } from './protocol.ts'

const CONSENT = 'dudkoAgent.mcpConsent'
const SECRET_PREFIX = 'dudkoAgent.mcpOAuth.'
const INPUT_PREFIX = 'dudkoAgent.mcpInput.'
/** The project servers switched on in this workspace, by fingerprint (workspace state). */
const PROJECT_ON = 'dudkoAgent.mcpProjectOn'
export const MCP_OAUTH_PATH = '/mcp-oauth'
/**
 * The extension's OAuth client ID metadata document (CIMD), on the site: an authorization server
 * that supports CIMD reads who the client is from it instead of a registration. It lists the
 * desktop redirect URIs only, so it is used only when the redirect is one of them.
 */
export const MCP_CLIENT_METADATA_URL = 'https://agent.dudko.dev/oauth/vscode.json'
const CIMD_SCHEMES = new Set(['vscode:', 'vscode-insiders:'])

/** A project's MCP files in a folder: VS Code's own first, then Claude Code's. */
const PROJECT_FILES: { rel: string; kind: McpProjectFile['kind'] }[] = [
  { rel: path.join('.vscode', 'mcp.json'), kind: 'vscode' },
  { rel: '.mcp.json', kind: 'claude' },
]

/** At most the bytes the reader takes, plus one (so a larger file is said to be larger). */
const readCapped = (file: string): string | undefined => {
  try {
    if (!statSync(file).isFile()) return undefined
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(MCP_LIMITS.projectFileBytes + 1)
      const n = readSync(fd, buf, 0, buf.length, 0)
      return buf.subarray(0, n).toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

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
  const projectOn = (): string[] => context.workspaceState.get<string[]>(PROJECT_ON) ?? []
  const projectFiles = (): McpProjectFile[] => {
    const out: McpProjectFile[] = []
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      if (f.uri.scheme !== 'file') continue
      for (const { rel, kind } of PROJECT_FILES) {
        const file = path.join(f.uri.fsPath, rel)
        const text = readCapped(file)
        if (text !== undefined) out.push({ file, folder: f.uri.fsPath, text, kind })
      }
    }
    return out
  }
  const read = () => {
    const user = readMcpServers(userValue())
    const project = readProjectMcpServers(projectFiles(), new Set(user.servers.map((s) => s.name)))
    const on = new Set(projectOn())
    return {
      servers: [
        ...user.servers,
        ...project.servers.map((s) => ({ ...s, enabled: on.has(fingerprintOf(s)) })),
      ],
      skipped: [...user.skipped, ...project.skipped],
    }
  }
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
        // CIMD where the authorization server supports it and the redirect is the desktop's;
        // else dynamic registration, as before.
        ...(CIMD_SCHEMES.has(new URL(await redirectUrl()).protocol)
          ? { clientMetadataUrl: MCP_CLIENT_METADATA_URL }
          : {}),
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

  /** Why a server did not start the last time (shown in the panel), by name. */
  const problems = new Map<string, string>()
  const inputKey = (s: McpServer, id: string): string =>
    `${INPUT_PREFIX}${createHash('sha256')
      .update(s.project?.file ?? '')
      .digest('hex')
      .slice(0, 16)}.${id}`
  /** Its `${input:id}` values: kept ones, the rest asked (only when `ask`); undefined = not given. */
  const inputsFor = async (
    s: McpServer,
    ask: boolean,
  ): Promise<Record<string, string> | undefined> => {
    const out: Record<string, string> = {}
    for (const input of s.inputs ?? []) {
      let value = await context.secrets.get(inputKey(s, input.id))
      if (value === undefined && ask) {
        value = await vscode.window.showInputBox({
          title: `Agent: the MCP server "${s.name}"`,
          prompt: `${input.description} - kept in VS Code's secret storage, sent only to this server`,
          password: input.password,
          ignoreFocusOut: true,
        })
        if (value !== undefined && !/[\0\r\n]/.test(value)) {
          await context.secrets.store(inputKey(s, input.id), value)
        } else value = undefined
      }
      if (value === undefined) return undefined
      out[input.id] = value
    }
    return out
  }
  /** The server with its variables filled in, or why not (said in the panel). */
  const ready = async (s: McpServer, ask: boolean): Promise<McpServer | string> => {
    const inputs = await inputsFor(s, ask)
    if (!inputs) return 'an input it needs was not given - switch it off and on to be asked again'
    const r = resolveMcpServer(s, { env: process.env, userHome: os.homedir(), inputs })
    return 'problem' in r ? r.problem : r.server
  }

  const servers = async (): Promise<Record<string, IMcpServerConfig>> => {
    const out: Record<string, IMcpServerConfig> = {}
    problems.clear()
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
      const r = await ready(s, s.project !== undefined)
      if (typeof r === 'string') {
        problems.set(s.name, r)
        continue
      }
      out[s.name] =
        r.kind === 'stdio'
          ? {
              command: r.command,
              args: r.args,
              ...(Object.keys(r.env).length ? { env: r.env } : {}),
              ...(r.cwd ? { cwd: r.cwd } : {}),
            }
          : {
              url: r.url,
              ...(r.transport ? { transport: r.transport } : {}),
              ...(r.headers ? { headers: r.headers } : {}),
              ...(r.oauth
                ? {
                    authProvider: (await providerFor(r)) as unknown as NonNullable<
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
    const listed = read().servers.find((x) => x.name === name)
    if (!listed || listed.kind !== 'http' || !listed.oauth) return
    const s = await ready(listed, false)
    if (typeof s === 'string' || s.kind !== 'http') {
      void vscode.window.showWarningMessage(`Agent: "${name}" cannot sign in yet: ${s}`)
      return
    }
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

  /**
   * A project's server switched on: only in a trusted workspace, only after the modal that shows
   * what it runs (or where it connects) and where it was read from; its inputs asked then. Kept for
   * THIS definition in this workspace; off forgets it.
   */
  const enableProject = async (s: McpServer, enabled: boolean): Promise<void> => {
    const fp = fingerprintOf(s)
    const rest = projectOn().filter((x) => x !== fp)
    if (!enabled) {
      await context.workspaceState.update(PROJECT_ON, rest)
      changed()
      return
    }
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage(
        `Agent: a project's MCP server starts only in a trusted workspace - "${s.name}" stays off.`,
      )
      changed()
      return
    }
    const from = path.relative(s.project!.folder, s.project!.file)
    const detail =
      s.kind === 'stdio'
        ? `Read from ${from} in this project. It runs on this computer with your rights:\n\n${describeServer(s)}\n\nIts tools are offered to the agent, and every call is asked in the chat. Switch on only a server you trust.`
        : `Read from ${from} in this project. The agent will connect to:\n\n${describeServer(s)}\n\nWhat the agent sends its tools goes there; every call is asked in the chat.`
    const allow = s.kind === 'stdio' ? 'Allow and start' : 'Allow and connect'
    const picked = await vscode.window.showWarningMessage(
      `Agent: switch on the project's MCP server "${s.name}"?`,
      { modal: true, detail },
      allow,
    )
    if (picked !== allow) {
      changed()
      return
    }
    await context.workspaceState.update(PROJECT_ON, [...rest, fp])
    await setConsent(fp, 'allowed')
    notNow.delete(fp)
    // Asked now, not in the middle of a message.
    await inputsFor(s, true)
    changed()
  }

  const watcher = vscode.workspace.createFileSystemWatcher('**/{.mcp.json,.vscode/mcp.json}')
  watcher.onDidChange(() => changed())
  watcher.onDidCreate(() => changed())
  watcher.onDidDelete(() => changed())
  const trust = vscode.workspace.onDidGrantWorkspaceTrust(() => changed())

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
          ...(s.project ? { file: path.relative(s.project.folder, s.project.file) } : {}),
          ...(problems.has(s.name) ? { problem: problems.get(s.name)! } : {}),
        })),
        skipped: r.skipped,
      }
    },
    enable: async (name, enabled) => {
      const listed = read().servers.find((x) => x.name === name)
      if (listed?.project) {
        await enableProject(listed, enabled)
        return
      }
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
    dispose: () => {
      handler.dispose()
      watcher.dispose()
      trust.dispose()
    },
  }
}
