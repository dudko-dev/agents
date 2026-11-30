// Is the workspace's source of a package what one of its published versions was built from? The
// release tag of that version (`<dir>-v<version>`, pushed by release.yml when it published it) is
// compared with HEAD on what the package's files are built from. A change there with the version
// left as it is means a dependant built now would pin a published version that does not have the
// new code (release-deps.mjs says why that is held back).
//
// The plan job checks out one commit without tags, so the one tag needed is fetched, one commit
// deep. The answer is `true`, or the reason it is not: never a guess - no tag, or a failed
// comparison, is a reason too (the dependant waits; nothing is published on an unknown).
import { spawnSync } from 'node:child_process'

/** What a package's published files are built from, relative to its directory. */
export const SOURCE_PATHS = ['src', 'tsup.config.ts']

const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' })

/**
 * @param {{ cwd: string, dir: string, version: string, fetch?: boolean }} at the repository's
 *   root, the package's directory under `packages/`, the published version; `fetch: false` to use
 *   only the tags already there
 * @returns {true | string} `true` when nothing it is built from changed since that version's tag
 */
export const sourceCurrent = ({ cwd, dir, version, fetch = true }) => {
  const tag = `${dir}-v${version}`
  const ref = `refs/tags/${tag}`
  const has = () => git(cwd, ['rev-parse', '--quiet', '--verify', `${ref}^{commit}`]).status === 0
  if (!has() && fetch)
    git(cwd, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+${ref}:${ref}`])
  if (!has()) return `no release tag ${tag} to compare its source with`
  const paths = SOURCE_PATHS.map((p) => `packages/${dir}/${p}`)
  const diff = git(cwd, ['diff', '--quiet', `${ref}^{commit}`, 'HEAD', '--', ...paths])
  if (diff.status === 0) return true
  if (diff.status === 1) return `its source changed since ${tag}: bump its version and publish it`
  return `cannot compare its source with ${tag}: ${(diff.stderr || '').trim() || `exit ${diff.status}`}`
}
