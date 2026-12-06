// What a node of the in-browser mode can be given besides its model - each a part of the library,
// not a copy: the workspace files (the core's VirtualFileSystem on this device, the fs_* tools of
// `createFileTools`), the person's own MCP servers (`useMcpServers` of the React package's `./mcp`
// entry: their list in localStorage under the Studio's own key, OAuth back to this page, tokens
// never stored by the Studio) and their own skills (text kept in localStorage). A node gets one only
// when it ticks it in the inspector. All of this runs in the in-browser mode only (LocalStudio):
// none of it talks to an executor.
import { useEffect, useMemo, useState } from 'react'
import { defineSkill, type Skill, type VirtualFileSystem } from '@dudko.dev/agent-web'
import { useVirtualFiles } from '@dudko.dev/agent-web-react'
import type { UseMcpServersReturn } from '@dudko.dev/agent-web-react/mcp'
import { serverUrlProblem } from './local-models.ts'
import { BUILTIN_SKILLS, isBuiltinSkill } from './builtin-skills.ts'
import type { StoredSkill } from './skills-store.ts'
import { entryPagesOf } from './file-tree.ts'
import { workspaceSource } from './file-source.ts'
import { DeleteAllFiles, downloadZip, FileTree } from './FilesView.tsx'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// ── Skills ───────────────────────────────────────────────────────────────────

const Card = ({
  title,
  state,
  ok,
  children,
}: {
  title: string
  state: string
  ok?: boolean
  children: React.ReactNode
}) => (
  <details className="st-card st-model st-cap" data-panel={title}>
    <summary className="st-model__summary">
      <span className="st-model__title">{title}</span>
      <span className={`st-model__state st-cap__state${ok ? ' is-ok' : ''}`}>{state}</span>
    </summary>
    <div className="st-model__body">{children}</div>
  </details>
)

