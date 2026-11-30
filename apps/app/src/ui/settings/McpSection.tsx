import { useId, useState, type FormEvent } from 'react'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { useI18n } from '../../i18n/react.tsx'
import type { MessageKey } from '../../i18n/en.ts'
import type { McpManager, McpServerView, McpToolView } from '../../mcp/manager.ts'
import {
  allowNeedsWarning,
  isDestructive,
  toolEffects,
  type ToolEffect,
} from '../../mcp/permissions.ts'
import {
  MCP_LIMITS,
  isStorableToolName,
  type McpAuth,
  type McpProblem,
  type McpServerRecord,
  type McpToolPermission,
} from '../../mcp/servers.ts'
import { useMcp } from '../../mcp/use-mcp.ts'
import { RevealButton } from '../KeyForm.tsx'
import { Switch } from './Switch.tsx'

const AUTHS: { value: McpAuth; label: 'mcp.authNone' | 'mcp.authHeaders' | 'mcp.authOauth' }[] = [
  { value: 'none', label: 'mcp.authNone' },
  { value: 'headers', label: 'mcp.authHeaders' },
  { value: 'oauth', label: 'mcp.authOauth' },
]

const Problem = ({ problem }: { problem: McpProblem }) => {
  const { t } = useI18n()
  return (
    <p className="error" role="alert">
      {t(problem.key, problem.params)}
    </p>
  )
}

/**
 * The form of a new server: its address, a name, and how it is authorized - nothing, headers or
 * a sign-in. A header's VALUE is never in React state: its field is uncontrolled (masked, with
 * the eye), read from the form once at submit and handed to the manager, which puts it in the
 * vault; the form is then gone.
 */
