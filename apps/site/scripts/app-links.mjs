// The Flutter app's app links (apps/app-flutter: its MCP sign-in on a phone comes back to the
// https address https://agent.dudko.dev/app-flutter/oauth-native - lib/oauth_client.dart's
// `appLinkRedirect`). The site vouches for the app at that ONE path, from one checked-in config,
// apps/app-flutter/app-links.json:
//
// - /.well-known/apple-app-site-association: iOS Universal Links (`applinks`, that path exactly)
//   and `webcredentials` (ASWebAuthenticationSession's https callback), for <Team ID>.<bundle id>;
// - /.well-known/assetlinks.json: Android App Links (`handle_all_urls`) for the package and the
//   SHA-256 fingerprints of the certificates that sign it (Google Play's app signing key and the
//   upload key).
//
// A security boundary: the files name exactly one app and one path. Nothing is invented: while
// the Team ID or the fingerprints are empty in the config, that file is NOT published and
// `missing` says what the owner must supply (assemble.mjs prints it); a malformed value fails the
// build. tests/app-links.test.ts holds every guard.

export const TEAM_ID = /^[A-Z0-9]{10}$/
export const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/
const ID = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/
const APP_LINK = { host: 'agent.dudko.dev', path: '/app-flutter/oauth-native' }

/**
 * The files for `config` and what is missing.
 * @param {any} config apps/app-flutter/app-links.json
 * @returns {{ files: Record<string, unknown>, missing: string[] }}
 */
export function appLinkFiles(config) {
  if (!config || typeof config !== 'object') throw new Error('app-links.json: not an object')
  const { host, path, appleTeamId, appleBundleId, androidPackage } = config
  const prints = config.androidSha256CertFingerprints
  // The one address the app signs in through, and nothing wider.
  if (host !== APP_LINK.host || path !== APP_LINK.path) {
    throw new Error(`app-links.json: the app link is ${APP_LINK.host}${APP_LINK.path}, exactly`)
  }
  if (typeof appleBundleId !== 'string' || !ID.test(appleBundleId))
    throw new Error('app-links.json: appleBundleId is not a bundle id')
  if (typeof androidPackage !== 'string' || !ID.test(androidPackage))
    throw new Error('app-links.json: androidPackage is not a package name')
  if (typeof appleTeamId !== 'string' || (appleTeamId !== '' && !TEAM_ID.test(appleTeamId)))
    throw new Error('app-links.json: appleTeamId is ten letters and digits (or empty)')
  if (
    !Array.isArray(prints) ||
    prints.some((/** @type {unknown} */ p) => typeof p !== 'string' || !FINGERPRINT.test(p))
  )
    throw new Error('app-links.json: androidSha256CertFingerprints are SHA-256s as AA:BB:...')
  if (new Set(prints).size !== prints.length)
    throw new Error('app-links.json: a fingerprint is listed twice')

  /** @type {Record<string, unknown>} */
  const files = {}
  /** @type {string[]} */
  const missing = []
  if (appleTeamId) {
    const appID = `${appleTeamId}.${appleBundleId}`
    files['.well-known/apple-app-site-association'] = {
      applinks: {
        details: [{ appIDs: [appID], components: [{ '/': path, comment: 'the MCP sign-in' }] }],
      },
      webcredentials: { apps: [appID] },
    }
  } else {
    missing.push(
      'the Apple Team ID (apps/app-flutter/app-links.json "appleTeamId"): no apple-app-site-association, so the iOS sign-in cannot come back to the app',
    )
  }
  if (prints.length) {
    files['.well-known/assetlinks.json'] = [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: androidPackage,
          sha256_cert_fingerprints: prints,
        },
      },
    ]
  } else {
    missing.push(
      'the Android signing certificates’ SHA-256 (apps/app-flutter/app-links.json "androidSha256CertFingerprints": Play Console -> App integrity -> App signing key and upload key): no assetlinks.json, so the Android sign-in cannot come back to the app',
    )
  }
  return { files, missing }
}
