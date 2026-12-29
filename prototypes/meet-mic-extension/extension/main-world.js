// Runs in the PAGE's world. Two ways to put the agent's voice into the call:
//   strategy "track":  getUserMedia returns a stream whose audio track is microphone + voice.
//                      Everything the page does with its microphone happens to the voice as well.
//   strategy "sender": the page keeps its own microphone track; what the RTCRtpSender transmits is
//                      swapped for (that track + voice). Works in a call already in progress.
// "track" falls back to the sender swap when the page took its microphone before call mode was on.
;(() => {
  const TAG = '__meetMicProto'
  if (window[TAG]) return
  // Frames of one origin share the list of mixes: a track mixed in one frame and sent from another
  // must not get the voice a second time.
  let shared = {}
  try {
    shared = window.top[TAG] ?? shared
  } catch {
    // a cross-origin top frame
  }
  shared.pageMixes ??= new Map() // mixed track the page holds -> mix
  window[TAG] = shared

  const hasMedia = typeof MediaDevices !== 'undefined' && typeof RTCPeerConnection !== 'undefined'
  if (!hasMedia) return

  const describe = (proto, name) => Object.getOwnPropertyDescriptor(proto, name)
  const N = {
    AudioContext: window.AudioContext,
    gum: MediaDevices.prototype.getUserMedia,
    gdm: MediaDevices.prototype.getDisplayMedia,
    getSenders: RTCPeerConnection.prototype.getSenders,
    replaceTrack: RTCRtpSender.prototype.replaceTrack,
    senderTrack: describe(RTCRtpSender.prototype, 'track').get,
    enabled: describe(MediaStreamTrack.prototype, 'enabled'),
    stop: MediaStreamTrack.prototype.stop,
    clone: MediaStreamTrack.prototype.clone,
    streamClone: MediaStream.prototype.clone,
  }

  let on = false
  let strategy = 'track'
  let ctx = null
  let voice = null // the bus every mix listens to
  let playAt = 0
  let playing = new Set()

  const pageMixes = shared.pageMixes
  const senderMixes = new Map() // RTCRtpSender -> mix (mix.real is the track the page believes it sends)
  const displayTracks = new WeakSet()
  const pcs = new Set() // WeakRef<RTCPeerConnection>
  const knownPcs = new WeakSet()
  const looseSenders = new Set() // senders seen without their connection (late injection)
  const log = []
  const note = (what) => log.push(`${Math.round(performance.now())} ${what}`)

  let markReady
  const ready = Promise.race([
    new Promise((resolve) => (markReady = resolve)),
    new Promise((resolve) => setTimeout(resolve, 500)),
  ])

  // ---- the mixer

  async function ensureContext() {
    if (!ctx) {
      ctx = new N.AudioContext({ latencyHint: 'interactive' })
      voice = ctx.createGain()
    }
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))])
    }
    return ctx.state === 'running'
  }

  function makeMix(real) {
    const source = ctx.createMediaStreamSource(new MediaStream([real]))
    const out = ctx.createMediaStreamDestination()
    out.channelCount = 1
    source.connect(out)
    voice.connect(out)
    const track = out.stream.getAudioTracks()[0]
    N.enabled.set.call(track, N.enabled.get.call(real))
    return {
      real,
      track,
      close() {
        source.disconnect()
        voice.disconnect(out)
        N.stop.call(track)
      },
    }
  }

  function pageMix(real) {
    const mix = makeMix(real)
    pageMixes.set(mix.track, mix)
    // The microphone disappearing (unplugged, permission revoked) must look the same as without us.
    real.addEventListener('ended', () => {
      closePageMix(mix)
      mix.track.dispatchEvent(new Event('ended'))
    })
    for (const type of ['mute', 'unmute']) {
      real.addEventListener(type, () => mix.track.dispatchEvent(new Event(type)))
    }
    return mix.track
  }

  function closePageMix(mix) {
    mix.close()
    N.stop.call(mix.real)
    mix.closed = true
  }

  // ---- getUserMedia

  async function wrapStream(stream) {
    await ready
    const real = stream.getAudioTracks()[0]
    if (!on || strategy !== 'track' || !real) return stream
    if (!(await ensureContext())) {
      note('AudioContext is not running: the page got its original stream')
      return stream
    }
    // The same MediaStream object: its id and its video tracks stay what they were.
    stream.removeTrack(real)
    stream.addTrack(pageMix(real))
    note('getUserMedia: mixed track handed to the page')
    return stream
  }

  MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
    return wrapStream(await N.gum.call(this, constraints))
  }
  MediaDevices.prototype.getDisplayMedia = async function getDisplayMedia(options) {
    const stream = await N.gdm.call(this, options)
    for (const track of stream.getAudioTracks()) displayTracks.add(track)
    return stream
  }
  for (const name of ['getUserMedia', 'webkitGetUserMedia']) {
    const legacy = Navigator.prototype[name]
    if (!legacy) continue
    Navigator.prototype[name] = function (constraints, ok, fail) {
      legacy.call(this, constraints, (stream) => wrapStream(stream).then(ok, fail), fail)
    }
  }

  // ---- the mixed track answers for the microphone it stands in for (a call page matches
  // getSettings().deviceId against enumerateDevices() and re-applies constraints)

  const T = MediaStreamTrack.prototype
  for (const name of ['getSettings', 'getCapabilities', 'getConstraints', 'applyConstraints']) {
    const native = T[name]
    T[name] = function (...args) {
      return native.apply(pageMixes.get(this)?.real ?? this, args)
    }
  }
  for (const name of ['label', 'muted']) {
    const native = describe(T, name)
    Object.defineProperty(T, name, {
      ...native,
      get() {
        return native.get.call(pageMixes.get(this)?.real ?? this)
      },
    })
  }
  Object.defineProperty(T, 'enabled', {
    ...N.enabled,
    set(value) {
      N.enabled.set.call(this, value)
      // The page's mute button must silence the agent too, whichever track is on the wire.
      for (const mix of senderMixes.values()) {
        if (mix.real === this) N.enabled.set.call(mix.track, value)
      }
    },
  })
  T.stop = function stop() {
    const mix = pageMixes.get(this)
    if (mix) closePageMix(mix)
    for (const other of senderMixes.values()) if (other.real === this) other.close()
    return N.stop.call(this)
  }
  T.clone = function clone() {
    const mix = pageMixes.get(this)
    if (!mix || mix.closed) return N.clone.call(this)
    const copy = pageMix(N.clone.call(mix.real))
    N.enabled.set.call(copy, N.enabled.get.call(this))
    return copy
  }
  MediaStream.prototype.clone = function clone() {
    if (!this.getTracks().some((track) => pageMixes.has(track))) return N.streamClone.call(this)
    return new MediaStream(this.getTracks().map((track) => track.clone()))
  }

  // ---- senders

  const pageMixLive = () => [...pageMixes.values()].some((mix) => !mix.closed)

  function wantsSwap(track) {
    if (!on || !track || track.kind !== 'audio' || track.readyState !== 'live') return false
    if (displayTracks.has(track) || pageMixes.has(track)) return false
    // With "track" on, a track we do not know is most likely derived from our mixed one (the page's
    // noise suppression): mixing again would send the voice twice.
    return strategy === 'sender' || !pageMixLive()
  }

  async function attach(sender) {
    if (senderMixes.has(sender)) return
    const real = N.senderTrack.call(sender)
    if (!wantsSwap(real)) return
    if (!(await ensureContext())) return note('AudioContext is not running: sender left alone')
    if (senderMixes.has(sender) || N.senderTrack.call(sender) !== real) return
    const mix = makeMix(real)
    senderMixes.set(sender, mix)
    await N.replaceTrack.call(sender, mix.track)
    note('sender: track swapped for the mix')
  }

  async function detach(sender) {
    const mix = senderMixes.get(sender)
    if (!mix) return
    senderMixes.delete(sender)
    await N.replaceTrack.call(sender, mix.real).catch(() => {})
    mix.close()
    note('sender: original track restored')
  }

  function allSenders() {
    const senders = new Set(looseSenders)
    for (const ref of pcs) {
      const pc = ref.deref()
      if (!pc || pc.signalingState === 'closed') pcs.delete(ref)
      else for (const sender of N.getSenders.call(pc)) senders.add(sender)
    }
    return senders
  }

  const sync = async () => {
    for (const sender of allSenders()) {
      const mix = senderMixes.get(sender)
      if (mix && !(on && (strategy === 'sender' || !pageMixLive()))) await detach(sender)
      else await attach(sender).catch((error) => note(`attach: ${error}`))
    }
  }

  function seePc(pc) {
    if (knownPcs.has(pc)) return
    knownPcs.add(pc)
    pcs.add(new WeakRef(pc))
    note('RTCPeerConnection seen')
  }

  // Any call on a connection or a sender reveals it, also when this script came late.
  for (const name of [
    'addTrack',
    'addTransceiver',
    'addStream',
    'createOffer',
    'createAnswer',
    'setLocalDescription',
    'setRemoteDescription',
    'getStats',
    'getSenders',
    'getTransceivers',
  ]) {
    const native = RTCPeerConnection.prototype[name]
    if (!native) continue
    RTCPeerConnection.prototype[name] = function (...args) {
      const result = native.apply(this, args)
      const isNew = !knownPcs.has(this)
      seePc(this)
      if (on && (isNew || name.startsWith('add'))) void sync()
      return result
    }
  }
  const S = RTCRtpSender.prototype
  for (const name of ['getStats', 'getParameters', 'setParameters']) {
    const native = S[name]
    S[name] = function (...args) {
      if (!looseSenders.has(this)) {
        looseSenders.add(this)
        if (on) void attach(this)
      }
      return native.apply(this, args)
    }
  }
  S.replaceTrack = async function replaceTrack(track) {
    looseSenders.add(this)
    const old = senderMixes.get(this)
    if (track && wantsSwap(track) && (await ensureContext())) {
      const mix = makeMix(track)
      await N.replaceTrack.call(this, mix.track)
      senderMixes.set(this, mix)
      note('replaceTrack by the page: new track mixed')
    } else {
      await N.replaceTrack.call(this, track)
      senderMixes.delete(this)
    }
    old?.close()
  }
  Object.defineProperty(S, 'track', {
    ...describe(S, 'track'),
    get() {
      return senderMixes.get(this)?.real ?? N.senderTrack.call(this)
    },
  })

  // ---- the voice: 16-bit PCM from the extension, scheduled back to back

  function playPcm({ base64, rate }) {
    if (!on || !ctx) return
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const pcm = new Int16Array(bytes.buffer)
    const buffer = ctx.createBuffer(1, pcm.length, rate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.connect(voice)
    playAt = Math.max(playAt, ctx.currentTime + 0.05)
    node.start(playAt)
    playAt += buffer.duration
    playing.add(node)
    node.onended = () => playing.delete(node)
  }

  function hush() {
    for (const node of playing) node.stop()
    playing = new Set()
    playAt = 0
  }

  // A page nobody has clicked yet keeps the context suspended: try again on the first gesture.
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, () => on && void ensureContext().then(sync), true)
  }

  // Prototype only: the page can read and forge these messages.
  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source !== window || message?.tag !== TAG || message.to !== 'main') return
    if (message.type === 'state') {
      on = message.on
      strategy = message.strategy
      markReady()
      if (!on) hush()
      void sync()
    } else if (message.type === 'pcm') playPcm(message)
    else if (message.type === 'hush') hush()
    else if (message.type === 'status') {
      const status = {
        frame: location.href,
        on,
        strategy,
        context: ctx?.state ?? 'none',
        pageMixes: [...pageMixes.values()].filter((mix) => !mix.closed).length,
        senderMixes: senderMixes.size,
        connections: pcs.size,
        log: log.slice(-12),
      }
      window.postMessage({ tag: TAG, to: 'bridge', type: 'status', id: message.id, status }, '*')
    }
  })
  window.postMessage({ tag: TAG, to: 'bridge', type: 'ready' }, '*')
})()
