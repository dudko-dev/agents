// The `deploy` tool of the in-browser mode: the HUMAN step of a pipeline. Every call is asked of
// the person first - the core's tool-approval gate (`toolApproval.rules: { deploy: 'ask' }`, set
// for every node by LocalStudio, whatever else it allows) - and only then publishes: a folder of
// the workspace becomes "deployed" (its .zip to download, its preview in this browser). Rejected,
// the run stops at that node (LocalStudio stops it) and says so. Pushing to GitHub or GitLab is not
// here: it would need a token scoped to one repository - later.
import { defineTool, type AgentToolSet, type VirtualFileSystem } from '@dudko.dev/agent-web'
import { z } from 'zod'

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
}

export const createDeployTools = (
  vfs: VirtualFileSystem,
  onDeployed: (d: Deployment) => void,
): AgentToolSet => ({
  [DEPLOY_TOOL]: defineTool({
    description:
      'Publish a folder of the workspace once the person approves (they are asked every time): its files become a .zip to download and a preview in this browser. Call it once, with the folder of the site, e.g. { "folder": "/site" }. Pushing to GitHub or GitLab is not available here.',
    inputSchema: z.object({
      folder: z.string().min(1).max(200).describe('The folder to publish, e.g. "/site"'),
    }),
    promptHint: '{ folder: "/site" }',
    execute: async ({ folder }) => {
      const dir = deployFolder(folder)
      if (!dir) throw new Error(`deploy: "${folder}" is not a folder of the workspace`)
      const files = (await vfs.list(dir)).map((f) => f.path)
      if (!files.some((f) => /\/index\.html?$/i.test(f))) {
        throw new Error(`deploy: ${dir} has no index.html - nothing to publish`)
      }
      const d = { folder: dir, files, at: Date.now() }
      onDeployed(d)
      return {
        deployed: dir,
        files,
        targets: ['a .zip download', 'a preview in this browser'],
        notAvailable: 'a push to GitHub or GitLab (it needs a token scoped to one repository)',
      }
    },
  }),
})
