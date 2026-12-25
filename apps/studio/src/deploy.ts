// The `deploy` tool of the in-browser mode: the HUMAN step of a pipeline. Every call is asked of
// the person first - the core's tool-approval gate (`toolApproval.rules: { deploy: 'ask' }`, set
// for every node by LocalStudio, whatever else it allows) - and only then publishes: a folder of
// the workspace becomes "deployed" (its .zip to download, its live preview here) and, when the
// person chose it on the card, a commit in their GitHub or GitLab repository (publish.ts) - the
// target handed over by the `PublishGate` for that approved call only. Rejected, the run stops at
// that node (LocalStudio stops it) and says so; nothing is sent anywhere.
import { defineTool, type AgentToolSet, type VirtualFileSystem } from '@dudko.dev/agent-web'
import { z } from 'zod'
import type { PublishFile, PublishGate, PublishResult, PublishTarget } from './publish.ts'
import { sitePath } from './site-preview.ts'

export const DEPLOY_TOOL = 'deploy'

/** The approval rule every node gets: the deploy tool is always asked, never allowed by a mode. */
export const DEPLOY_RULES = { [DEPLOY_TOOL]: 'ask' } as const

/** A folder of the workspace, absolute, normalised; anything that climbs out is refused. */
export const deployFolder = (folder: string): string | undefined => {
  const parts = folder.replace(/\\/g, '/').split('/').filter(Boolean)
  if (!parts.length || parts.some((p) => p === '..' || p === '.')) return undefined
  return `/${parts.join('/')}/`
}

export interface Deployment {
  folder: string
  files: string[]
  at: number
  /** The commit made in the person's repository, when they chose one. */
  published?: PublishResult
  /** Why the push did not happen (the folder is still deployed here). */
  publishError?: string
}

export interface RemotePublishing {
  /** What the person approved on the card, taken once per call. */
  gate: PublishGate
  /** Sends the files (publish.ts, with the token from the vault). */
  publish: (target: PublishTarget, files: PublishFile[]) => Promise<PublishResult>
}

const decode = (content: string, encoding: 'utf8' | 'base64'): Uint8Array =>
  encoding === 'base64'
    ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(content)

/** A folder's files as a repository gets them: paths relative to the folder. */
export const folderFiles = async (
  vfs: VirtualFileSystem,
  folder: string,
): Promise<PublishFile[]> => {
  const out: PublishFile[] = []
  for (const info of await vfs.list(folder)) {
    const path = sitePath(folder, info.path)
    const f = path ? await vfs.read(info.path) : undefined
    if (path && f) out.push({ path, data: decode(f.content, f.encoding) })
  }
  return out
}

export const createDeployTools = (
  vfs: VirtualFileSystem,
  onDeployed: (d: Deployment) => void,
  remote?: RemotePublishing,
): AgentToolSet => ({
  [DEPLOY_TOOL]: defineTool({
    description:
      'Publish a folder of the workspace once the person approves (they are asked every time, and choose where it goes): its files become a .zip to download and a live preview in this browser, and - if the person picks it on the card - a commit in their GitHub or GitLab repository. Call it once, with the folder of the site, e.g. { "folder": "/site" }.',
    inputSchema: z.object({
      folder: z.string().min(1).max(200).describe('The folder to publish, e.g. "/site"'),
    }),
    promptHint: '{ folder: "/site" }',
    execute: async ({ folder }, options) => {
      const dir = deployFolder(folder)
      if (!dir) throw new Error(`deploy: "${folder}" is not a folder of the workspace`)
      const files = (await vfs.list(dir)).map((f) => f.path)
      if (!files.some((f) => /\/index\.html?$/i.test(f))) {
        throw new Error(`deploy: ${dir} has no index.html - nothing to publish`)
      }
      // The person's choice for THIS approved call, if any (taken once: a second call without a
      // new approval publishes nothing remote).
      const target = remote?.gate.take(options?.toolCallId)
      const d: Deployment = { folder: dir, files, at: Date.now() }
      if (target && remote) {
        try {
          d.published = await remote.publish(target, await folderFiles(vfs, dir))
        } catch (err) {
          d.publishError = err instanceof Error ? err.message : String(err)
        }
      }
      onDeployed(d)
      return {
        deployed: dir,
        files,
        targets: [
          'a .zip download',
          'a live preview in this browser',
          ...(d.published
            ? [`${d.published.provider}: ${d.published.repo}, branch ${d.published.branch}`]
            : []),
        ],
        ...(d.published
          ? {
              commit: d.published.commitUrl,
              ...(d.published.pullRequestUrl ? { pullRequest: d.published.pullRequestUrl } : {}),
              ...(d.published.pagesUrl ? { pages: d.published.pagesUrl } : {}),
            }
          : {}),
        ...(d.publishError ? { publishFailed: d.publishError } : {}),
        ...(target ? {} : { repository: 'none chosen by the person' }),
      }
    },
  }),
})
