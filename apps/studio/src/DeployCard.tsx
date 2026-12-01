// The Deploy card: the human step. It says what the pipeline wants to publish and lets the person
// choose WHERE - this browser only (a .zip and the live preview), or also a commit to their own
// GitHub / GitLab repository - with the repository, the branch and the list of files shown BEFORE
// anything is sent. Nothing leaves the page from here: the token is saved to the vault on Approve
// and the choice handed to the deploy tool through the gate (publish.ts); the tool sends it.
import { useEffect, useState } from 'react'
import type { CredentialStore } from '@dudko.dev/agent-web'
import {
  API_BASE,
  branchProblem,
  defaultBranch,
  repoProblem,
  tokenRef,
  type PublishProvider,
  type PublishTarget,
} from './publish.ts'

type Choice = 'browser' | PublishProvider

interface Remembered {
  choice: Choice
  repo: Partial<Record<PublishProvider, string>>
  openPr: boolean
  enablePages: boolean
}

// What the form shows next time (never the token: that is in the vault).
const FORM_KEY = 'agent-studio:publish'
const readForm = (): Remembered => {
  const empty: Remembered = { choice: 'browser', repo: {}, openPr: false, enablePages: false }
  try {
    const raw = JSON.parse(localStorage.getItem(FORM_KEY) ?? 'null') as Partial<Remembered> | null
    if (!raw || typeof raw !== 'object') return empty
    return {
      choice: raw.choice === 'github' || raw.choice === 'gitlab' ? raw.choice : 'browser',
      repo: {
        ...(typeof raw.repo?.github === 'string' ? { github: raw.repo.github } : {}),
        ...(typeof raw.repo?.gitlab === 'string' ? { gitlab: raw.repo.gitlab } : {}),
      },
      openPr: raw.openPr === true,
      enablePages: raw.enablePages === true,
    }
  } catch {
    return empty
  }
}
const saveForm = (r: Remembered) => {
  try {
    localStorage.setItem(FORM_KEY, JSON.stringify(r))
  } catch {
    // private mode
  }
}

const NAMES: Record<PublishProvider, string> = { github: 'GitHub', gitlab: 'GitLab' }
const TOKEN_HELP: Record<PublishProvider, string> = {
  github:
    'A fine-grained personal access token for this ONE repository: Contents - read and write (and Pages - read and write for GitHub Pages, Pull requests - read and write for a pull request).',
  gitlab: 'A project access token of this ONE project, role Developer or above, scope api.',
}

