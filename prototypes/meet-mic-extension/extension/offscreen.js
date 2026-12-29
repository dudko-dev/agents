// Receives the tab's audio, plays it on (capturing mutes the tab) and measures it.
let stream, context, analyser

async function start(streamId) {
  stream?.getTracks().forEach((track) => track.stop())
  await context?.close()
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
  })
  context = new AudioContext()
  const source = context.createMediaStreamSource(stream)
  analyser = context.createAnalyser()
  analyser.fftSize = 8192
  source.connect(analyser)
  source.connect(context.destination)
  return { context: context.state, tracks: stream.getAudioTracks().length }
}

function meter(bands = []) {
  if (!analyser) return null
  const time = new Float32Array(analyser.fftSize)
  const bins = new Float32Array(analyser.frequencyBinCount)
  analyser.getFloatTimeDomainData(time)
  analyser.getFloatFrequencyData(bins)
  const width = context.sampleRate / analyser.fftSize
  const rms = Math.sqrt(time.reduce((sum, v) => sum + v * v, 0) / time.length)
  const top = bins.indexOf(Math.max(...bins))
  const at = (hz) => {
    const centre = Math.round(hz / width)
    return Math.round(Math.max(...bins.slice(centre - 2, centre + 3)))
  }
  return {
    rmsDb: Math.round(20 * Math.log10(rms || 1e-9)),
    peakHz: Math.round(top * width),
    bands: Object.fromEntries(bands.map((hz) => [hz, at(hz)])),
    context: context.state,
    state: stream.getAudioTracks()[0].readyState,
  }
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.to !== 'offscreen') return
  if (message.type === 'start') {
    start(message.streamId).then(reply, (error) => reply({ error: String(error) }))
    return true
  }
  if (message.type === 'meter') reply(meter(message.bands))
})
