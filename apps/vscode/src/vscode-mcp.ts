// The person's MCP servers in VS Code: the setting read (`dudkoAgent.mcp.servers` - its USER
// value only, whatever a workspace says), each new server asked about in a modal before it starts
// or is connected to (`mcp-config.ts`'s fingerprint: a changed definition is asked again), OAuth
// through a loopback redirect (`mcp-loopback.ts`: a one-answer listener on 127.0.0.1, the page in
// the system browser) - or, in VS Code in a browser, VS Code's own URI handler
// (`<uriScheme>://dudko-dev.dudko-agent/mcp-oauth`, dynamic registration only) -, the tokens in
// SecretStorage. The runner asks for the servers only in a trusted workspace (`agent-runner.ts`).
//
// The PROJECT's servers (`.mcp.json`, `.vscode/mcp.json` of each local workspace folder): read as
// configuration only and listed OFF; the person switches one on in the panel (a modal shows what it
// runs or where it connects - trusted workspaces only), which is remembered for THAT definition in
// this workspace (`PROJECT_ON`, by fingerprint: a change in the file turns it off again). Its
// `${input:id}` values are asked once and kept in SecretStorage, per server; its variables are
// filled in only when it starts. Nothing reaches it - no variable filled in, no connection, no
// sign-in - unless the workspace is trusted and it is switched on and allowed (`mayReachMcpServer`).
import { open } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
  consentQuestion,
  describeServer,
  fingerprintOf,
  mayReachMcpServer,
  mcpInputKey,
  MCP_LIMITS,
  originOf,
  readMcpServers,
  readProjectMcpServers,
  resolveMcpServer,
  type McpConsent,
  type McpHttpServer,
  type McpProjectFile,
  type McpServer,
} from './mcp-config.ts'
import {
  LOOPBACK_REDIRECT_URL,
  MCP_CLIENT_METADATA_URL,
  signInWithLoopback,
  isStaleClient,
  authorizationErrorOf,
} from './mcp-loopback.ts'
import type { McpItem } from './protocol.ts'

const CONSENT = 'dudkoAgent.mcpConsent'
const SECRET_PREFIX = 'dudkoAgent.mcpOAuth.'
/** The project servers switched on in this workspace, by fingerprint (workspace state). */
const PROJECT_ON = 'dudkoAgent.mcpProjectOn'
export const MCP_OAUTH_PATH = '/mcp-oauth'
export { MCP_CLIENT_METADATA_URL }
/** Said when a sign-in that cannot use the loopback redirect fails (VS Code in a browser). */
export const NO_LOOPBACK_NOTE =
  'In VS Code in a browser the sign-in cannot come back to a loopback address, so only a server that takes a dynamic registration can be signed in to here; a server that accepts only a client document (CIMD) needs VS Code on the desktop.'

/** A project's MCP files in a folder: VS Code's own first, then Claude Code's. */
const PROJECT_FILES: { rel: string; kind: McpProjectFile['kind'] }[] = [
  { rel: path.join('.vscode', 'mcp.json'), kind: 'vscode' },
  { rel: '.mcp.json', kind: 'claude' },
]

/** At most the bytes the reader takes, plus one (so a larger file is said to be larger). */
const readCapped = async (file: string): Promise<string | undefined> => {
  try {
    const fh = await open(file, 'r')
    try {
      if (!(await fh.stat()).isFile()) return undefined
      const buf = Buffer.alloc(MCP_LIMITS.projectFileBytes + 1)
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
      return buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await fh.close()
    }
  } catch {
    return undefined
  }
}