export const DeployCard = ({
  folder,
  files,
  runId,
  keys,
  onApprove,
  onReject,
}: {
  folder: string
  /** The folder's files, as the person will see them pushed (relative paths); undefined: reading. */
  files: string[] | undefined
  runId: string | undefined
  keys: CredentialStore
  onApprove: (target: PublishTarget | undefined) => void
  onReject: () => void
}) => {
  const [form, setForm] = useState<Remembered>(readForm)
  const [branch, setBranch] = useState(() => defaultBranch(runId))
  const [message, setMessage] = useState('Publish the site from Pipeline Studio')
  const [token, setToken] = useState('')
  const [saved, setSaved] = useState<Partial<Record<PublishProvider, boolean>>>({})
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const provider = form.choice === 'browser' ? undefined : form.choice

  // Whether a token is saved for each provider (asked of the vault; the token is not kept here).
  useEffect(() => {
    let alive = true
    void Promise.all(
      (['github', 'gitlab'] as const).map(async (p) => [p, !!(await keys.getApiKey(tokenRef(p)))]),
    )
      .then((pairs) => alive && setSaved(Object.fromEntries(pairs)))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [keys])

  const update = (patch: Partial<Remembered>) => {
    const next = { ...form, ...patch }
    setForm(next)
    saveForm(next)
  }
  const repo = provider ? (form.repo[provider] ?? '') : ''
  const repoIssue = provider ? repoProblem(provider, repo) : undefined
  const branchIssue = provider ? branchProblem(branch) : undefined
  const hasToken = provider ? Boolean(token.trim()) || (saved[provider] && !replacing) : true
  const ready =
    !busy &&
    files !== undefined &&
    (!provider || (!repoIssue && !branchIssue && hasToken && message.trim().length > 0))
  const host = provider ? new URL(API_BASE[provider]).host : undefined

  const approve = async () => {
    if (!ready) return
    if (!provider) {
      onApprove(undefined)
      return
    }
    setBusy(true)
    setProblem(undefined)
    try {
      // Kept in the vault (encrypted at rest) - read back by the deploy tool, sent to the API only.
      if (token.trim()) await keys.setApiKey(tokenRef(provider), token.trim())
      setToken('')
      onApprove({
        provider,
        repo,
        branch,
        message: message.trim(),
        openPr: form.openPr,
        enablePages: provider === 'github' && form.enablePages,
      })
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const forget = async () => {
    if (!provider) return
    await keys.deleteApiKey(tokenRef(provider)).catch(() => {})
    setSaved((s) => ({ ...s, [provider]: false }))
    setReplacing(false)
  }

  return (
    <div
      className="st-approval"
      role="alertdialog"
      aria-label="Approve the deploy"
      data-testid="approval"
    >
      <strong>Deploy needs your approval</strong>
      <p>
        The pipeline wants to publish <code>{folder}</code>: its files become a .zip to download and
        a live preview here. Choose whether it also goes to your own repository - nothing is sent
        until you approve.
      </p>
      <div className="st-tabs st-publish__targets" role="group" aria-label="Publish to">
        {(['browser', 'github', 'gitlab'] as const).map((c) => (
          <button
            key={c}
            type="button"
            className={`st-tab${form.choice === c ? ' is-active' : ''}`}
            aria-pressed={form.choice === c}
            onClick={() => update({ choice: c })}
          >
            {c === 'browser' ? 'This browser' : NAMES[c]}
          </button>
        ))}
      </div>
      {provider ? (
        <div className="st-publish" data-testid="publish-form">
          <label className="st-field">
            <span>Repository</span>
            <input
              name="publish-repo"
              value={repo}
              placeholder={provider === 'github' ? 'owner/name' : 'group/project'}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={repo !== '' && Boolean(repoIssue)}
              onChange={(e) =>
                update({ repo: { ...form.repo, [provider]: e.target.value.trim() } })
              }
            />
            {repo && repoIssue ? <small className="st-error-text">{repoIssue}</small> : null}
          </label>
          <label className="st-field">
            <span>Branch</span>
            <input
              name="publish-branch"
              value={branch}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(branchIssue)}
              onChange={(e) => setBranch(e.target.value.trim())}
            />
            {branchIssue ? <small className="st-error-text">{branchIssue}</small> : null}
          </label>
          <label className="st-field">
            <span>Commit message</span>
            <input
              name="publish-message"
              value={message}
              maxLength={200}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          {saved[provider] && !replacing ? (
            <p className="st-publish__token" data-testid="publish-token-saved">
              A {NAMES[provider]} token is saved in this browser&apos;s vault, sent to {host} only.{' '}
              <button type="button" className="st-link" onClick={() => setReplacing(true)}>
                Replace
              </button>{' '}
              <button type="button" className="st-link" onClick={() => void forget()}>
                Forget
              </button>
            </p>
          ) : (
            <div className="st-field">
              <label className="st-field">
                <span>{NAMES[provider]} token</span>
                <input
                  name="publish-token"
                  type="password"
                  value={token}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="publish-token-help"
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
              <small id="publish-token-help" className="st-muted">
                {TOKEN_HELP[provider]} Kept encrypted in this browser&apos;s vault, sent to {host}{' '}
                only.
              </small>
            </div>
          )}
          <label className="st-check">
            <input
              type="checkbox"
              checked={form.openPr}
              onChange={(e) => update({ openPr: e.target.checked })}
            />
            Open a {provider === 'github' ? 'pull request' : 'merge request'} into the default
            branch
          </label>
          {provider === 'github' ? (
            <label className="st-check">
              <input
                type="checkbox"
                checked={form.enablePages}
                onChange={(e) => update({ enablePages: e.target.checked })}
              />
              Enable GitHub Pages for this branch
            </label>
          ) : null}
          <div className="st-publish__summary" data-testid="publish-summary">
            <p>
              On approval, ONE commit goes to <code>{repo || '…'}</code>, branch{' '}
              <code>{branch || '…'}</code>, through {host} - {files?.length ?? '…'} files at the
              repository&apos;s root:
            </p>
            <ul className="st-publish__files" aria-label="Files to publish">
              {(files ?? []).map((f) => (
                <li key={f}>
                  <code>{f}</code>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {problem ? (
        <p className="st-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="st-approval__actions">
        <button
          type="button"
          className="st-btn st-btn--primary"
          disabled={!ready}
          onClick={() => void approve()}
        >
          {provider ? `Approve and publish to ${NAMES[provider]}` : 'Approve and deploy'}
        </button>
        <button type="button" className="st-btn" onClick={onReject} disabled={busy}>
          Reject
        </button>
      </div>
    </div>
  )
}
