// The decisions of `store-submit.mjs`: what goes to review, what is left alone, what a person has
// to do first. No network.
import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { appleJwt, planAndroid, planApple } from './store-submit.mjs'

const valid = { id: 'b27', processingState: 'VALID' }

test('the App Store token: ES256, the key id, ten minutes, verifiable', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const now = 1_800_000_000_000
  const jwt = appleJwt({ keyId: 'KID', issuerId: 'ISS', privateKey: pem, now })
  const [head, body, signature] = jwt.split('.')
  const json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString())
  assert.deepEqual(json(head), { alg: 'ES256', kid: 'KID', typ: 'JWT' })
  assert.deepEqual(json(body), {
    iss: 'ISS',
    iat: 1_800_000_000,
    exp: 1_800_000_600,
    aud: 'appstoreconnect-v1',
  })
  const verify = createVerify('SHA256')
  verify.update(`${head}.${body}`)
  assert.equal(Buffer.from(signature, 'base64url').length, 64, 'the raw r|s form, not DER')
  assert.ok(
    verify.verify(
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  )
})

test('Apple: no version yet makes one', () => {
  const plan = planApple({ versions: [], build: valid, version: '0.1.1' })
  assert.equal(plan.action, 'submit')
  assert.equal(plan.create, true)
})

test('Apple: a live version and nothing else makes a new one', () => {
  const versions = [{ id: 'v1', versionString: '0.0.1', state: 'READY_FOR_SALE' }]
  assert.equal(planApple({ versions, build: valid, version: '0.1.1' }).create, true)
})

test('Apple: a version being prepared, or rejected, takes the build and the new number', () => {
  for (const state of [
    'PREPARE_FOR_SUBMISSION',
    'REJECTED',
    'DEVELOPER_REJECTED',
    'METADATA_REJECTED',
  ]) {
    const versions = [{ id: 'v1', versionString: '0.0.1', state }]
    const plan = planApple({ versions, build: valid, version: '0.1.1' })
    assert.deepEqual(
      { action: plan.action, use: plan.use, rename: plan.rename, create: plan.create },
      { action: 'submit', use: 'v1', rename: true, create: undefined },
      state,
    )
  }
  const same = [{ id: 'v1', versionString: '0.1.1', state: 'PREPARE_FOR_SUBMISSION' }]
  assert.equal(planApple({ versions: same, build: valid, version: '0.1.1' }).rename, false)
})

test('Apple: a version that waits for review is left alone unless told otherwise', () => {
  const versions = [{ id: 'v1', versionString: '0.0.1', state: 'WAITING_FOR_REVIEW' }]
  const kept = planApple({ versions, build: valid, version: '0.1.1', pendingBuild: 'b1' })
  assert.equal(kept.action, 'refuse')
  assert.match(kept.reason, /cancel pending/)
  const replaced = planApple({
    versions,
    build: valid,
    version: '0.1.1',
    pendingBuild: 'b1',
    cancelPending: true,
  })
  assert.deepEqual(
    {
      action: replaced.action,
      cancel: replaced.cancel,
      use: replaced.use,
      rename: replaced.rename,
    },
    { action: 'submit', cancel: 'v1', use: 'v1', rename: true },
  )
})

test('Apple: a version in review is never withdrawn', () => {
  const versions = [{ id: 'v1', versionString: '0.0.1', state: 'IN_REVIEW' }]
  const plan = planApple({ versions, build: valid, version: '0.1.1', cancelPending: true })
  assert.equal(plan.action, 'refuse')
  assert.match(plan.reason, /IN_REVIEW/)
})

test('Apple: the same version with the same build, already waiting, is skipped', () => {
  const versions = [{ id: 'v1', versionString: '0.1.1', state: 'WAITING_FOR_REVIEW' }]
  const plan = planApple({ versions, build: valid, version: '0.1.1', pendingBuild: 'b27' })
  assert.equal(plan.action, 'skip')
  // Another build of the same version is not the same submission.
  const other = planApple({ versions, build: valid, version: '0.1.1', pendingBuild: 'b26' })
  assert.equal(other.action, 'refuse')
})

test('Apple: an approved version that waits for its release is a person’s to decide', () => {
  const versions = [{ id: 'v1', versionString: '0.0.1', state: 'PENDING_DEVELOPER_RELEASE' }]
  const plan = planApple({ versions, build: valid, version: '0.1.1', cancelPending: true })
  assert.equal(plan.action, 'refuse')
  assert.match(plan.reason, /release or reject/)
})

test('Apple: a build that is missing or still processed, or a bad version, stops it', () => {
  assert.equal(planApple({ versions: [], build: undefined, version: '0.1.1' }).action, 'refuse')
  const processing = { id: 'b', processingState: 'PROCESSING' }
  assert.equal(planApple({ versions: [], build: processing, version: '0.1.1' }).action, 'refuse')
  for (const version of ['', undefined, 'v0.1.1', '0.1.1+27', '0.1.1.2'])
    assert.equal(
      planApple({ versions: [], build: valid, version }).action,
      'refuse',
      String(version),
    )
})

const tracks = [
  { track: 'production', releases: [{ versionCodes: ['20'], status: 'completed' }] },
  { track: 'internal', releases: [{ versionCodes: ['27'], status: 'completed' }] },
]

test('Android: a version code of the internal track becomes the production release', () => {
  assert.equal(planAndroid({ tracks, versionCode: '27' }).action, 'release')
  assert.equal(planAndroid({ tracks, versionCode: 27 }).action, 'release')
})

test('Android: already in production is skipped; older, unknown or not a number is refused', () => {
  assert.equal(planAndroid({ tracks, versionCode: '20' }).action, 'skip')
  const older = [
    ...tracks,
    { track: 'alpha', releases: [{ versionCodes: ['19'], status: 'completed' }] },
  ]
  assert.match(planAndroid({ tracks: older, versionCode: '19' }).reason, /older/)
  assert.match(planAndroid({ tracks, versionCode: '28' }).reason, /on no track/)
  for (const versionCode of ['', undefined, '27a', '-1'])
    assert.equal(planAndroid({ tracks, versionCode }).action, 'refuse', String(versionCode))
})

test('Android: no production track yet still takes the first release', () => {
  const first = [{ track: 'internal', releases: [{ versionCodes: ['27'], status: 'completed' }] }]
  assert.equal(planAndroid({ tracks: first, versionCode: '27' }).action, 'release')
})
