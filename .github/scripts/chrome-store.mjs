// The Chrome Web Store API (v2) for `publish-chrome.yml`: read the item's status, decide whether
// the manifest's version still has to go up, upload the zip, submit it, and write what the store
// answered into the job summary.
//
// https://developer.chrome.com/docs/webstore/using-api
// https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/fetchStatus
// https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/publish
// https://developer.chrome.com/docs/webstore/api/reference/rest/v2/media/upload
//
// The access token comes from the environment (`CWS_ACCESS_TOKEN`, the service account's token the
// `google-github-actions/auth` step minted), never from the command line, and is never printed.
//
//   node chrome-store.mjs status  <out.json>                    fetchStatus → a file
//   node chrome-store.mjs decide  <status.json> <version>       skip / publish / refuse → $GITHUB_OUTPUT
//   node chrome-store.mjs upload  <zip> <version>               upload, wait while the store processes it
//   node chrome-store.mjs publish <default|staged> <out.json>   submit for review
//   node chrome-store.mjs summary <status.json> [<title>]       the status as Markdown → stdout
//
// The pure part (`compareVersions`, `decide`, `summarize`) is what the tests pin
// (`chrome-store.test.mjs`); the rest is plain HTTP.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const API = 'https://chromewebstore.googleapis.com'

/**
 * Chrome's version: one to four dot-separated integers (0-65535), compared number by number, a
 * missing part counting as 0. Throws on anything else: a version the store would refuse is not
 * something to compare.
 * @returns {-1 | 0 | 1}
 */