const AddForm = ({ manager, onDone }: { manager: McpManager; onDone: () => void }) => {
  const { t } = useI18n()
  const base = useId()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [auth, setAuth] = useState<McpAuth>('none')
  const [headers, setHeaders] = useState([{ id: 0, name: 'Authorization' }])
  const [nextId, setNextId] = useState(1)
  const [shown, setShown] = useState<Record<number, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<McpProblem | undefined>()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setProblem(undefined)
    const form = event.currentTarget as HTMLFormElement
    const valueOf = (id: number) =>
      (form.elements.namedItem(`${base}-hv${id}`) as HTMLInputElement | null)?.value ?? ''
    const added = await manager
      .add({
        name,
        url,
        auth,
        headers: headers.map((h) => ({ name: h.name, value: valueOf(h.id) })),
      })
      .catch((): { problem: McpProblem } => ({ problem: { key: 'mcp.err.failed' } }))
    setBusy(false)
    if ('problem' in added) return setProblem(added.problem)
    // The values are in the vault now; the form, and its fields with them, goes.
    onDone()
  }
  const setHeaderName = (id: number, value: string) =>
    setHeaders((list) => list.map((h) => (h.id === id ? { ...h, name: value } : h)))

  return (
    <form
      className="card keyform"
      onSubmit={(e) => void submit(e)}
      noValidate
      data-testid="mcp-form"
    >
      <h3>{t('mcp.add')}</h3>
      <div className="field">
        <label htmlFor={`${base}-url`}>{t('mcp.url')}</label>
        <input
          id={`${base}-url`}
          className="input"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="https://example.com/mcp"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${base}-name`}>{t('mcp.name')}</label>
        <input
          id={`${base}-name`}
          className="input"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={MCP_LIMITS.maxNameChars}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <fieldset className="field choice">
        <legend>{t('mcp.auth')}</legend>
        <div className="choice__options">
          {AUTHS.map((a) => (
            <label key={a.value} className="choice__option">
              <input
                type="radio"
                name={`${base}-auth`}
                value={a.value}
                checked={auth === a.value}
                onChange={() => setAuth(a.value)}
              />
              <span>{t(a.label)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {auth === 'headers' && (
        <div className="fields">
          {headers.map((h) => (
            <div className="header-row" key={h.id}>
              <input
                className="input"
                aria-label={t('mcp.headerName')}
                placeholder={t('mcp.headerName')}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={h.name}
                onChange={(e) => setHeaderName(h.id, e.target.value)}
              />
              <div className="field__row">
                <input
                  className="input"
                  aria-label={t('mcp.headerValue')}
                  placeholder={t('mcp.headerValue')}
                  name={`${base}-hv${h.id}`}
                  type={shown[h.id] ? 'text' : 'password'}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  defaultValue=""
                />
                <RevealButton
                  shown={Boolean(shown[h.id])}
                  onToggle={() => setShown((v) => ({ ...v, [h.id]: !v[h.id] }))}
                />
              </div>
              {headers.length > 1 && (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setHeaders((list) => list.filter((o) => o.id !== h.id))}
                >
                  {t('mcp.remove')}
                </button>
              )}
            </div>
          ))}
          {headers.length < MCP_LIMITS.maxHeaders && (
            <div className="prow__actions">
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  setHeaders((list) => [...list, { id: nextId, name: '' }])
                  setNextId(nextId + 1)
                }}
              >
                {t('mcp.headerAdd')}
              </button>
            </div>
          )}
          <p className="hint">{t('mcp.headersNote')}</p>
        </div>
      )}
      {auth === 'oauth' && <p className="hint">{t('mcp.oauthNote')}</p>}
      {problem && <Problem problem={problem} />}
      <div className="prow__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? t('mcp.connecting') : t('key.connect')}
        </button>
        <button type="button" className="btn" onClick={onDone} disabled={busy}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}

const STATUS = {
  off: 'img.off',
  connecting: 'mcp.connecting',
  connected: 'set.connected',
  'needs-authorization': 'mcp.needsAuth',
  error: 'mcp.notConnected',
} as const

const MODE_LABEL: Record<ToolApprovalMode, MessageKey> = {
  autopilot: 'awr.mode.autopilot',
  'ask-writes': 'awr.mode.askWrites',
  'ask-all': 'awr.mode.askAll',
  'read-only': 'awr.mode.readOnly',
}

const EFFECT_LABEL: Record<ToolEffect, MessageKey> = {
  runs: 'mcp.effect.runs',
  asks: 'mcp.effect.asks',
  blocked: 'mcp.effect.blocked',
}

type Choice = McpToolPermission | 'mode'
const CHOICES: { value: Choice; label: MessageKey }[] = [
  { value: 'mode', label: 'mcp.perm.mode' },
  { value: 'allow', label: 'mcp.perm.allow' },
  { value: 'ask', label: 'mcp.perm.ask' },
  { value: 'deny', label: 'mcp.perm.deny' },
]

/**
 * One tool of the server's listing: its name as the assistant sees it (or "for the app only"),
 * what the server says of it (badges from its annotations, its title and description - text
 * only), the person's permission for it and what happens now under the chat's mode - from what
 * the tool GETS (the manager's rule for its key and whether its app is refused), never from the
 * stored choice alone. "Always allow" on a tool that may destroy data is said first and saved
 * only on the second click; a choice the list could not keep is refused and the row says why.
 */
const ToolRow = ({
  tool,
  record,
  mode,
  manager,
}: {
  tool: McpToolView
  record: McpServerRecord
  mode: ToolApprovalMode
  manager: McpManager
}) => {
  const { t } = useI18n()
  const id = useId()
  const stored = Object.hasOwn(record.toolPermissions, tool.name)
    ? record.toolPermissions[tool.name]
    : undefined
  const [confirming, setConfirming] = useState(false)
  const [refused, setRefused] = useState<McpProblem | undefined>()
  const effects = toolEffects(tool, tool, mode)
  // A name the list cannot keep a choice for: it follows the mode, and the row says so.
  const storable = isStorableToolName(tool.name)
  const save = (choice: Choice) =>
    setRefused(
      manager.setToolPermission(record.id, tool.name, choice === 'mode' ? undefined : choice),
    )
  const choose = (choice: Choice) => {
    if (choice === 'allow' && allowNeedsWarning(tool) && stored !== 'allow') {
      setConfirming(true)
      return
    }
    setConfirming(false)
    save(choice)
  }
  return (
    <li
      className="mcp-tool"
      data-tool={tool.key}
      data-tool-name={tool.name}
      data-permission={stored ?? 'mode'}
      data-rule={tool.rule ?? 'mode'}
      data-model={effects.model ?? 'none'}
      data-app={effects.app ?? 'none'}
    >
      <div className="mcp-tool__head">
        <span className="mono small wrap">{tool.mounted ? tool.key : tool.name}</span>
        {!tool.mounted && <span className="badge">{t('mcp.tool.appOnly')}</span>}
        {tool.readOnly && <span className="badge">{t('mcp.readOnly')}</span>}
        {isDestructive(tool) && (
          <span className="badge badge--warn" data-badge="destructive">
            {t('mcp.tool.destructive')}
          </span>
        )}
        {tool.app && (
          <span className="badge" data-badge="app">
            {t('mcp.tool.hasApp')}
          </span>
        )}
      </div>
      {tool.title && <span className="small wrap">{tool.title}</span>}
      {tool.description && <span className="muted small wrap">{tool.description}</span>}
      {tool.app && !record.apps && <span className="hint">{t('mcp.tool.appOff')}</span>}
      <div className="mcp-tool__perm">
        <select
          id={`${id}-perm`}
          aria-label={t('mcp.perm.for', { name: tool.name })}
          className="select select--compact"
          value={confirming ? 'allow' : (stored ?? 'mode')}
          disabled={!storable}
          onChange={(e) => choose(e.target.value as Choice)}
        >
          {CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {t(c.label)}
            </option>
          ))}
        </select>
        <span className="hint" data-effects>
          {effects.model && t('mcp.now.assistant', { what: t(EFFECT_LABEL[effects.model]) })}
          {effects.model && effects.app && ' · '}
          {effects.app && t('mcp.now.app', { what: t(EFFECT_LABEL[effects.app]) })}
        </span>
      </div>
      {!storable && <span className="hint">{t('mcp.perm.badName')}</span>}
      {tool.shared && (
        <span className="hint" data-shared>
          {t('mcp.perm.shared')}
        </span>
      )}
      {refused && <Problem problem={refused} />}
      {confirming && (
        <div className="mcp-tool__warn" role="alert">
          <p className="error">{t('mcp.perm.warn')}</p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn btn--small btn--danger"
              onClick={() => {
                setConfirming(false)
                save('allow')
              }}
            >
              {t('mcp.perm.warnConfirm')}
            </button>
            <button type="button" className="btn btn--small" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

/** One server: what it is, whether it is connected, its tools, and what can be done with it. */
const ServerRow = ({
  server,
  manager,
  mode,
}: {
  server: McpServerView
  manager: McpManager
  mode: ToolApprovalMode
}) => {
  const { t } = useI18n()
  const { record, status } = server
  const [busy, setBusy] = useState(false)
  const act = (run: () => Promise<void>) => {
    setBusy(true)
    void run()
      .catch(() => {})
      .finally(() => setBusy(false))
  }
  return (
    <li className="card prow" data-mcp={record.name} data-status={status}>
      <div className="prow__head">
        <span className="prow__name mono">{record.name}</span>
        <span className="prow__state">
          <span className={status === 'connected' ? 'badge badge--accent' : 'badge'} role="status">
            {t(STATUS[status])}
          </span>
          <Switch
            checked={record.enabled}
            disabled={busy}
            label={t('mcp.use', { name: record.name })}
            onChange={(on) => act(() => manager.setEnabled(record.id, on))}
          />
        </span>
      </div>
      <p className="muted small mono wrap">{record.url}</p>
      <p className="hint">
        {t(AUTHS.find((a) => a.value === record.auth)!.label)}
        {record.headerNames.length > 0 && `: ${record.headerNames.join(', ')}`}
      </p>
      {server.problem && <Problem problem={server.problem} />}
      {/* The server's skills (experimental): off until the person turns them on, here. */}
      <div className="across__row" data-mcp-skills={record.skills ? 'on' : 'off'}>
        <span className="across__name">{t('mcp.skills')}</span>
        <Switch
          checked={record.skills}
          disabled={busy}
          label={t('mcp.skillsFor', { name: record.name })}
          onChange={(on) => act(() => manager.setSkills(record.id, on))}
        />
      </div>
      <p className="hint">{t('mcp.skillsNote')}</p>
      {/* A tool's own interface in the chat: off until the person turns it on, here. */}
      <div className="across__row" data-mcp-apps={record.apps ? 'on' : 'off'}>
        <span className="across__name">{t('mcp.apps')}</span>
        <Switch
          checked={record.apps}
          disabled={busy}
          label={t('mcp.appsFor', { name: record.name })}
          onChange={(on) => act(() => manager.setApps(record.id, on))}
        />
      </div>
      <p className="hint">{t('mcp.appsNote')}</p>
      {status === 'connected' && (
        <details className="tools">
          <summary>{t('mcp.tools', { count: server.tools.length })}</summary>
          <p className="hint">{t('mcp.toolsNote', { mode: t(MODE_LABEL[mode]) })}</p>
          <ul role="list">
            {server.tools.map((tool) => (
              <ToolRow key={tool.name} tool={tool} record={record} mode={mode} manager={manager} />
            ))}
          </ul>
          {/* "Always ask" / "Block" kept for tools the server does not list now (fail-safe). */}
          {server.unlisted.length > 0 && (
            <div className="mcp-tool__kept" data-kept={server.unlisted.length}>
              <p className="hint">{t('mcp.perm.kept', { count: server.unlisted.length })}</p>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => manager.forgetUnlisted(record.id)}
              >
                {t('mcp.perm.forget')}
              </button>
            </div>
          )}
        </details>
      )}
      {/* What Refresh does, on the screen (a tooltip is not seen on a phone). */}
      {record.enabled && status === 'connected' && (
        <p className="hint" data-refresh-hint>
          {t('mcp.refreshHint')}
        </p>
      )}
      <div className="prow__actions">
        {status === 'needs-authorization' && (
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => manager.signIn(record.id)}
          >
            {t('mcp.signIn')}
          </button>
        )}
        {/* Connected: the tools, skills and apps read again over the same connection. Else: a
            new connection (after an error, a lost sign-in, a server that did not answer). */}
        {record.enabled && status === 'connected' && (
          <button
            type="button"
            className="btn btn--small"
            disabled={busy}
            data-action="refresh"
            onClick={() => act(() => manager.refresh(record.id))}
          >
            {t('mcp.refresh')}
          </button>
        )}
        {record.enabled && status !== 'connecting' && status !== 'connected' && (
          <button
            type="button"
            className="btn btn--small"
            disabled={busy}
            data-action="reconnect"
            onClick={() => act(() => manager.connect(record.id))}
          >
            {t('mcp.reconnect')}
          </button>
        )}
        {record.auth === 'oauth' && status === 'connected' && (
          <button
            type="button"
            className="btn btn--small"
            disabled={busy}
            onClick={() => act(() => manager.signOut(record.id))}
          >
            {t('mcp.signOut')}
          </button>
        )}
        <button
          type="button"
          className="btn btn--small btn--danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(t('mcp.removeConfirm', { name: record.name })))
              act(() => manager.remove(record.id))
          }}
        >
          {t('mcp.remove')}
        </button>
      </div>
    </li>
  )
}

/**
 * Settings → MCP servers: the person's own tool servers. Opening it loads the connector (the
 * core's `./mcp` and the MCP SDK, a chunk of their own).
 */
export default function McpSection({ approvalMode }: { approvalMode: ToolApprovalMode }) {
  const { t } = useI18n()
  const { manager, state, failed } = useMcp(true)
  const [adding, setAdding] = useState(false)
  return (
    <section className="settings__section" aria-labelledby="set-mcp">
      <h2 id="set-mcp" className="section-title">
        {t('mcp.title')}
      </h2>
      <p className="muted">{t('mcp.lead')}</p>
      <p className="hint">{t('mcp.questionsNote')}</p>
      {failed && (
        <p className="error" role="alert">
          {t('err.offline')}
        </p>
      )}
      {manager && state.servers.length === 0 && !adding && (
        <p className="muted">{t('mcp.empty')}</p>
      )}
      <ul className="prows" role="list">
        {manager &&
          state.servers.map((server) => (
            <ServerRow
              key={server.record.id}
              server={server}
              manager={manager}
              mode={approvalMode}
            />
          ))}
      </ul>
      {manager && adding ? (
        <AddForm manager={manager} onDone={() => setAdding(false)} />
      ) : (
        <div className="prow__actions">
          <button
            type="button"
            className="btn"
            disabled={!manager || state.servers.length >= MCP_LIMITS.maxServers}
            onClick={() => setAdding(true)}
          >
            {t('mcp.add')}
          </button>
        </div>
      )}
    </section>
  )
}
