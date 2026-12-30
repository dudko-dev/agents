/**
 * Every plugin of the Flutter app with native code for iOS or macOS ships a Swift package
 * (`Package.swift`). Without one the Flutter tool builds the plugin with CocoaPods only, warns,
 * and says that will become an error in a later Flutter; the app has no Podfile.
 *
 *   node .github/scripts/swift-packages.mjs <app directory>     (after `flutter pub get` there)
 *
 * The plugins of the app's pubspec.lock are read from `.flutter-plugins-dependencies`, which
 * `flutter pub get` writes and the Flutter tool itself goes by: per platform, each plugin with its
 * folder, whether it has native code and whether iOS and macOS share one (`darwin/`). The
 * manifest is looked for where the tool looks: `<plugin>/<ios|macos|darwin>/<name>/Package.swift`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const APPLE = ['ios', 'macos']

/** The package names of a pubspec.lock: the keys two spaces under `packages:`. */
export const lockedPackages = (lock) => {
  const names = new Set()
  let inPackages = false
  // A checkout on Windows has CRLF.
  for (const line of lock.split(/\r?\n/)) {
    if (/^[^\s#]/.test(line)) inPackages = line === 'packages:'
    else if (inPackages) {
      const name = /^ {2}(\w+):$/.exec(line)
      if (name) names.add(name[1])
    }
  }
  return names
}

/**
 * The iOS and macOS implementations of the app at `appDir` that have no Swift package.
 *
 * @param {string} appDir
 * @returns {{ checked: number, missing: { name: string, platform: string, expected: string }[] }}
 */
export const swiftPackagesOf = (appDir) => {
  const read = (name) => {
    const path = join(appDir, name)
    if (!existsSync(path)) throw new Error(`no ${path}: run "flutter pub get" in ${appDir} first`)
    return readFileSync(path, 'utf8')
  }
  const locked = lockedPackages(read('pubspec.lock'))
  const { plugins } = JSON.parse(read('.flutter-plugins-dependencies'))
  const missing = []
  let checked = 0
  for (const platform of APPLE) {
    const listed = plugins?.[platform]
    // Nothing listed would pass without having looked at anything.
    if (!listed?.length) throw new Error(`no ${platform} plugins listed: nothing was checked`)
    for (const plugin of listed) {
      if (!locked.has(plugin.name)) {
        throw new Error(`${plugin.name} is not in pubspec.lock: run "flutter pub get" again`)
      }
      // A plugin that is Dart only on this platform has nothing to build.
      if (plugin.native_build === false) continue
      checked++
      const folder = plugin.shared_darwin_source ? 'darwin' : platform
      const expected = join(plugin.path, folder, plugin.name, 'Package.swift')
      if (!existsSync(expected)) missing.push({ name: plugin.name, platform, expected })
    }
  }
  return { checked, missing }
}

const main = ([appDir]) => {
  if (!appDir) {
    console.error('usage: swift-packages.mjs <app directory>')
    return 2
  }
  const { checked, missing } = swiftPackagesOf(appDir)
  if (missing.length === 0) {
    console.log(`Every native iOS / macOS plugin has a Swift package (${checked} checked).`)
    return 0
  }
  console.error('Plugins without Swift Package Manager support:')
  for (const { name, platform, expected } of missing) {
    console.error(`- ${name} (${platform}): no ${expected}`)
  }
  console.error('Use a plugin that has a Package.swift, or add one to ours.')
  return 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
