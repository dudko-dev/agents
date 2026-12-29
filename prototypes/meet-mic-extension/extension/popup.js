const $ = (id) => document.getElementById(id)
const show = (value) => ($('out').textContent = JSON.stringify(value, null, 1))
const tell = (type, more) => chrome.runtime.sendMessage({ to: 'background', type, ...more })
const NEEDED = { permissions: ['tabCapture', 'offscreen'] }

// ?tab=<id> lets the tests open this page in a tab of its own.
const fixed = Number(new URLSearchParams(location.search).get('tab'))
const current = fixed
  ? Promise.resolve(fixed)
  : chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab.id)

const act = (id, run) =>
  $(id).addEventListener('click', async () => {
    try {
      show((await run(await current)) ?? null)
    } catch (error) {
      show({ error: String(error) })
    }
  })

act('on', (tabId) => tell('set', { tabId, patch: { on: true, strategy: $('strategy').value } }))
act('off', (tabId) => tell('set', { tabId, patch: { on: false } }))
act('tone', (tabId) => tell('speak', { tabId, options: { kind: 'tone' } }))
act('babble', (tabId) => tell('speak', { tabId, options: { kind: 'babble' } }))
act('hush', (tabId) => tell('hush', { tabId }))
act('unlisten', () => tell('stopListening'))

// permissions.request must be the first thing in the click. Chrome's prompt may close this popup:
// then the permission is there on the next opening and a second click starts the capture.
$('listen').addEventListener('click', async () => {
  try {
    const granted = await chrome.permissions.request(NEEDED)
    show({ granted })
    if (granted) show(await tell('listen', { tabId: await current }))
  } catch (error) {
    show({ error: String(error) })
  }
})

setInterval(async () => {
  const tabId = await current
  const status = await tell('status', { tabId }).catch(() => null)
  if (status && !status.error) $('out').textContent = JSON.stringify(status, null, 1)
  if (!chrome.offscreen) return
  const level = await chrome.runtime
    .sendMessage({ to: 'offscreen', type: 'meter' })
    .catch(() => null)
  $('level').textContent = level ? `${level.rmsDb} dB, peak ${level.peakHz} Hz` : 'not listening'
}, 500)
