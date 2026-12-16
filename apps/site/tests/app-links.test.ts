// The Flutter app's app links (scripts/app-links.mjs): the site vouches for ONE app at ONE path,
// only with values the config proves - an empty Team ID or fingerprint list publishes nothing and
// says so, a malformed one fails the build. A security boundary: every `guard:` is
// mutation-checked.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { appLinkFiles } from '../scripts/app-links.mjs'

const AASA = '.well-known/apple-app-site-association'
const ASSETLINKS = '.well-known/assetlinks.json'
const PRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'))
  .join(':')
  .replace(/^00/, 'AB')
const base = {
  host: 'agent.dudko.dev',
  path: '/app-flutter/oauth-native',
  appleTeamId: '',
  appleBundleId: 'dev.dudko.agent',
  androidPackage: 'dev.dudko.agent',
  androidSha256CertFingerprints: [] as string[],
}
const checkedIn = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../app-flutter/app-links.json', import.meta.url)), 'utf8'),
)

test('the checked-in config is valid, for the app link the app signs in through', () => {
  const { missing } = appLinkFiles(checkedIn)
  assert.equal(checkedIn.host, base.host)
  assert.equal(checkedIn.path, base.path)
  assert.equal(checkedIn.appleBundleId, 'dev.dudko.agent')
  assert.equal(checkedIn.androidPackage, 'dev.dudko.agent')
  const dart = readFileSync(
    fileURLToPath(new URL('../../app-flutter/lib/oauth_client.dart', import.meta.url)),
    'utf8',
  )
  assert.ok(dart.includes(`'https://${checkedIn.host}${checkedIn.path}'`))
  assert.equal(
    missing.length,
    (checkedIn.appleTeamId ? 0 : 1) + (checkedIn.androidSha256CertFingerprints.length ? 0 : 1),
  )
})

test('guard: nothing is published, and both are named missing, while the config is empty', () => {
  const { files, missing } = appLinkFiles(base)
  assert.deepEqual(files, {})
  assert.equal(missing.length, 2)
  assert.match(missing[0], /Team ID/)
  assert.match(missing[1], /SHA-256/)
})

test('guard: the Apple file names this one app and this one path, exactly', () => {
  const { files, missing } = appLinkFiles({ ...base, appleTeamId: 'ABCDE12345' })
  assert.deepEqual(Object.keys(files), [AASA])
  assert.equal(missing.length, 1)
  assert.deepEqual(files[AASA], {
    applinks: {
      details: [
        {
          appIDs: ['ABCDE12345.dev.dudko.agent'],
          components: [{ '/': '/app-flutter/oauth-native', comment: 'the MCP sign-in' }],
        },
      ],
    },
    webcredentials: { apps: ['ABCDE12345.dev.dudko.agent'] },
  })
})

test('guard: the Android file names this one package and only the given fingerprints', () => {
  const { files, missing } = appLinkFiles({ ...base, androidSha256CertFingerprints: [PRINT] })
  assert.deepEqual(Object.keys(files), [ASSETLINKS])
  assert.equal(missing.length, 1)
  assert.deepEqual(files[ASSETLINKS], [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'dev.dudko.agent',
        sha256_cert_fingerprints: [PRINT],
      },
    },
  ])
})

test('guard: another host or path - a wider one above all - is refused', () => {
  for (const change of [
    { host: 'dudko.dev' },
    { host: 'evil.example' },
    { path: '/' },
    { path: '/app-flutter/*' },
    { path: '/app-flutter/' },
    { path: '/app-flutter/oauth-native/' },
    { path: '/app-flutter/oauth-native*' },
  ]) {
    assert.throws(() => appLinkFiles({ ...base, ...change }), /exactly/, JSON.stringify(change))
  }
})

test('guard: a malformed Team ID, fingerprint or id fails the build', () => {
  for (const change of [
    { appleTeamId: 'abcde12345' },
    { appleTeamId: 'ABCDE1234' },
    { appleTeamId: 'ABCDE12345.dev.dudko.agent' },
    { appleTeamId: null },
    { androidSha256CertFingerprints: [PRINT.toLowerCase()] },
    { androidSha256CertFingerprints: [PRINT.slice(3)] },
    { androidSha256CertFingerprints: [PRINT.replace(/:/g, '')] },
    { androidSha256CertFingerprints: ['TODO'] },
    { androidSha256CertFingerprints: [PRINT, PRINT] },
    { androidSha256CertFingerprints: PRINT },
    { appleBundleId: '*' },
    { appleBundleId: '' },
    { androidPackage: 'dev.dudko.*' },
  ]) {
    assert.throws(
      () => appLinkFiles({ ...base, ...change }),
      /app-links\.json/,
      JSON.stringify(change),
    )
  }
  assert.throws(() => appLinkFiles(null), /app-links\.json/)
})