export interface VscodeMcp extends vscode.Disposable {
  /** The allowed, enabled servers as the core's config (asking about new ones first). */
  servers(): Promise<Record<string, IMcpServerConfig>>
  /** The panel's list. */
  items(tools: Record<string, number>): Promise<{ servers: McpItem[]; skipped: string[] }>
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
  const projectFiles = async (): Promise<McpProjectFile[]> => {
    const out: McpProjectFile[] = []
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      if (f.uri.scheme !== 'file') continue
      for (const { rel, kind } of PROJECT_FILES) {
        const file = path.join(f.uri.fsPath, rel)
        const text = await readCapped(file)
        if (text !== undefined) out.push({ file, folder: f.uri.fsPath, text, kind })
      }
    }
    return out
  }
  const read = async () => {
    const user = readMcpServers(userValue())
    const project = readProjectMcpServers(
      await projectFiles(),
      new Set(user.servers.map((s) => s.name)),
    )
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
  /**
   * VS Code in a browser (vscode.dev, a codespace in the browser): the browser cannot reach a
   * loopback address of the extension host, so the sign-in comes back through VS Code's own URI
   * handler, with a dynamic registration (the client document lists no such address).
   */
  const inBrowser = () => vscode.env.uiKind === vscode.UIKind.Web
  let handlerRedirect: string | undefined
  const handlerRedirectUrl = async (): Promise<string> => {
    if (!handlerRedirect) {
      const uri = vscode.Uri.parse(
        `${vscode.env.uriScheme}://dudko-dev.dudko-agent${MCP_OAUTH_PATH}`,
      )
      handlerRedirect = (await vscode.env.asExternalUri(uri)).toString(true)
    }
    return handlerRedirect
  }
  /**
   * A provider for one server. `redirectUrl` is where the browser comes back (with the port of
   * this sign-in's listener); `registered` is what the client is registered with (the loopback
   * literal without a port, or the URI handler's address). The client document only with the
   * loopback redirect.
   */
  const makeProvider = (
    s: McpHttpServer,
    redirectUrl: string,
    registered: string,
  ): NodeOAuthProvider =>
    createNodeOAuthProvider({
      serverUrl: s.url,
      redirectUrl,
      clientName: 'Agent by dudko.dev (VS Code)',
      clientMetadata: { redirect_uris: [registered] },
      ...(registered === LOOPBACK_REDIRECT_URL
        ? { clientMetadataUrl: MCP_CLIENT_METADATA_URL }
        : {}),
      store,
      // The agent never opens a page on its own: "Sign in" in the panel does, after asking.
      onAuthorizationUrl: () => {},
    })
  /** "Not now" for this window: not asked again until VS Code restarts or it is switched on. */
  const notNow = new Set<string>()
  /** The connection's provider (refreshes the tokens; never opens a page). */
  const providers = new Map<string, NodeOAuthProvider>()
  const providerFor = async (s: McpHttpServer): Promise<NodeOAuthProvider> => {
    const key = `${s.name}\0${s.url}`
    let p = providers.get(key)
    if (!p) {
      const registered = inBrowser() ? await handlerRedirectUrl() : LOOPBACK_REDIRECT_URL
      p = makeProvider(s, registered, registered)
      providers.set(key, p)
    }
    return p
  }
  /** A stored dynamic registration made for another redirect (an older version's vscode:// URI). */
  const staleClient = async (p: NodeOAuthProvider, registered: string): Promise<boolean> =>
    (await p.registrationKind()) === 'dcr' && isStaleClient(await p.clientInformation(), registered)
  const forgetClient = async (p: NodeOAuthProvider): Promise<void> => {
    await p.invalidateCredentials('client')
    await p.invalidateCredentials('tokens')
  }

  /** The modal: a new server (or a changed one) is started / connected to only on a yes. */
  const ask = async (s: McpServer): Promise<boolean> => {
    // A project's server names its file (asked again after "Forget the MCP Servers I Allowed").
    const { message, detail, allow } = consentQuestion(s)
    const picked = await vscode.window.showWarningMessage(
      message,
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
  // Per server and definition: another server of the same file never gets this one's value.
  const inputKey = mcpInputKey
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
    const trusted = vscode.workspace.isTrusted
    for (const s of (await read()).servers) {
      if (!s.enabled) continue
      // A project's server: only in a trusted workspace, after its switch-on modal.
      if (s.project && !trusted) continue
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

  /** The sign-in waiting for VS Code's URI handler (in a browser), if any. */
  let pending: { name: string; provider: NodeOAuthProvider } | undefined
  /** The loopback sign-ins waiting for the browser, by server name. */
  const loopbacks = new Map<string, AbortController>()
  const signIn = async (name: string): Promise<void> => {
    const listed = (await read()).servers.find((x) => x.name === name)
    if (!listed || listed.kind !== 'http' || !listed.oauth) return
    // Before anything - a variable filled in, a discovery, a registration: a project's server only
    // in a trusted workspace, switched on and allowed in its modal.
    if (!mayReachMcpServer(listed, { trusted: vscode.workspace.isTrusted, consent: consent() })) {
      void vscode.window.showWarningMessage(
        listed.project
          ? `Agent: switch on "${name}" (${originOf(listed)}) in a trusted workspace first - nothing is sent to it before that.`
          : `Agent: switch on "${name}" first.`,
      )
      return
    }
    const s = await ready(listed, false)
    if (typeof s === 'string' || s.kind !== 'http') {
      void vscode.window.showWarningMessage(`Agent: "${name}" cannot sign in yet: ${s}`)
      return
    }
    const failed = (err: unknown, note?: string) =>
      void vscode.window.showErrorMessage(
        `Agent: the sign-in to "${name}" failed: ${err instanceof Error ? err.message : String(err)}${note ? ` ${note}` : ''}`,
      )
    const signedIn = () => {
      void vscode.window.showInformationMessage(`Agent: signed in to "${name}".`)
      changed()
    }
    /** Ask, then open the sign-in page in the system browser. */
    const askToOpen = async (url: URL): Promise<boolean> => {
      const open = await vscode.window.showInformationMessage(
        `Agent: sign in to the MCP server "${name}"?`,
        { modal: true, detail: `Its sign-in page opens in your browser:\n\n${url.origin}` },
        'Open the sign-in page',
      )
      if (!open) return false
      await vscode.env.openExternal(vscode.Uri.parse(url.toString()))
      return true
    }
    if (!inBrowser()) {
      // The loopback redirect (RFC 8252): a listener of this sign-in on 127.0.0.1. On a remote
      // (SSH, WSL, a container) VS Code forwards its port to this computer.
      // A sign-in to this server still waiting is given up: its listener closes.
      loopbacks.get(name)?.abort()
      const ctl = new AbortController()
      loopbacks.set(name, ctl)
      try {
        const result = await signInWithLoopback<NodeOAuthProvider>({
          provider: (redirectUrl) => makeProvider(s, redirectUrl, LOOPBACK_REDIRECT_URL),
          begin: (p) => beginMcpOAuth(p),
          finish: (p, callback) => finishMcpOAuth(p, callback),
          stale: (p) => staleClient(p, LOOPBACK_REDIRECT_URL),
          forget: forgetClient,
          ...(vscode.env.remoteName
            ? {
                externalize: async (url: string) =>
                  (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
              }
            : {}),
          open: askToOpen,
          signal: ctl.signal,
        })
        if (result === 'authorized') signedIn()
        if (result !== 'unreachable') return
      } catch (err) {
        if (!ctl.signal.aborted) failed(err)
        return
      } finally {
        if (loopbacks.get(name) === ctl) loopbacks.delete(name)
      }
      // The browser cannot reach the forwarded port: VS Code's URI handler, as in a browser.
    }
    const registered = await handlerRedirectUrl()
    try {
      let provider = makeProvider(s, registered, registered)
      let result = await beginMcpOAuth(provider)
      if (result === 'REDIRECT' && (await staleClient(provider, registered))) {
        await forgetClient(provider)
        provider = makeProvider(s, registered, registered)
        result = await beginMcpOAuth(provider)
      }
      if (result === 'AUTHORIZED') return signedIn()
      const url = provider.authorizationUrl
      if (!url) return
      const flow = { name, provider }
      pending = flow
      if (!(await askToOpen(url)) && pending === flow) pending = undefined
    } catch (err) {
      failed(err, NO_LOOPBACK_NOTE)
    }
  }

  const handler = vscode.window.registerUriHandler({
    handleUri: async (uri) => {
      if (uri.path !== MCP_OAUTH_PATH || !pending) return
      const q = new URLSearchParams(uri.query)
      const code = q.get('code')
      const flow = pending
      pending = undefined
      if (!code) {
        const error = authorizationErrorOf(q)
        void vscode.window.showErrorMessage(
          `Agent: the sign-in to "${flow.name}" was not completed${error ? `: ${error}` : ''}.`,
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
          `Agent: the sign-in to "${flow.name}" failed: ${err instanceof Error ? err.message : String(err)} ${NO_LOOPBACK_NOTE}`,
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
    const { message, detail, allow } = consentQuestion(s, 'switch-on')
    const picked = await vscode.window.showWarningMessage(message, { modal: true, detail }, allow)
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
    items: async (tools) => {
      const r = await read()
      const answers = consent()
      const trusted = vscode.workspace.isTrusted
      return {
        servers: r.servers.map((s) => ({
          name: s.name,
          kind: s.kind,
          enabled: s.enabled,
          label: describeServer(s),
          consent: answers[fingerprintOf(s)] ?? 'ask',
          // "Sign in" only where it may reach the server (a project's: trusted, on, allowed).
          oauth:
            s.kind === 'http' && s.oauth && mayReachMcpServer(s, { trusted, consent: answers }),
          ...(tools[s.name] !== undefined ? { tools: tools[s.name]! } : {}),
          ...(s.project ? { file: path.relative(s.project.folder, s.project.file) } : {}),
          ...(problems.has(s.name) ? { problem: problems.get(s.name)! } : {}),
        })),
        skipped: r.skipped,
      }
    },
    enable: async (name, enabled) => {
      const all = (await read()).servers
      const listed = all.find((x) => x.name === name)
      if (listed?.project) {
        await enableProject(listed, enabled)
        return
      }
      const value = userValue()
      const def = value?.[name]
      if (!value || !def || typeof def !== 'object') return
      // Switched on in the panel: asked again (a "Never" or a "Not now" is taken back).
      const server = listed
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
      for (const ctl of loopbacks.values()) ctl.abort()
      handler.dispose()
      watcher.dispose()
      trust.dispose()
    },
  }
}
