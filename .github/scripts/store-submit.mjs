// App Store Connect and Google Play for `store-submit.yml`: say where a build stands in each
// store, and hand it to the store's review.
//
// https://developer.apple.com/documentation/appstoreconnectapi
// https://developers.google.com/android-publisher/api-ref/rest
//
// The keys come from the environment, never from the command line, and are never printed:
//   APP_STORE_CONNECT_API_KEY_P8, APP_STORE_CONNECT_KEY_ID, APP_STORE_CONNECT_ISSUER_ID
//   PLAY_SERVICE_ACCOUNT_JSON
//
//   node store-submit.mjs apple   <status|submit> <IOS|MAC_OS> <bundle id> [<version> <build>]
//   node store-submit.mjs android <status|production> <package> [<version code>]
//
// `status` only reads. `submit` (Apple) puts the build on the version that can be edited (making
// it, or renaming it to <version>), and sends that version to App Review. `production` (Android)
// makes the version code a full release of the production track, which Google reviews.
// NOTES (optional) is the "what is new" text: every language the store already has gets it.
// CANCEL_PENDING=true lets `submit` withdraw a version that waits for review, to send this one in
// its place; without it such a version stops the run.
//
// The pure part (`appleJwt`, `planApple`, `planAndroid`) is what the tests pin
// (`store-submit.test.mjs`); the rest is plain HTTP.

import { createSign } from 'node:crypto'
import { appendFileSync } from 'node:fs'

const b64url = (value) => Buffer.from(value).toString('base64url')

/** A token of App Store Connect: ES256, twenty minutes at most. */
export const appleJwt = ({ keyId, issuerId, privateKey, now = Date.now() }) => {
  const iat = Math.floor(now / 1000)
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }))
  const body = b64url(
    JSON.stringify({ iss: issuerId, iat, exp: iat + 600, aud: 'appstoreconnect-v1' }),
  )
  const signer = createSign('SHA256')
  signer.update(`${head}.${body}`)
  const signature = signer.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `${head}.${body}.${signature.toString('base64url')}`
}

/** A version of these can take a build and a new number. */
const EDITABLE = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
])
/** A version of these is in Apple's hands. */
const PENDING = new Set(['WAITING_FOR_REVIEW', 'IN_REVIEW'])
/** A version of these is past review and not yet out: a person decides about it. */
const HELD = new Set([
  'PENDING_DEVELOPER_RELEASE',
  'PENDING_APPLE_RELEASE',
  'PROCESSING_FOR_APP_STORE',
])

/**
 * What `submit` does, given the app's versions (`{ id, versionString, state }`), the build
 * (`{ id, processingState }` or nothing) and what was asked.
 *   refuse - a person has to do something first; `reason` says what
 *   skip   - this build of this version is already with Apple
 *   submit - `create` a version or `use` one (renaming it when `rename`), after `cancel`ling
 * @returns {{ action: 'refuse' | 'skip' | 'submit', reason: string, use?: string, rename?: boolean, create?: boolean, cancel?: string }}
 */
export const planApple = ({ versions, build, version, pendingBuild, cancelPending = false }) => {
  if (!/^\d+(\.\d+){0,2}$/.test(version ?? '')) {
    return {
      action: 'refuse',
      reason: `not a version of the App Store: ${JSON.stringify(version)}`,
    }
  }
  if (!build) return { action: 'refuse', reason: 'the build is not in App Store Connect' }
  if (build.processingState !== 'VALID') {
    return { action: 'refuse', reason: `the build is ${build.processingState}, not VALID` }
  }
  const held = versions.find((v) => HELD.has(v.state))
  if (held) {
    return {
      action: 'refuse',
      reason: `version ${held.versionString} is ${held.state}: release or reject it in App Store Connect first`,
    }
  }
  const pending = versions.find((v) => PENDING.has(v.state))
  if (pending) {
    if (pending.versionString === version && pendingBuild === build.id) {
      return { action: 'skip', reason: `version ${version} with this build is ${pending.state}` }
    }
    if (pending.state === 'IN_REVIEW') {
      return {
        action: 'refuse',
        reason: `version ${pending.versionString} is IN_REVIEW: wait for Apple's answer`,
      }
    }
    if (!cancelPending) {
      return {
        action: 'refuse',
        reason: `version ${pending.versionString} is ${pending.state}: run again with "cancel pending" to send this one in its place`,
      }
    }
    return {
      action: 'submit',
      reason: `version ${pending.versionString} is withdrawn from review and becomes ${version}`,
      cancel: pending.id,
      use: pending.id,
      rename: pending.versionString !== version,
    }
  }
  const editable = versions.find((v) => EDITABLE.has(v.state))
  if (editable) {
    return {
      action: 'submit',
      reason: `version ${editable.versionString} (${editable.state}) takes the build`,
      use: editable.id,
      rename: editable.versionString !== version,
    }
  }
  return { action: 'submit', reason: `a new version ${version}`, create: true }
}

/**
 * What `production` does, given the tracks (`{ track, releases: [{ versionCodes, status }] }`).
 * @returns {{ action: 'refuse' | 'skip' | 'release', reason: string }}
 */
