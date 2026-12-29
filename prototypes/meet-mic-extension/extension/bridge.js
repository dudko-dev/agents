// The isolated world: relays between the extension and main-world.js.
;(() => {
  const TAG = '__meetMicProto'
  if (globalThis[TAG]) return
  globalThis[TAG] = true

  const toMain = (message) => window.postMessage({ ...message, tag: TAG, to: 'main' }, '*')
  const waiting = new Map()
  const hello = () =>
    chrome.runtime.sendMessage({ to: 'background', type: 'hello' }).then(
      (state) => state && toMain({ type: 'state', ...state }),
      () => {},
    )

  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source !== window || message?.tag !== TAG || message.to !== 'bridge') return
    if (message.type === 'ready') hello()
    else if (message.type === 'status') waiting.get(message.id)?.(message.status)
  })
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type !== 'status') {
      toMain(message)
      return
    }
    const id = Math.random()
    waiting.set(id, reply)
    toMain({ type: 'status', id })
    return true
  })
  hello()
})()
