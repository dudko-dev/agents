// A page that behaves like a call: getUserMedia -> connection A -> loopback -> connection B.
const cachedGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
const query = new URLSearchParams(location.search)
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

const call = {
  async join({ constraints = RAW, processed = false, gum = cachedGum, video = true } = {}) {
    const t0 = performance.now()
    call.local = await gum({ audio: constraints, video })
    call.gumMs = Math.round(performance.now() - t0)
    call.mic = call.local.getAudioTracks()[0]
    let outgoing = call.mic
    if (processed) {
      // A page that runs its microphone through its own Web Audio graph before sending it.
      call.fx = new AudioContext()
      const out = call.fx.createMediaStreamDestination()
      call.fx.createMediaStreamSource(call.local).connect(call.fx.createGain()).connect(out)
      outgoing = out.stream.getAudioTracks()[0]
    }
    const a = (call.a = new RTCPeerConnection())
    const b = (call.b = new RTCPeerConnection())
    a.onicecandidate = (e) => b.addIceCandidate(e.candidate)
    b.onicecandidate = (e) => a.addIceCandidate(e.candidate)
    b.ontrack = ({ track }) => {
      if (track.kind !== 'audio') return void (call.remoteVideo = track)
      const stream = new MediaStream([track])
      document.querySelector('#remote').srcObject = stream
      call.ears = new AudioContext()
      call.analyser = call.ears.createAnalyser()
      call.analyser.fftSize = 8192
      call.analyser.smoothingTimeConstant = 0
      call.ears.createMediaStreamSource(stream).connect(call.analyser)
    }
    call.sender = a.addTrack(outgoing, call.local)
    for (const track of call.local.getVideoTracks()) a.addTrack(track, call.local)
    await a.setLocalDescription(await a.createOffer())
    await b.setRemoteDescription(a.localDescription)
    await b.setLocalDescription(await b.createAnswer())
    await a.setRemoteDescription(b.localDescription)
    if (query.has('stats')) setInterval(() => a.getStats(), 500)
  },
  // What the remote side hears, in dB, at the given frequencies.
  hear(bands) {
    const bins = new Float32Array(call.analyser.frequencyBinCount)
    call.analyser.getFloatFrequencyData(bins)
    const width = call.ears.sampleRate / call.analyser.fftSize
    return Object.fromEntries(
      bands.map((hz) => {
        const centre = Math.round(hz / width)
        return [hz, Math.max(-200, Math.round(Math.max(...bins.slice(centre - 2, centre + 3))))]
      }),
    )
  },
  async facts(track = call.mic) {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const settings = track.getSettings()
    const mics = devices.filter((d) => d.kind === 'audioinput')
    return {
      kind: track.kind,
      readyState: track.readyState,
      enabled: track.enabled,
      muted: track.muted,
      label: track.label,
      settings,
      deviceKnown: mics.some((d) => d.deviceId === settings.deviceId),
      capabilities: Object.keys(track.getCapabilities()).length,
      constraints: track.getConstraints(),
      className: Object.prototype.toString.call(track),
      gumLength: navigator.mediaDevices.getUserMedia.length,
      gumNative: /\[native code\]/.test(
        Function.prototype.toString.call(navigator.mediaDevices.getUserMedia),
      ),
      frameStats: typeof track.stats,
      audioTracks: call.local.getAudioTracks().length,
      videoLabels: call.local.getVideoTracks().map((t) => t.label),
    }
  },
}
window.call = call
addEventListener('DOMContentLoaded', () => {
  document.querySelector('#join').onclick = () => call.join()
  if (query.has('auto')) setTimeout(() => call.join(), 300)
  if (query.has('music')) {
    const music = document.querySelector('#music')
    music.src = 'tone-1300.wav'
    document.querySelector('#join').onclick = () => music.play()
  }
})
