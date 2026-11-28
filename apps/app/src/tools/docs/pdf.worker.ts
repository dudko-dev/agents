// PDF → Markdown in a Web Worker (the parser's WebAssembly is fetched next to this chunk the first
// time a PDF is converted). One conversion per worker - the page terminates it afterwards.
// Nothing leaves the browser.
import { convertPdfBytes } from './pdf.convert.ts'
import type { PdfRequest } from './protocol.ts'

self.addEventListener('message', (event: MessageEvent<PdfRequest>) => {
  void convertPdfBytes(event.data).then((answer) => (self as unknown as Worker).postMessage(answer))
})
