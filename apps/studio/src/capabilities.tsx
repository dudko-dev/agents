// What a node of the in-browser mode can be given besides its model - each a part of the library,
// not a copy: the workspace files (the core's VirtualFileSystem on this device, the fs_* tools of
// `createFileTools`), the person's own MCP servers (`useMcpServers` of the React package's `./mcp`
// entry: their list in localStorage under the Studio's own key, OAuth back to this page, tokens
// never stored by the Studio) and their own skills (text kept in localStorage). A node gets one only
// when it ticks it in the inspector. All of this runs in the in-browser mode only (LocalStudio):
// none of it talks to an executor.
import { useEffect, useState } from 'react'
import { defineSkill, type Skill, type VirtualFileSystem } from '@dudko.dev/agent-web'
import { useVirtualFiles } from '@dudko.dev/agent-web-react'
import type { UseMcpServersReturn } from '@dudko.dev/agent-web-react/mcp'
import { serverUrlProblem } from './local-models.ts'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// ── Skills ───────────────────────────────────────────────────────────────────

export const SKILLS_KEY = 'agent-studio:skills'

/** The stored skills, each checked by the core (`defineSkill`); a broken one is dropped. */
export const parseSkills = (raw: string | null | undefined): Skill[] => {
  try {
    const list = JSON.parse(raw ?? '[]') as unknown
    if (!Array.isArray(list)) return []
    const out: Skill[] = []
    for (const s of list) {
      try {
        const { name, description, content } = defineSkill(s as Skill)
        if (!out.some((o) => o.name === name)) out.push({ name, description, content })
      } catch {
        // not a skill
      }
    }
    return out
  } catch {
    return []
  }
}

export const readSkills = (): Skill[] => {
  try {
    return parseSkills(localStorage.getItem(SKILLS_KEY))
  } catch {
    return []
  }
}

export const saveSkills = (skills: Skill[]): void => {
  try {
    localStorage.setItem(SKILLS_KEY, JSON.stringify(skills))
  } catch {
    // private mode: kept for this visit
  }
}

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
  <details className="st-card st-model st-cap">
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
  skills: Skill[]
  onChange: (skills: Skill[]) => void
}) => {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState<string>()
  return (
    <Card title="Skills" state={skills.length ? `${skills.length}` : 'none'} ok={skills.length > 0}>
      <ul className="st-cap__list" aria-label="Skills">
        {skills.map((s) => (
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
        aria-label="Add a skill"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const skill = defineSkill({
              name: name.trim(),
              description: description.trim(),
              content,
            })
            onChange([...skills.filter((s) => s.name !== skill.name), skill])
            setName('')
            setDescription('')
            setContent('')
            setError(undefined)
          } catch (err) {
            setError(errorText(err))
          }
        }}
      >
        <label className="st-field">
          <span>Skill name</span>
          <input
            name="skill-name"
            spellCheck={false}
            placeholder="house-style"
            value={name}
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
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
        {error ? <small className="st-error">{error}</small> : null}
        <button type="submit" className="st-btn st-btn--small" disabled={!name || !description}>
          Add skill
        </button>
      </form>
      <p className="st-muted st-small">
        Kept in this browser. A node uses a skill once you tick it in the node’s inspector; the
        model reads its instructions when it picks it.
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
const Thumb = ({
  path,
  dataUrl,
}: {
  path: string
  dataUrl: (path: string) => Promise<string | undefined>
}) => {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let alive = true
    void dataUrl(path).then((u) => alive && setSrc(u))
    return () => {
      alive = false
    }
  }, [path, dataUrl])
  return src ? <img className="st-thumb" src={src} alt="" width={28} height={28} /> : null
}

export const FilesPanel = ({
  vfs,
  onPreview,
  refreshKey,
}: {
  vfs: VirtualFileSystem
  /** Open a page of the workspace in the Preview pane. */
  onPreview?: (path: string) => void
  /** Changes when the workspace may have: a run ended. */
  refreshKey?: string | number
}) => {
  const files = useVirtualFiles(vfs)
  const refresh = files.refresh
  useEffect(() => {
    if (refreshKey !== undefined) void refresh()
  }, [refreshKey, refresh])
  return (
    <Card
      title="Files"
      state={files.files.length ? `${files.files.length}` : 'none'}
      ok={files.files.length > 0}
    >
      <ul className="st-cap__list" aria-label="Files">
        {files.files.map((f) => (
          <li key={f.path} data-file={f.path}>
            {f.mimeType.startsWith('image/') ? (
              <Thumb path={f.path} dataUrl={files.dataUrl} />
            ) : null}
            <span className="st-cap__name" title={f.path}>
              {f.path}
            </span>
            <span className="st-muted st-small">{f.size} B</span>
            {onPreview && /\.html?$/i.test(f.path) ? (
              <button
                type="button"
                className="st-link"
                aria-label={`Preview ${f.path}`}
                onClick={() => onPreview(f.path)}
              >
                Preview
              </button>
            ) : null}
            <button
              type="button"
              className="st-link"
              aria-label={`Delete ${f.path}`}
              onClick={() => void files.remove(f.path)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="st-btn st-btn--small" onClick={() => void files.refresh()}>
        Refresh
      </button>
      <p className="st-muted st-small">
        The workspace on this device: what a node with “Workspace files” reads and writes (fs_*
        tools).
      </p>
    </Card>
  )
}