export const compareVersions = (a, b) => {
  const parse = (v) => {
    if (typeof v !== 'string' || !/^\d{1,5}(\.\d{1,5}){0,3}$/.test(v)) {
      throw new Error(`not a Chrome extension version: ${JSON.stringify(v)}`)
    }
    return v.split('.').map(Number)
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 4; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  return 0
}

/** The versions a revision carries (one per distribution channel; usually one). */
const versionsOf = (revision) =>
  (revision?.distributionChannels ?? []).map((c) => c?.crxVersion).filter(Boolean)

/** A submission that is still in the store's hands: waiting for review, or approved and staged. */
const OPEN = new Set(['PENDING_REVIEW', 'STAGED'])

/**
 * What to do with `version` given the item's fetchStatus.
 *   skip    - this version is already published, or already submitted (in review or staged)
 *   publish - upload it and submit it
 *   refuse  - the store would not take it, or something needs a person first; `reason` says what
 * @returns {{ action: 'skip' | 'publish' | 'refuse', reason: string }}
 */
export const decide = (status, version) => {
  compareVersions(version, version) // a bad manifest version is refused before anything else
  if (status?.takenDown) {
    return {
      action: 'refuse',
      reason: 'the item is taken down for a policy violation: see the developer dashboard',
    }
  }
  const submitted = status?.submittedItemRevisionStatus
  const submittedVersions = versionsOf(submitted)
  if (submitted && OPEN.has(submitted.state) && submittedVersions.includes(version)) {
    const what =
      submitted.state === 'STAGED'
        ? 'approved and staged (publish it in the dashboard)'
        : 'pending review'
    return { action: 'skip', reason: `${version} is already submitted: ${what}` }
  }
  const published = versionsOf(status?.publishedItemRevisionStatus)
  if (published.includes(version)) {
    return { action: 'skip', reason: `${version} is already published` }
  }
  const newer = published.find((p) => compareVersions(version, p) < 0)
  if (newer) {
    return {
      action: 'refuse',
      reason: `the manifest's ${version} is older than the published ${newer}: bump \`version\` in apps/chrome/manifest.json`,
    }
  }
  if (submitted && OPEN.has(submitted.state)) {
    const other = submittedVersions.join(', ') || 'another version'
    return {
      action: 'refuse',
      reason: `${other} is ${submitted.state === 'STAGED' ? 'staged' : 'pending review'}: wait for it, or publish or cancel it in the developer dashboard, then run again`,
    }
  }
  if (status?.lastAsyncUploadState === 'IN_PROGRESS') {
    return {
      action: 'refuse',
      reason: 'an upload is still being processed by the store: run again later',
    }
  }
  return { action: 'publish', reason: `${version} is not on the store yet` }
}

const STATES = {
  PENDING_REVIEW: 'pending review',
  STAGED: 'approved, staged: publish it in the developer dashboard',
  PUBLISHED: 'published',
  PUBLISHED_TO_TESTERS: 'published to trusted testers',
  REJECTED: 'rejected: see the developer dashboard',
  CANCELLED: 'cancelled',
}

const row = (label, revision) => {
  if (!revision) return `| ${label} | - | - |`
  const versions = (revision.distributionChannels ?? [])
    .map(
      (c) =>
        `${c.crxVersion ?? '?'}${c.deployPercentage != null && c.deployPercentage !== 100 ? ` (${c.deployPercentage}%)` : ''}`,
    )
    .join(', ')
  return `| ${label} | ${versions || '-'} | ${STATES[revision.state] ?? revision.state ?? '-'} |`
}

/** The item's status as a Markdown table, for `$GITHUB_STEP_SUMMARY`. */
export const summarize = (status, title = 'Chrome Web Store') => {
  const lines = [
    `### ${title}`,
    '',
    '| Revision | Version | State |',
    '| --- | --- | --- |',
    row('Published', status?.publishedItemRevisionStatus),
    row('Submitted', status?.submittedItemRevisionStatus),
  ]
  if (status?.takenDown)
    lines.push('', '**Taken down** for a policy violation: see the developer dashboard.')
  if (status?.warned)
    lines.push('', '**Warned**: a policy warning is open; see the developer dashboard.')
  return lines.join('\n') + '\n'
}

// ---- HTTP -------------------------------------------------------------------------------------

const env = (name) => {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

const item = () => `publishers/${env('CWS_PUBLISHER_ID')}/items/${env('CWS_ITEM_ID')}`

/** One call; a non-2xx answer throws with the store's own message (never the request's headers). */
const call = async (method, url, body, headers = {}) => {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${env('CWS_ACCESS_TOKEN')}`, ...headers },
    body,
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = { raw: text.slice(0, 500) }
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? json?.raw ?? res.statusText
    const hint =
      res.status === 401 || res.status === 403
        ? ' (is the service account added under Account in the Chrome Web Store developer dashboard, and CWS_PUBLISHER_ID right?)'
        : ''
    throw new Error(`${method} ${url.replace(API, '')}: HTTP ${res.status}: ${msg}${hint}`)
  }
  return json
}

export const fetchStatus = () => call('GET', `${API}/v2/${item()}:fetchStatus`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const upload = async (zip, version) => {
  let res = await call('POST', `${API}/upload/v2/${item()}:upload`, readFileSync(zip), {
    'content-type': 'application/zip',
  })
  let state = res.uploadState
  // The store may take the package asynchronously: poll fetchStatus for a few minutes.
  for (let i = 0; (state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS') && i < 30; i++) {
    await sleep(10_000)
    const s = await fetchStatus()
    state = s.lastAsyncUploadState
  }
  if (state !== 'SUCCEEDED')
    throw new Error(`the upload did not succeed: uploadState ${state ?? 'unset'}`)
  if (res.crxVersion && res.crxVersion !== version) {
    throw new Error(
      `the store read version ${res.crxVersion} from the zip, the manifest says ${version}`,
    )
  }
  console.log(`uploaded ${version}`)
}

const publish = async (type) => {
  const publishType = type === 'staged' ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH'
  const res = await call('POST', `${API}/v2/${item()}:publish`, JSON.stringify({ publishType }), {
    'content-type': 'application/json',
  })
  console.log(`submitted (${publishType}): state ${res.state ?? 'unset'}`)
  if (res.warningInfo)
    console.log(`::warning::the store warned: ${JSON.stringify(res.warningInfo)}`)
  return res
}

const main = async ([cmd, ...args]) => {
  switch (cmd) {
    case 'status': {
      writeFileSync(args[0], JSON.stringify(await fetchStatus(), null, 2))
      return
    }
    case 'decide': {
      const d = decide(JSON.parse(readFileSync(args[0], 'utf8')), args[1])
      if (process.env.GITHUB_OUTPUT) {
        appendFileSync(
          process.env.GITHUB_OUTPUT,
          `action=${d.action}\nreason=${d.reason.replace(/\n/g, ' ')}\n`,
        )
      }
      const level = d.action === 'refuse' ? 'error' : 'notice'
      console.log(`::${level}::${d.action}: ${d.reason}`)
      return
    }
    case 'upload':
      return upload(args[0], args[1])
    case 'publish': {
      writeFileSync(args[1], JSON.stringify(await publish(args[0]), null, 2))
      return
    }
    case 'summary': {
      process.stdout.write(summarize(JSON.parse(readFileSync(args[0], 'utf8')), args[1]))
      return
    }
    default:
      throw new Error(`unknown command ${JSON.stringify(cmd)}`)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((err) => {
    console.log(`::error::${err.message}`)
    process.exit(1)
  })
}
