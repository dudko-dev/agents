// Raster → SVG in a Web Worker (the tracer's WebAssembly is fetched next to this chunk the first
// time a picture is traced). One trace per worker; nothing leaves the browser.
import type { VectorizeRequest } from './protocol.ts'
import { traceBytes } from './vectorize.trace.ts'

self.addEventListener('message', (event: MessageEvent<VectorizeRequest>) => {
  void traceBytes(event.data).then((answer) => (self as unknown as Worker).postMessage(answer))
})