export const planAndroid = ({ tracks, versionCode }) => {
  const code = String(versionCode ?? '')
  if (!/^\d+$/.test(code)) {
    return { action: 'refuse', reason: `not a version code: ${JSON.stringify(versionCode)}` }
  }
  const codesOf = (name) =>
    (tracks.find((t) => t.track === name)?.releases ?? []).flatMap((r) =>
      (r.versionCodes ?? []).map((c) => ({ code: String(c), status: r.status })),
    )
  const production = codesOf('production')
  if (production.some((c) => c.code === code)) {
    return { action: 'skip', reason: `version code ${code} is already on the production track` }
  }
  const newest = Math.max(0, ...production.map((c) => Number(c.code)))
  if (Number(code) < newest) {
    return {
      action: 'refuse',
      reason: `version code ${code} is older than ${newest}, which is on the production track`,
    }
  }
  const known = tracks.some((t) =>
    (t.releases ?? []).some((r) => (r.versionCodes ?? []).map(String).includes(code)),
  )
  if (!known) {
    return { action: 'refuse', reason: `version code ${code} is on no track: upload it first` }
  }
  return { action: 'release', reason: `version code ${code} becomes the production release` }
}

// ── the rest: HTTP ──

const env = (name) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

const say = (line) => {
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
}

const call = async (base, token, method, path, body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  if (!res.ok) {
    const error = new Error(`${method} ${path}: ${res.status} ${text.slice(0, 1500)}`)
    error.status = res.status
    throw error
  }
  return text ? JSON.parse(text) : {}
}

const ASC = 'https://api.appstoreconnect.apple.com'

const apple = async (mode, platform, bundleId, version, buildNumber) => {
  if (platform !== 'IOS' && platform !== 'MAC_OS') throw new Error(`platform: ${platform}`)
  const token = appleJwt({
    keyId: env('APP_STORE_CONNECT_KEY_ID'),
    issuerId: env('APP_STORE_CONNECT_ISSUER_ID'),
    privateKey: env('APP_STORE_CONNECT_API_KEY_P8'),
  })
  const asc = (method, path, body) => call(ASC, token, method, path, body)

  const app = (await asc('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`))
    .data?.[0]
  if (!app) throw new Error(`no app with the bundle id ${bundleId} for this key`)
  const listed = await asc(
    'GET',
    `/v1/apps/${app.id}/appStoreVersions?filter[platform]=${platform}&limit=20&include=build`,
  )
  const versions = listed.data.map((v) => ({
    id: v.id,
    versionString: v.attributes.versionString,
    state: v.attributes.appStoreState,
    build: v.relationships?.build?.data?.id,
  }))
  say(`### ${platform}: ${app.attributes.name} (${bundleId})`)
  for (const v of versions) {
    const of = (listed.included ?? []).find((i) => i.type === 'builds' && i.id === v.build)
    say(`- version ${v.versionString}: ${v.state}${of ? `, build ${of.attributes.version}` : ''}`)
  }
  if (!versions.length) say('- no version yet')

  let build
  if (buildNumber) {
    const found = await asc(
      'GET',
      `/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(buildNumber)}` +
        `&filter[preReleaseVersion.platform]=${platform}&limit=5`,
    )
    const [b] = found.data
    build = b && {
      id: b.id,
      processingState: b.attributes.processingState,
      encryption: b.attributes.usesNonExemptEncryption,
      expired: b.attributes.expired,
    }
    say(
      build
        ? `- build ${buildNumber}: ${build.processingState}${build.expired ? ', expired' : ''}`
        : `- build ${buildNumber}: not in App Store Connect`,
    )
  }
  if (mode === 'status') return

  const pending = versions.find((v) => PENDING.has(v.state))
  const plan = planApple({
    versions,
    build,
    version,
    pendingBuild: pending?.build,
    cancelPending: process.env.CANCEL_PENDING === 'true',
  })
  say(`- **${plan.action}**: ${plan.reason}`)
  if (plan.action === 'refuse') process.exit(1)
  if (plan.action === 'skip') return

  if (plan.cancel) {
    const open = await asc(
      'GET',
      `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=${platform}` +
        '&filter[state]=WAITING_FOR_REVIEW,UNRESOLVED_ISSUES',
    )
    for (const s of open.data) {
      await asc('PATCH', `/v1/reviewSubmissions/${s.id}`, {
        data: { type: 'reviewSubmissions', id: s.id, attributes: { canceled: true } },
      })
    }
    // The version can be edited once the withdrawal is through.
    for (let i = 0; i < 30; i++) {
      const now = await asc('GET', `/v1/appStoreVersions/${plan.use}`)
      if (EDITABLE.has(now.data.attributes.appStoreState)) break
      if (i === 29) throw new Error('the withdrawn version did not become editable')
      await new Promise((r) => setTimeout(r, 10_000))
    }
  }

  let versionId = plan.use
  if (plan.create) {
    const made = await asc('POST', '/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform, versionString: version },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    })
    versionId = made.data.id
  } else if (plan.rename) {
    await asc('PATCH', `/v1/appStoreVersions/${versionId}`, {
      data: { type: 'appStoreVersions', id: versionId, attributes: { versionString: version } },
    })
  }

  // Export compliance, where the build's Info.plist did not answer it: standard encryption only.
  if (build.encryption === null || build.encryption === undefined) {
    await asc('PATCH', `/v1/builds/${build.id}`, {
      data: { type: 'builds', id: build.id, attributes: { usesNonExemptEncryption: false } },
    }).catch((err) => say(`- export compliance was not set: ${String(err.message).slice(0, 200)}`))
  }
  await asc('PATCH', `/v1/appStoreVersions/${versionId}/relationships/build`, {
    data: { type: 'builds', id: build.id },
  })

  const notes = process.env.NOTES?.trim()
  if (notes) {
    const locales = await asc(
      'GET',
      `/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations?limit=50`,
    )
    for (const l of locales.data) {
      // The first version of an app has no "what is new": the store refuses it, and that is fine.
      await asc('PATCH', `/v1/appStoreVersionLocalizations/${l.id}`, {
        data: { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew: notes } },
      }).catch((err) =>
        say(
          `- "what is new" (${l.attributes.locale}) was not set: ${String(err.message).slice(0, 200)}`,
        ),
      )
    }
  }

  // One submission that is still being put together is used again.
  const drafts = await asc(
    'GET',
    `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=${platform}&filter[state]=READY_FOR_REVIEW`,
  )
  const submission =
    drafts.data[0] ??
    (
      await asc('POST', '/v1/reviewSubmissions', {
        data: {
          type: 'reviewSubmissions',
          attributes: { platform },
          relationships: { app: { data: { type: 'apps', id: app.id } } },
        },
      })
    ).data
  await asc('POST', '/v1/reviewSubmissionItems', {
    data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } },
        appStoreVersion: { data: { type: 'appStoreVersions', id: versionId } },
      },
    },
  }).catch((err) => {
    // Already an item of it.
    if (err.status !== 409) throw err
  })
  await asc('PATCH', `/v1/reviewSubmissions/${submission.id}`, {
    data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } },
  })
  say(`- version ${version} with build ${buildNumber} is sent to App Review`)
}

