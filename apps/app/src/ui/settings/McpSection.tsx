import { memo, useDeferredValue, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { useI18n } from '../../i18n/react.tsx'
import type { MessageKey } from '../../i18n/en.ts'
import type { Translate } from '../../i18n/format.ts'
import type { McpManager, McpServerView, McpToolView } from '../../mcp/manager.ts'
import {
  TOOL_GROUPS,
  allowNeedsWarning,
  allowWarningCount,
  choiceCounts,
  effectCounts,
  isDestructive,
  pickerValue,
  storedChoice,
  toolEffects,
  toolGroup,
  type ToolEffect,
  type ToolGroup,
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
import { askToEnd, endWork } from '../../state/work.ts'
import type { McpPrefill } from '../../agent/self-settings.ts'
import { SelfSettingsCard, type SelfCardProps } from './SelfSettingsCard.tsx'
import { RevealButton } from '../KeyForm.tsx'
import { Switch } from './Switch.tsx'
import { host } from '#app-host'

/**
 * How a server is signed in to. OAuth only where the host has an address the authorization server
 * can send the browser back to (`AppHost.features.mcpOAuth`: not an extension's page yet).
 */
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
const AddForm = ({
  manager,
  initial,
  onDone,
}: {
  manager: McpManager
  /** An address and a name to start with: the person types the key, or changes anything. */
  initial?: McpPrefill
  onDone: () => void
}) => {
  const { t } = useI18n()
  const base = useId()
  const [name, setName] = useState(initial?.name ?? '')
  const [url, setUrl] = useState(initial?.url ?? '')
  // The assistant opens the form for a server that wants a key.
  const [auth, setAuth] = useState<McpAuth>(initial ? 'headers' : 'none')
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
          {AUTHS.filter((a) => a.value !== 'oauth' || host.features.mcpOAuth).map((a) => (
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
                  autoFocus={Boolean(initial) && h.id === 0}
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
  autopilot: 'mcp.mode.autopilot',
  'ask-writes': 'mcp.mode.askWrites',
  'ask-all': 'mcp.mode.askAll',
  'read-only': 'mcp.mode.readOnly',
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
const EFFECTS: ToolEffect[] = ['runs', 'asks', 'blocked']

const GROUP_LABEL: Record<ToolGroup, MessageKey> = {
  app: 'mcp.group.app',
  write: 'mcp.group.write',
  interactive: 'mcp.group.interactive',
  read: 'mcp.group.read',
}

/** A group with more tools than this starts closed (its picker works while it is closed). */
const OPEN_UP_TO = 15
/** A server that lists more tools than this gets the name filter. */
const FILTER_FROM = 20

/**
 * The tool a filter's text finds: by its name, the name the assistant sees (without the server's
 * prefix, which every one of them has) or its title.
 */
const matches = (tool: McpToolView, needle: string, prefix: string): boolean =>
  tool.name.toLowerCase().includes(needle) ||
  (tool.key.startsWith(prefix) ? tool.key.slice(prefix.length) : tool.key)
    .toLowerCase()
    .includes(needle) ||
  Boolean(tool.title?.toLowerCase().includes(needle))

/**
 * What happens now to a set of tools' calls, said as a row says it - with how many of each when
 * they differ (under "By mode" an app-only group holds reads and writes).
 */
const effectsText = (tools: readonly McpToolView[], mode: ToolApprovalMode, t: Translate) => {
  const { model, app } = effectCounts(tools, mode)
  const what = (counts: Map<ToolEffect, number>) =>
    counts.size === 1
      ? t(EFFECT_LABEL[[...counts.keys()][0]])
      : EFFECTS.filter((e) => counts.has(e))
          .map((e) =>
            t('mcp.group.effectCount', { what: t(EFFECT_LABEL[e]), count: counts.get(e)! }),
          )
          .join(', ')
  return [
    model.size > 0 ? t('mcp.now.assistant', { what: what(model) }) : '',
    app.size > 0 ? t('mcp.now.app', { what: what(app) }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The permission of several tools at once - a group's, or "All tools" -, in their header: the
 * same choices as a tool's, and "Custom" - SHOWN (a disabled option) when the tools under it
 * differ, never chosen. A choice is written on every tool under it that can keep one, as ONE
 * batch (`setToolPermissions`): refused whole, and said, when it breaks a limit. "Always allow"
 * over tools that may destroy data names how many first, and is saved only on the second click.
 * The line says what happens now when the tools hold one choice, the counts of each when not.
 */
const PermissionPicker = ({
  heading,
  label,
  kind,
  tools,
  record,
  mode,
  manager,
}: {
  heading: string
  label: string
  kind: ToolGroup | 'all'
  tools: readonly McpToolView[]
  record: McpServerRecord
  mode: ToolApprovalMode
  manager: McpManager
}) => {
  const { t } = useI18n()
  const id = useId()
  const [warning, setWarning] = useState(0)
  const [refused, setRefused] = useState<McpProblem | undefined>()
  const names = tools.map((tool) => tool.name)
  const value = pickerValue(names, record.toolPermissions)
  // A tool whose name cannot keep a choice follows the mode (its row says so): left out.
  const settable = tools.filter((tool) => isStorableToolName(tool.name))
  const save = (choice: Choice) =>
    setRefused(
      manager.setToolPermissions(
        record.id,
        new Map(settable.map((tool) => [tool.name, choice === 'mode' ? undefined : choice])),
      ),
    )
  const choose = (choice: Choice) => {
    const covered = choice === 'allow' ? allowWarningCount(settable, record.toolPermissions) : 0
    setWarning(covered)
    if (covered === 0) save(choice)
  }
  const line =
    value === 'custom'
      ? CHOICES.flatMap((c) => {
          const count = choiceCounts(names, record.toolPermissions).get(c.value)
          return count ? [t('mcp.group.choiceCount', { choice: t(c.label), count })] : []
        }).join(' · ')
      : effectsText(tools, mode, t)
  return (
    <div className="mcp-picker" data-picker={kind} data-permission={value}>
      <div className="mcp-picker__head">
        <h3 className="mcp-picker__name">{heading}</h3>
        <select
          aria-label={label}
          aria-describedby={`${id}-line`}
          className="select select--compact"
          value={warning > 0 ? 'allow' : value}
          onChange={(e) => choose(e.target.value as Choice)}
        >
          {value === 'custom' && (
            <option value="custom" disabled>
              {t('mcp.perm.custom')}
            </option>
          )}
          {CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {t(c.label)}
            </option>
          ))}
        </select>
      </div>
      <p className="hint" id={`${id}-line`} data-effects>
        {line}
      </p>
      {refused && <Problem problem={refused} />}
      {warning > 0 && (
        <div className="mcp-tool__warn" role="alert">
          <p className="error">{t('mcp.perm.warnMany', { count: warning })}</p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn btn--small btn--danger"
              onClick={() => {
                setWarning(0)
                save('allow')
              }}
            >
              {t('mcp.perm.warnConfirm')}
            </button>
            <button type="button" className="btn btn--small" onClick={() => setWarning(0)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

interface ToolRowProps {
  tool: McpToolView
  /** The person's stored choice for it (absent: "By mode"). */
  stored: McpToolPermission | undefined
  serverId: string
  appsOn: boolean
  mode: ToolApprovalMode
  manager: McpManager
}

/**
 * One tool of the server's listing: its name as the assistant sees it (or "for the app only"),
 * what the server says of it (badges from its annotations, its title and description - text
 * only), the person's permission for it and what happens now under the chat's mode - from what
 * the tool GETS (the manager's rule for its key and whether its app is refused), never from the
 * stored choice alone. "Always allow" on a tool that may destroy data is said first and saved
 * only on the second click; a choice the list could not keep is refused and the row says why.
 */
const ToolRowView = ({ tool, stored, serverId, appsOn, mode, manager }: ToolRowProps) => {
  const { t } = useI18n()
  const id = useId()
  const [confirming, setConfirming] = useState(false)
  const [refused, setRefused] = useState<McpProblem | undefined>()
  const effects = toolEffects(tool, tool, mode)
  // A name the list cannot keep a choice for: it follows the mode, and the row says so.
  const storable = isStorableToolName(tool.name)
  const save = (choice: Choice) =>
    setRefused(
      manager.setToolPermission(serverId, tool.name, choice === 'mode' ? undefined : choice),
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
      {tool.app && !appsOn && <span className="hint">{t('mcp.tool.appOff')}</span>}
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

const TOOL_FIELDS = [
  'name',
  'key',
  'mounted',
  'readOnly',
  'destructive',
  'appCallable',
  'app',
  'title',
  'description',
  'rule',
  'appBlocked',
  'shared',
] as const satisfies readonly (keyof McpToolView)[]

/**
 * A row is drawn again only when something it shows changed: every snapshot is a new object, and
 * a server can list hundreds of tools - one choice must not redraw all of them.
 */
const ToolRow = memo(
  ToolRowView,
  (a, b) =>
    a.stored === b.stored &&
    a.mode === b.mode &&
    a.appsOn === b.appsOn &&
    a.serverId === b.serverId &&
    a.manager === b.manager &&
    TOOL_FIELDS.every((f) => a.tool[f] === b.tool[f]),
)

/** Rows drawn in one go: a group of hundreds comes in batches, one a frame. */
const ROWS_AT_ONCE = 16

/**
 * A group's rows, in batches of `ROWS_AT_ONCE` a frame: the page keeps answering while a group of
 * hundreds of tools opens (all 75 rows in one commit were a 400 ms task on a CPU slowed four
 * times, as a phone's; in batches the longest was about 55 ms).
 */
const GroupRows = ({
  tools,
  record,
  mode,
  manager,
}: {
  tools: readonly McpToolView[]
  record: McpServerRecord
  mode: ToolApprovalMode
  manager: McpManager
}) => {
  const [drawn, setDrawn] = useState(ROWS_AT_ONCE)
  useEffect(() => {
    if (drawn >= tools.length) return
    const frame = requestAnimationFrame(() => setDrawn((n) => n + ROWS_AT_ONCE))
    return () => cancelAnimationFrame(frame)
  }, [drawn, tools.length])
  return (
    <ul role="list">
      {tools.slice(0, drawn).map((tool) => (
        <ToolRow
          key={tool.name}
          tool={tool}
          stored={storedChoice(record.toolPermissions, tool.name)}
          serverId={record.id}
          appsOn={record.apps}
          mode={mode}
          manager={manager}
        />
      ))}
    </ul>
  )
}

/**
 * One group of a server's tools: its header (name and count, its picker, what happens now) and
 * its tools, collapsible - one with more than `OPEN_UP_TO` starts closed, and its rows are drawn
 * only while it is open. With a filter, the rows that match (`shown`); the picker still sets the
 * WHOLE group, and the summary says how many of how many are shown.
 */
const ToolGroupSection = ({
  group,
  tools,
  shown,
  open,
  onOpen,
  record,
  mode,
  manager,
}: {
  group: ToolGroup
  tools: readonly McpToolView[]
  shown?: readonly McpToolView[]
  open: boolean
  onOpen: (open: boolean) => void
  record: McpServerRecord
  mode: ToolApprovalMode
  manager: McpManager
}) => {
  const { t } = useI18n()
  const name = t(GROUP_LABEL[group])
  return (
    <section className="mcp-group" data-group={group} data-count={tools.length}>
      <PermissionPicker
        heading={t('mcp.group.head', { group: name, count: tools.length })}
        label={t('mcp.perm.forGroup', { group: name })}
        kind={group}
        tools={tools}
        record={record}
        mode={mode}
        manager={manager}
      />
      <details
        className="mcp-group__list"
        open={open}
        onToggle={(e) => {
          if (e.currentTarget.open !== open) onOpen(e.currentTarget.open)
        }}
      >
        <summary>
          {shown
            ? t('mcp.group.shown', { shown: shown.length, count: tools.length })
            : t('mcp.group.list')}
        </summary>
        {open && (
          // Drawn anew for another filter: its rows come in batches again.
          <GroupRows
            key={shown ? `shown:${shown.length}` : 'all'}
            tools={shown ?? tools}
            record={record}
            mode={mode}
            manager={manager}
          />
        )}
      </details>
    </section>
  )
}

/**
 * A connected server's tools: "All tools" (one picker for every tool), then the tools in their
 * groups (`toolGroup`: each tool in one, the risk first) - and, for a server that lists more than
 * `FILTER_FROM`, a name filter that narrows the rows inside each group and nothing else: a
 * group's picker and "All tools" still act on the whole group or the whole server, as the card
 * says under the filter.
 */
const ToolsPanel = ({
  server,
  mode,
  manager,
}: {
  server: McpServerView
  mode: ToolApprovalMode
  manager: McpManager
}) => {
  const { t } = useI18n()
  const id = useId()
  const { record, tools } = server
  const [filter, setFilter] = useState('')
  // Typing stays quick with hundreds of rows: they follow a moment later.
  const needle = useDeferredValue(filter).trim().toLowerCase()
  const [open, setOpen] = useState<Partial<Record<ToolGroup, boolean>>>({})
  const groups = useMemo(
    () =>
      TOOL_GROUPS.map((group) => ({
        group,
        members: tools.filter((tool) => toolGroup(tool) === group),
      })).filter((g) => g.members.length > 0),
    [tools],
  )
  const filtering = tools.length > FILTER_FROM && needle !== ''
  const prefix = `${record.name}__`
  const onFilter = (text: string) => {
    setFilter(text)
    // A group the filter finds a tool in opens; none is closed by it.
    const typed = text.trim().toLowerCase()
    if (!typed) return
    setOpen((was) => {
      const next = { ...was }
      for (const { group, members } of groups)
        if (members.some((tool) => matches(tool, typed, prefix))) next[group] = true
      return next
    })
  }
  return (
    <>
      <p className="hint" data-groups-note>
        {t('mcp.groupsNote')}
      </p>
      {tools.length > 0 && (
        <PermissionPicker
          heading={t('mcp.group.head', { group: t('mcp.group.all'), count: tools.length })}
          label={t('mcp.perm.forAll', { name: record.name })}
          kind="all"
          tools={tools}
          record={record}
          mode={mode}
          manager={manager}
        />
      )}
      {tools.length > FILTER_FROM && (
        <div className="field mcp-filter">
          <label htmlFor={`${id}-filter`}>{t('mcp.filter')}</label>
          <input
            id={`${id}-filter`}
            className="input"
            type="search"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
          />
          <p className="hint">{t('mcp.filterNote')}</p>
        </div>
      )}
      {groups.map(({ group, members }) => (
        <ToolGroupSection
          key={group}
          group={group}
          tools={members}
          {...(filtering ? { shown: members.filter((tool) => matches(tool, needle, prefix)) } : {})}
          open={open[group] ?? members.length <= OPEN_UP_TO}
          onOpen={(now) => setOpen((was) => ({ ...was, [group]: now }))}
          record={record}
          mode={mode}
          manager={manager}
        />
      ))}
    </>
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
  const [forgetRefused, setForgetRefused] = useState<McpProblem | undefined>()
  const [refused, setRefused] = useState<McpProblem | undefined>()
  const act = (run: () => Promise<McpProblem | void>) => {
    setBusy(true)
    setRefused(undefined)
    void run()
      .then((problem) => setRefused(problem || undefined))
      .catch(() => {})
      .finally(() => setBusy(false))
  }
  /**
   * A change that closes the server's connection, which the answers being written may be using:
   * they are asked about, stopped and saved first. `question`: what the change asks anyway.
   */
  const actEnding = (run: () => Promise<McpProblem | void>, question?: string) => {
    if (askToEnd(question, t('chats.stops'))) act(() => endWork(run))
  }
  /** A switch of the server: off closes what it uses, on only adds to the next run. */
  const set = (on: boolean, run: () => Promise<McpProblem | void>) =>
    on ? act(run) : actEnding(run)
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
            onChange={(on) => set(on, () => manager.setEnabled(record.id, on))}
          />
        </span>
      </div>
      <p className="muted small mono wrap">{record.url}</p>
      <p className="hint">
        {t(AUTHS.find((a) => a.value === record.auth)!.label)}
        {record.headerNames.length > 0 && `: ${record.headerNames.join(', ')}`}
      </p>
      {server.problem && <Problem problem={server.problem} />}
      {refused && <Problem problem={refused} />}
      {/* The server's skills (experimental): off until the person turns them on, here. */}
      <div className="across__row" data-mcp-skills={record.skills ? 'on' : 'off'}>
        <span className="across__name">{t('mcp.skills')}</span>
        <Switch
          checked={record.skills}
          disabled={busy}
          label={t('mcp.skillsFor', { name: record.name })}
          onChange={(on) => set(on, () => manager.setSkills(record.id, on))}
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
          onChange={(on) => set(on, () => manager.setApps(record.id, on))}
        />
      </div>
      <p className="hint">{t('mcp.appsNote')}</p>
      {status === 'connected' && (
        <details className="tools">
          <summary>{t('mcp.tools', { count: server.tools.length })}</summary>
          <p className="hint">{t('mcp.toolsNote', { mode: t(MODE_LABEL[mode]) })}</p>
          <ToolsPanel server={server} mode={mode} manager={manager} />
          {/* "Always ask" / "Block" kept for tools the server does not list now (fail-safe). */}
          {server.unlisted.length > 0 && (
            <div className="mcp-tool__kept" data-kept={server.unlisted.length}>
              <p className="hint">{t('mcp.perm.kept', { count: server.unlisted.length })}</p>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => setForgetRefused(manager.forgetUnlisted(record.id))}
              >
                {t('mcp.perm.forget')}
              </button>
              {forgetRefused && <Problem problem={forgetRefused} />}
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
            onClick={() => actEnding(() => manager.signOut(record.id))}
          >
            {t('mcp.signOut')}
          </button>
        )}
        <button
          type="button"
          className="btn btn--small btn--danger"
          disabled={busy}
          onClick={() =>
            actEnding(
              () => manager.remove(record.id),
              t('mcp.removeConfirm', { name: record.name }),
            )
          }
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
export default function McpSection({
  approvalMode,
  self,
}: {
  approvalMode: ToolApprovalMode
  self: SelfCardProps
}) {
  const { t } = useI18n()
  const { manager, state, failed } = useMcp(true)
  // An address the assistant offered (`connect_mcp_server`): the form opens with it, once.
  const { prefill, onPrefillUsed } = self
  const [adding, setAdding] = useState(Boolean(prefill))
  const [initial, setInitial] = useState(prefill)
  useEffect(() => {
    if (!prefill) return
    setInitial(prefill)
    setAdding(true)
    onPrefillUsed()
  }, [prefill, onPrefillUsed])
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
      {/* The app's own, first: built in, not one of the person's servers. */}
      <SelfSettingsCard self={self} />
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
        <AddForm
          key={initial?.url ?? ''}
          manager={manager}
          initial={initial}
          onDone={() => {
            setAdding(false)
            setInitial(undefined)
          }}
        />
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
