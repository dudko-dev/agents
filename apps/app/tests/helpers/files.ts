import { crc32, deflateSync } from 'node:zlib'
import type { JobAnswer, JobWorkerLike } from '../../src/tools/docs/job.ts'

/**
 * A small real PDF: one page per entry, each line of an entry a line of text (Helvetica). A page
 * with no lines has no text at all - what a scan looks like to a parser. `padBytes` adds an
 * object of that many bytes of stream data that no page uses: a large file, the same text.
 */
export const makePdf = (pages: string[][], options: { padBytes?: number } = {}): Uint8Array => {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`)
  const objects: string[] = []
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  pages.forEach((lines, i) => {
    const stream = lines.length
      ? `BT /F1 12 Tf 72 720 Td ${lines.map((l) => `(${esc(l)}) Tj 0 -18 Td`).join(' ')} ET`
      : ''
    objects[4 + i * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`
    objects[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  if (options.padBytes)
    objects.push(
      `<< /Length ${options.padBytes} >>\nstream\n${'0'.repeat(options.padBytes)}\nendstream`,
    )
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let n = 1; n < objects.length; n++)
    out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/** A real PNG (8-bit RGB): `pixel(x, y)` gives each pixel's colour. */
export const makePng = (
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
): Uint8Array => {
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3)
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), row + 1 + x * 3)
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

/** A red disc on white: something a tracer turns into a couple of shapes. */
export const discPng = (size = 48): Uint8Array =>
  makePng(size, size, (x, y) =>
    (x - size / 2) ** 2 + (y - size / 2) ** 2 < (size / 3) ** 2 ? [220, 30, 30] : [255, 255, 255],
  )

/**
 * A stand-in for a Web Worker that does its work in this process: `work` answers each request.
 * `log` counts what was made and what was terminated.
 */
export const inlineWorker = <Q, R>(
  work: (request: Q) => Promise<JobAnswer<R>> | JobAnswer<R> | Promise<never>,
  log: { made: number; terminated: number } = { made: 0, terminated: 0 },
): (() => JobWorkerLike) => {
  return () => {
    log.made++
    const listeners: Record<string, ((event: never) => void)[]> = {}
    let alive = true
    return {
      addEventListener: (type: string, listener: (event: never) => void) => {
        ;(listeners[type] ??= []).push(listener)
      },
      postMessage: (request: Q) => {
        void Promise.resolve()
          .then(() => work(request))
          .then(
            (data) => alive && listeners.message?.forEach((l) => l({ data } as never)),
            () => alive && listeners.error?.forEach((l) => l({} as never)),
          )
      },
      terminate: () => {
        alive = false
        log.terminated++
      },
    } as unknown as JobWorkerLike
  }
}

/** A page of `makeScanPdf`: a gray picture drawn over the whole page, or text, or nothing. */
export type ScanPdfPage =
  | { picture: { width: number; height: number; gray?: (x: number, y: number) => number } }
  | { text: string[] }
  | { blank: true }

/**
 * A small real PDF whose pages are PICTURES (what a scanner writes): each `picture` page draws one
 * 8-bit gray image (Flate) over the whole page - by default dark bars like lines of text on white;
 * a `text` page is real text (Helvetica); a `blank` page draws nothing. Made with code: no fixture.
 */
export const makeScanPdf = (pages: ScanPdfPage[]): Uint8Array => {
  const objects: Buffer[] = []
  const kids = pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')
  objects[1] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>')
  objects[2] = Buffer.from(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objects[3] = Buffer.from(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  )
  const textLike = (x: number, y: number) =>
    y % 28 < 12 && y > 40 && x > 30 && (x >> 3) % 5 !== 0 ? 30 : 255
  pages.forEach((p, i) => {
    const page = 4 + i * 3
    let content = ''
    let resources = '<< /Font << /F1 3 0 R >> >>'
    if ('picture' in p) {
      const { width, height } = p.picture
      const gray = p.picture.gray ?? textLike
      const raw = Buffer.alloc(width * height)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) raw[y * width + x] = gray(x, y)
      const data = deflateSync(raw)
      objects[page + 2] = Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,
        ),
        data,
        Buffer.from('\nendstream'),
      ])
      content = 'q 612 0 0 792 0 0 cm /Im0 Do Q'
      resources = `<< /XObject << /Im0 ${page + 2} 0 R >> >>`
    } else {
      if ('text' in p)
        content = `BT /F1 12 Tf 72 720 Td ${p.text.map((l) => `(${l}) Tj 0 -18 Td`).join(' ')} ET`
      objects[page + 2] = Buffer.from('<< /Length 0 >>\nstream\n\nendstream')
    }
    objects[page] = Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources ${resources} /Contents ${page + 1} 0 R >>`,
    )
    objects[page + 1] = Buffer.from(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    )
  })
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  let length = parts[0].length
  const offsets: number[] = []
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = length
    const obj = Buffer.concat([Buffer.from(`${n} 0 obj\n`), objects[n], Buffer.from('\nendobj\n')])
    parts.push(obj)
    length += obj.length
  }
  let tail = `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let n = 1; n < objects.length; n++)
    tail += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  tail += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`
  parts.push(Buffer.from(tail))
  return new Uint8Array(Buffer.concat(parts))
}

/**
 * A stand-in for a worker that answers SEVERAL messages to one request (the scan worker): `work`
 * gets the request and a `post`; `log` counts what was made and terminated. After `terminate`
 * nothing more is delivered, as with a real worker.
 */
export const streamWorker = <Q, M>(
  work: (request: Q, post: (m: M) => void) => Promise<void> | void,
  log: { made: number; terminated: number; requests: Q[] } = {
    made: 0,
    terminated: 0,
    requests: [],
  },
): (() => JobWorkerLike) => {
  return () => {
    log.made++
    const listeners: Record<string, ((event: never) => void)[]> = {}
    let alive = true
    return {
      addEventListener: (type: string, listener: (event: never) => void) => {
        ;(listeners[type] ??= []).push(listener)
      },
      postMessage: (request: Q) => {
        log.requests.push(request)
        const post = (data: M) => {
          if (alive) listeners.message?.forEach((l) => l({ data } as never))
        }
        void Promise.resolve()
          .then(() => work(request, post))
          .catch(() => alive && listeners.error?.forEach((l) => l({} as never)))
      },
      terminate: () => {
        alive = false
        log.terminated++
      },
    } as unknown as JobWorkerLike
  }
}
