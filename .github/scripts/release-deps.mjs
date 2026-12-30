// Which packages of a release plan may be published now: a package is held back while a package of
// this workspace that it depends on at run time is not on npm at the version its tarball will pin.
// `pnpm pack` replaces `workspace:*` with that package's own version, so publishing the dependant
// first would ship a manifest that names a version npm does not have - every install of it fails.
// Pure: `isPublished(name, version)` is given (release-plan.mjs asks npm; the tests stub it).
//
// A dependency that IS on npm at that version must also be the code that version was published
// from: when its source changed since (a new export, say) and its version was not bumped, the
// dependant built against the new source would pin the old published version - and fail on load
// (`@dudko.dev/agent-web-element@0.0.1` imported three names `@dudko.dev/agent-web-ui@0.0.1` did not
// have). `isCurrent(name, version)` answers `true` when the workspace's source of that package is
// what that version was published from, else why not (release-source.mjs compares with the
// version's release tag); such a dependant is held back until the dependency's version is bumped
// and published.
//
// Held back means "not in this run", never "dropped": once the dependency is on npm, the next
// release run publishes it. A dependency earlier in the same plan does NOT count as published: the
// publish jobs run with `fail-fast: false`, so a failed publish of the dependency would not stop
// the dependant's.

/**
 * Holds back a package whose NAME npm does not have yet: npm's Trusted Publisher is set on an
 * existing package, so a first version is published by hand. Without this the publish job of a new
 * package would fail in every release run until then.
 *
 * @template {{ name: string }} T
 * @param {T[]} todo the packages whose version is not on npm
 * @param {(name: string) => boolean} isOnNpm
 * @returns {{ publish: T[], unborn: T[] }}
 */
export const withKnownNames = (todo, isOnNpm) => {
  const publish = []
  const unborn = []
  for (const pkg of todo) (isOnNpm(pkg.name) ? publish : unborn).push(pkg)
  return { publish, unborn }
}

/** The run-time dependencies a packed manifest pins to a workspace package's version. */
const RUNTIME = ['dependencies', 'optionalDependencies']

/**
 * @param {{ name: string, version: string }[]} todo the packages whose version is not on npm
 * @param {Map<string, { name: string, version: string, dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }>} workspace every package of the workspace by name
 * @param {(name: string, version: string) => boolean} isPublished
 * @param {(name: string, version: string) => true | string} isCurrent the workspace's source of a
 *   published dependency is what that version was published from (`true`), or why not
 * @returns {{ publish: typeof todo, held: { pkg: typeof todo[number], missing: string[], stale: string[] }[] }}
 */
export const withPublishedDeps = (todo, workspace, isPublished, isCurrent) => {
  if (typeof isCurrent !== 'function')
    throw new TypeError('withPublishedDeps: isCurrent is required')
  const publish = []
  const held = []
  for (const pkg of todo) {
    const manifest = workspace.get(pkg.name)
    const missing = []
    const stale = []
    for (const field of RUNTIME) {
      for (const [name, spec] of Object.entries(manifest?.[field] ?? {})) {
        if (typeof spec !== 'string' || !spec.startsWith('workspace:')) continue
        const dep = workspace.get(name)
        if (!dep) {
          missing.push(`${name} (not in this workspace)`)
          continue
        }
        if (!isPublished(name, dep.version)) {
          missing.push(`${name}@${dep.version}`)
          continue
        }
        const current = isCurrent(name, dep.version)
        if (current !== true) stale.push(`${name}@${dep.version} (${current || 'changed'})`)
      }
    }
    if (missing.length || stale.length) held.push({ pkg, missing, stale })
    else publish.push(pkg)
  }
  return { publish, held }
}
