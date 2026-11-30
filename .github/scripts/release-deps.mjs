// Which packages of a release plan may be published now: a package is held back while a package of
// this workspace that it depends on at run time is not on npm at the version its tarball will pin.
// `pnpm pack` replaces `workspace:*` with that package's own version, so publishing the dependant
// first would ship a manifest that names a version npm does not have - every install of it fails.
// Pure: `isPublished(name, version)` is given (release-plan.mjs asks npm; the tests stub it).
//
// Held back means "not in this run", never "dropped": once the dependency is on npm, the next
// release run publishes it. A dependency earlier in the same plan does NOT count as published: the
// publish jobs run with `fail-fast: false`, so a failed publish of the dependency would not stop
// the dependant's.

/** The run-time dependencies a packed manifest pins to a workspace package's version. */
const RUNTIME = ['dependencies', 'optionalDependencies']

/**
 * @param {{ name: string, version: string }[]} todo the packages whose version is not on npm
 * @param {Map<string, { name: string, version: string, dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }>} workspace every package of the workspace by name
 * @param {(name: string, version: string) => boolean} isPublished
 * @returns {{ publish: typeof todo, held: { pkg: typeof todo[number], missing: string[] }[] }}
 */
export const withPublishedDeps = (todo, workspace, isPublished) => {
  const publish = []
  const held = []
  for (const pkg of todo) {
    const manifest = workspace.get(pkg.name)
    const missing = []
    for (const field of RUNTIME) {
      for (const [name, spec] of Object.entries(manifest?.[field] ?? {})) {
        if (typeof spec !== 'string' || !spec.startsWith('workspace:')) continue
        const dep = workspace.get(name)
        if (!dep) {
          missing.push(`${name} (not in this workspace)`)
          continue
        }
        if (!isPublished(name, dep.version)) missing.push(`${name}@${dep.version}`)
      }
    }
    if (missing.length) held.push({ pkg, missing })
    else publish.push(pkg)
  }
  return { publish, held }
}