export const SkillsPanel = ({
  skills,
  onChange,
}: {
  skills: StoredSkill[]
  onChange: (skills: StoredSkill[]) => void
}) => {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState<string>()
  // The built-in whose copy the form is editing, if any.
  const [editing, setEditing] = useState<string>()
  const own = skills.filter((s) => !isBuiltinSkill(s.name))
  const copyOf = (builtin: string) => skills.find((s) => s.name === builtin && s.copyOf === builtin)
  const edit = (skill: Skill) => {
    setEditing(skill.name)
    setName(skill.name)
    setDescription(skill.description)
    setContent(skill.content)
    setError(undefined)
  }
  const clear = () => {
    setEditing(undefined)
    setName('')
    setDescription('')
    setContent('')
    setError(undefined)
  }
  return (
    <Card
      title="Skills"
      state={`${BUILTIN_SKILLS.length} built-in${own.length ? ` + ${own.length}` : ''}`}
      ok
    >
      <h3 className="st-cap__heading">Built-in</h3>
      <ul className="st-cap__list st-cap__list--skills" aria-label="Built-in skills">
        {BUILTIN_SKILLS.map((b) => {
          const copy = copyOf(b.name)
          return (
            <li key={b.name}>
              <span className="st-cap__name">{b.name}</span>
              <span className={`st-cap__badge${copy ? ' is-edited' : ''}`}>
                {copy ? 'Your copy' : 'Built-in'}
              </span>
              <details className="st-cap__view">
                <summary aria-label={`View ${b.name}`}>View</summary>
                <p className="st-muted st-small">{(copy ?? b).description}</p>
                <pre className="st-cap__text" tabIndex={0} aria-label={`${b.name} instructions`}>
                  {(copy ?? b).content}
                </pre>
              </details>
              {copy ? (
                <>
                  <button
                    type="button"
                    className="st-link"
                    aria-label={`Edit your copy of ${b.name}`}
                    onClick={() => edit(copy)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="st-link"
                    aria-label={`Reset ${b.name} to the built-in`}
                    onClick={() => {
                      onChange(skills.filter((s) => s !== copy))
                      if (editing === b.name) clear()
                    }}
                  >
                    Reset
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="st-link"
                  aria-label={`Duplicate ${b.name} to edit`}
                  onClick={() => edit(b)}
                >
                  Duplicate to edit
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <h3 className="st-cap__heading">Yours</h3>
      <ul className="st-cap__list" aria-label="Your skills">
        {own.map((s) => (
          <li key={s.name}>
            <span className="st-cap__name">{s.name}</span>
            <button
              type="button"
              className="st-link"
              aria-label={`Remove the skill ${s.name}`}
              onClick={() => onChange(skills.filter((o) => o.name !== s.name))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="st-model__keyform"
        aria-label={editing ? `Your copy of ${editing}` : 'Add a skill'}
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const skill = defineSkill({
              name: editing ?? name.trim(),
              description: description.trim(),
              content,
            })
            if (!editing && isBuiltinSkill(skill.name)) {
              throw new Error(
                `"${skill.name}" is a built-in skill: use "Duplicate to edit" on it to change it.`,
              )
            }
            const stored: StoredSkill = editing ? { ...skill, copyOf: editing } : skill
            onChange([...skills.filter((s) => s.name !== skill.name), stored])
            clear()
          } catch (err) {
            setError(errorText(err))
          }
        }}
      >
        {editing ? (
          <p className="st-small">
            Your copy of <code>{editing}</code>: every node that names it uses your copy until you
            reset it.
          </p>
        ) : null}
        <label className="st-field">
          <span>Skill name</span>
          <input
            name="skill-name"
            spellCheck={false}
            placeholder="house-style"
            value={name}
            readOnly={Boolean(editing)}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="st-field">
          <span>When to use it</span>
          <input
            name="skill-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="st-field">
          <span>Skill instructions</span>
          <textarea
            name="skill-content"
            rows={editing ? 10 : 4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
        {error ? <small className="st-error">{error}</small> : null}
        <div className="st-cap__actions">
          <button type="submit" className="st-btn st-btn--small" disabled={!name || !description}>
            {editing ? 'Save copy' : 'Add skill'}
          </button>
          {editing ? (
            <button type="button" className="st-btn st-btn--small st-btn--ghost" onClick={clear}>
              Cancel
            </button>
          ) : null}
        </div>
      </form>
      <p className="st-muted st-small">
        The built-in skills teach a site's design system, layout, motion, copy, art direction and
        quality; the website example's nodes use them. Yours and your copies are kept in this
        browser. A node uses a skill once you tick it in the node’s inspector; the model reads its
        instructions when it picks it.
      </p>
    </Card>
  )
}

// ── MCP servers ──────────────────────────────────────────────────────────────

const STATUS_WORD: Record<string, string> = {
  idle: 'not connected',
  connecting: 'connecting…',
  connected: 'connected',
  error: 'error',
  'needs-authorization': 'sign-in needed',
}

export const McpPanel = ({ mcp }: { mcp: UseMcpServersReturn }) => {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [auth, setAuth] = useState<'none' | 'bearer' | 'oauth'>('none')
  const [token, setToken] = useState('')
  const [error, setError] = useState<string>()
  const problem = url ? serverUrlProblem(url) : undefined
  return (
    <Card
      title="MCP servers"
      state={mcp.connectedCount ? `${mcp.connectedCount} connected` : 'none connected'}
      ok={mcp.connectedCount > 0}
    >
      <ul className="st-cap__list" aria-label="MCP servers">
        {mcp.servers.map((s) => (
          <li key={s.name} data-server={s.name}>
            <span className="st-cap__name" title={s.url}>
              {s.name}
            </span>
            <span className={`st-cap__status st-cap__status--${s.status}`}>
              {STATUS_WORD[s.status] ?? s.status}
            </span>
            {s.status === 'needs-authorization' ? (
              <button type="button" className="st-link" onClick={() => mcp.authorize(s.name)}>
                Sign in
              </button>
            ) : s.status !== 'connected' && s.status !== 'connecting' ? (
              <button type="button" className="st-link" onClick={() => void mcp.reconnect(s.name)}>
                Connect
              </button>
            ) : null}
            <button
              type="button"
              className="st-link"
              aria-label={`Remove the server ${s.name}`}
              onClick={() => void mcp.remove(s.name)}
            >
              Remove
            </button>
            {s.error ? <small className="st-error st-cap__error">{s.error}</small> : null}
          </li>
        ))}
      </ul>
      <form
        className="st-model__keyform"
        aria-label="Add an MCP server"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim() || !url.trim() || problem) return
          setError(undefined)
          mcp
            .add({
              name: name.trim(),
              url: url.trim(),
              auth,
              ...(auth === 'bearer' ? { token: token.trim() } : {}),
            })
            .then(() => {
              setName('')
              setUrl('')
              setToken('')
            })
            .catch((err: unknown) => setError(errorText(err)))
        }}
      >
        <label className="st-field">
          <span>Server name</span>
          <input
            name="mcp-name"
            spellCheck={false}
            placeholder="docs"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="st-field">
          <span>Server URL</span>
          <input
            name="mcp-url"
            type="url"
            inputMode="url"
            spellCheck={false}
            placeholder="https://example.com/mcp"
            value={url}
            aria-invalid={Boolean(problem)}
            onChange={(e) => setUrl(e.target.value)}
          />
          {problem ? <small className="st-error">{problem}</small> : null}
        </label>
        <label className="st-field">
          <span>Sign-in</span>
          <select
            name="mcp-auth"
            value={auth}
            onChange={(e) => setAuth(e.target.value as typeof auth)}
          >
            <option value="none">None</option>
            <option value="bearer">Bearer token (this visit only)</option>
            <option value="oauth">OAuth</option>
          </select>
        </label>
        {auth === 'bearer' ? (
          <label className="st-field">
            <span>Token</span>
            <input
              name="mcp-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
        ) : null}
        {error ? <small className="st-error">{error}</small> : null}
        <button
          type="submit"
          className="st-btn st-btn--small"
          disabled={!name.trim() || !url.trim() || Boolean(problem)}
        >
          Add server
        </button>
      </form>
      <p className="st-muted st-small">
        Your own servers (Streamable HTTP), called straight from this page; a server must allow this
        origin (CORS). A node uses one once you tick it in the node’s inspector.
      </p>
    </Card>
  )
}

// ── Workspace files ──────────────────────────────────────────────────────────

/** A picture of the workspace, small, beside its name (img-src allows data: URIs). */
export const FilesPanel = ({
  vfs,
  onPreview,
  onBrowse,
  refreshKey,
  onDeleteAll,
  deleteAllDisabledReason,
}: {
  vfs: VirtualFileSystem
  /** Open a site's page in the Preview pane. */
  onPreview?: (path: string) => void
  /** Open the Files view (the tree and a file's preview), at a file if given. */
  onBrowse?: (path?: string) => void
  /** Changes when the workspace may have: a run ended, a node finished. */
  refreshKey?: string | number
  /** "Delete all files": empty the workspace, after its question. */
  onDeleteAll?: () => Promise<void>
  /** Why "Delete all files" is off now (a run is going). */
  deleteAllDisabledReason?: string
}) => {
  const files = useVirtualFiles(vfs)
  const refresh = files.refresh
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (refreshKey !== undefined) void refresh()
  }, [refreshKey, refresh])
  const source = useMemo(() => workspaceSource(vfs), [vfs])
  const entry = entryPagesOf(files.files.map((f) => f.path))[0]
  return (
    <Card
      title="Files"
      state={files.files.length ? `${files.files.length}` : 'none'}
      ok={files.files.length > 0}
    >
      {entry && onPreview ? (
        <button
          type="button"
          className="st-btn st-btn--primary st-files__preview"
          onClick={() => onPreview(entry)}
        >
          Preview site <span className="st-muted st-small">{entry}</span>
        </button>
      ) : null}
      {files.files.length ? (
        <div className="st-files__actions">
          {onBrowse ? (
            <button type="button" className="st-btn st-btn--small" onClick={() => onBrowse()}>
              Open files
            </button>
          ) : null}
          <button
            type="button"
            className="st-btn st-btn--small"
            onClick={() =>
              void downloadZip(source, '/').catch((e: unknown) => setError(errorText(e)))
            }
          >
            Download all (.zip)
          </button>
          <button type="button" className="st-btn st-btn--small" onClick={() => void refresh()}>
            Refresh
          </button>
          {onDeleteAll ? (
            <DeleteAllFiles
              small
              files={files.files}
              onDeleteAll={() => onDeleteAll().then(refresh)}
              {...(deleteAllDisabledReason ? { disabledReason: deleteAllDisabledReason } : {})}
              onError={setError}
            />
          ) : null}
        </div>
      ) : files.loading ? null : (
        <p className="st-muted st-small st-files__note" data-testid="files-empty">
          No files in the workspace.
        </p>
      )}
      {error ? <small className="st-error">{error}</small> : null}
      <div className="st-files__tree">
        <FileTree
          source={source}
          files={files.files}
          onOpen={(path) => onBrowse?.(path)}
          {...(onPreview ? { onPreview } : {})}
          onDelete={(path) => void files.remove(path)}
          onError={setError}
        />
      </div>
      <p className="st-muted st-small">
        The workspace on this device: what a node with “Workspace files” reads and writes (fs_*
        tools). Each run also keeps the files as they were after every step (the run’s node
        outputs).
      </p>
    </Card>
  )
}