const playToken = async () => {
  const account = JSON.parse(env('PLAY_SERVICE_ACCOUNT_JSON'))
  const iat = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 600,
    }),
  )
  const signer = createSign('RSA-SHA256')
  signer.update(`${head}.${body}`)
  const assertion = `${head}.${body}.${signer.sign(account.private_key).toString('base64url')}`
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!res.ok) throw new Error(`Google's token: ${res.status}`)
  return (await res.json()).access_token
}

const android = async (mode, pkg, versionCode) => {
  const token = await playToken()
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}`
  const play = (method, path, body) => call(base, token, method, path, body)
  const edit = (await play('POST', '/edits')).id
  const tracks = (await play('GET', `/edits/${edit}/tracks`)).tracks ?? []
  say(`### Android: ${pkg}`)
  for (const t of tracks) {
    for (const r of t.releases ?? []) {
      say(`- ${t.track}: ${(r.versionCodes ?? []).join(', ') || 'no version code'} (${r.status})`)
    }
  }
  if (mode === 'status') {
    await play('DELETE', `/edits/${edit}`).catch(() => {})
    return
  }
  const plan = planAndroid({ tracks, versionCode })
  say(`- **${plan.action}**: ${plan.reason}`)
  if (plan.action !== 'release') {
    await play('DELETE', `/edits/${edit}`).catch(() => {})
    if (plan.action === 'refuse') process.exit(1)
    return
  }
  const notes = process.env.NOTES?.trim()
  await play('PUT', `/edits/${edit}/tracks/production`, {
    track: 'production',
    releases: [
      {
        versionCodes: [String(versionCode)],
        status: 'completed',
        ...(notes ? { releaseNotes: [{ language: 'en-US', text: notes.slice(0, 500) }] } : {}),
      },
    ],
  })
  try {
    await play('POST', `/edits/${edit}:commit`)
    say(`- version code ${versionCode} is on the production track; Google reviews it`)
  } catch (err) {
    // The account sends changes for review by hand: keep the change, and say who presses what.
    if (!/changesNotSentForReview/.test(String(err.message))) throw err
    await play('POST', `/edits/${edit}:commit?changesNotSentForReview=true`)
    say(
      `- version code ${versionCode} is on the production track, NOT yet sent: press "Send for review" in the Play Console (Publishing overview)`,
    )
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [store, mode, ...rest] = process.argv.slice(2)
  const run =
    store === 'apple' && (mode === 'status' || mode === 'submit')
      ? apple(mode, ...rest)
      : store === 'android' && (mode === 'status' || mode === 'production')
        ? android(mode, ...rest)
        : Promise.reject(new Error('usage: store-submit.mjs apple|android <mode> ...'))
  run.catch((err) => {
    console.error(`::error::${String(err.message ?? err).replace(/\n/g, ' ')}`)
    process.exit(1)
  })
}
