import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ToolDeniedError } from '@dudko.dev/agent-web'
import { FILE_LIMITS } from '../src/files/limits.ts'
import { Workspace } from '../src/files/workspace.ts'
import { JobError, runJob, type JobAnswer } from '../src/tools/docs/job.ts'
import { isScanned, pdfAttachment, pdfMarkdown, scannedPages } from '../src/tools/docs/pdf.ts'
import { convertPdfBytes } from '../src/tools/docs/pdf.convert.ts'
import type {
  PdfRequest,
  PdfResult,
  VectorizeRequest,
  VectorizeResult,
} from '../src/tools/docs/protocol.ts'
import { rasterTypeOf } from '../src/tools/docs/sniff.ts'
import { svgRefusal } from '../src/tools/docs/svg.ts'
import { createDocTools } from '../src/tools/docs/tools.ts'
import { traceBytes } from '../src/tools/docs/vectorize.trace.ts'
import { discPng, inlineWorker, makePdf } from './helpers/files.ts'

type Execute = (input: object, options: object) => Promise<Record<string, unknown>>
const run = (tools: ReturnType<typeof createDocTools>, name: string, input: object, opts = {}) =>
  (tools[name] as unknown as { execute: Execute }).execute(input, opts)

const pdfWorker = inlineWorker<PdfRequest, PdfResult>(convertPdfBytes)
const vectorizeWorker = inlineWorker<VectorizeRequest, VectorizeResult>(traceBytes)
const setup = async (overrides: Partial<Parameters<typeof createDocTools>[0]> = {}) => {
  const files = new Workspace({ memory: true })
  const tools = createDocTools({ files, pdfWorker, vectorizeWorker, ...overrides })
  return { files, tools }
}
const paths = async (files: Workspace) => (await files.list()).map((f) => f.path)

describe('one job, one worker', () => {
  const ok = (result: string): JobAnswer<string> => ({ ok: true, result })
  test('the answer is the result; the worker is terminated', async () => {
    const log = { made: 0, terminated: 0 }
    const out = await runJob<string, string>(
      inlineWorker<string, string>((q) => ok(q.toUpperCase()), log),
      'abc',
      { timeoutMs: 1000 },
    )
    assert.equal(out, 'ABC')
    assert.deepEqual(log, { made: 1, terminated: 1 })
  })
  test('a refusal is a JobError with its code; a worker that dies is "failed"', async () => {
    const refuse = inlineWorker<string, string>(() => ({ ok: false, code: 'not-pdf', error: 'no' }))
    await assert.rejects(runJob(refuse, 'x', { timeoutMs: 1000 }), (err) => {
      assert.ok(err instanceof JobError)
      assert.equal(err.code, 'not-pdf')
      return true
    })
    const dies = inlineWorker<string, string>(() => Promise.reject(new Error('oom')))
    await assert.rejects(runJob(dies, 'x', { timeoutMs: 1000 }), { code: 'failed' })
    await assert.rejects(
      runJob(
        () => {
          throw new Error('no Worker here')
        },
        'x',
        { timeoutMs: 1000 },
      ),
      { code: 'failed' },
    )
  })
  test('work that does not answer in time is stopped: the worker is terminated', async () => {
    const log = { made: 0, terminated: 0 }
    const never = inlineWorker<string, string>(() => new Promise<never>(() => {}), log)
    await assert.rejects(runJob(never, 'x', { timeoutMs: 20 }), { code: 'timeout' })
    assert.deepEqual(log, { made: 1, terminated: 1 })
  })
  test('stopping the run stops the work', async () => {
    const log = { made: 0, terminated: 0 }
    const never = inlineWorker<string, string>(() => new Promise<never>(() => {}), log)
    const stop = new AbortController()
    const job = runJob(never, 'x', { timeoutMs: 5000, signal: stop.signal })
    stop.abort()
    await assert.rejects(job, { code: 'aborted' })
    assert.equal(log.terminated, 1)
    const already = AbortSignal.abort()
    await assert.rejects(runJob(never, 'x', { timeoutMs: 5000, signal: already }), {
      code: 'aborted',
    })
    assert.equal(log.made, 1, 'no worker for a run already stopped')
  })
})

describe('PDF → Markdown (the real parser)', () => {
  test('a PDF with text: its Markdown; a PDF with none: scanned; anything else: not a PDF', async () => {
    const text = await convertPdfBytes({ bytes: makePdf([['Quarterly report'], ['Second page']]) })
    assert.ok(text.ok)
    assert.match(text.result.markdown, /Quarterly report/)
    assert.match(text.result.markdown, /Second page/)
    assert.equal(text.result.pageCount, 2)
    assert.equal(isScanned(text.result), false)
    const scan = await convertPdfBytes({ bytes: makePdf([[], []]) })
    assert.ok(scan.ok)
    assert.equal(isScanned(scan.result), true)
    const other = await convertPdfBytes({ bytes: new TextEncoder().encode('<html></html>') })
    assert.deepEqual([other.ok, !other.ok && other.code], [false, 'not-pdf'])
  })
  test('only the asked pages', async () => {
    const out = await convertPdfBytes({ bytes: makePdf([['Alpha'], ['Beta']]), pages: [2] })
    assert.ok(out.ok)
    assert.doesNotMatch(out.result.markdown, /Alpha/)
    assert.match(out.result.markdown, /Beta/)
  })
  const result = (over: Partial<PdfResult>): PdfResult => ({
    markdown: 'Text',
    pdfType: 'TextBased',
    pageCount: 3,
    pagesNeedingOcr: [],
    ...over,
  })
  test('pages that look scanned are named only in a document that is not plain text', () => {
    assert.deepEqual(scannedPages(result({ pagesNeedingOcr: [1, 2] })), [])
    assert.equal(pdfMarkdown(result({ pagesNeedingOcr: [1, 2] })), 'Text')
    const mixed = result({ pdfType: 'Mixed', pagesNeedingOcr: [2] })
    assert.deepEqual(scannedPages(mixed), [2])
    assert.match(pdfMarkdown(mixed), /^\[1 of the 3 pages of this PDF look scanned \(page 2\)/)
  })
  test('a short document goes whole; a long one as its beginning, with the path of the rest', () => {
    assert.deepEqual(pdfAttachment(result({}), 'report.pdf'), { text: 'Text', name: 'report.md' })
    const long = pdfAttachment(result({ markdown: 'x'.repeat(500) }), 'report.PDF', 100)
    assert.equal(long.name, 'report.excerpt.md')
    assert.deepEqual(long.full, { path: '/attachments/report.md', text: 'x'.repeat(500) })
    assert.match(long.text, /first 100 of 500 characters/)
    assert.ok(long.text.endsWith('x'.repeat(100)))
    assert.ok(!long.text.endsWith('x'.repeat(101)))
  })
})

describe('what is written as an SVG is inert', () => {
  test("the tracer's own output passes, in every preset", async () => {
    for (const preset of ['logo', 'clipart', 'photo', 'sketch', 'bw', 'pixel', 'stamp']) {
      const out = await traceBytes({ bytes: discPng(), preset, detail: 'high', maxPixels: 2e6 })
      assert.ok(out.ok, preset)
      assert.equal(svgRefusal(out.result.svg), undefined, preset)
      assert.match(out.result.svg, /^<svg /)
    }
  })
  const svg = (inner: string, attrs = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"${attrs}>${inner}</svg>`
  test('anything that runs or loads is refused', () => {
    const refused = [
      svg('<script>alert(1)</script>'),
      svg('<SCRIPT href="x"/>'),
      svg('<path d="M0 0" onclick="alert(1)"/>'),
      svg('', ' onload="alert(1)"'),
      svg('', '\nONLOAD = "x"'),
      svg('<foreignObject><iframe src="https://x"/></foreignObject>'),
      svg('<a href="javascript:alert(1)"><path d="M0 0"/></a>'),
      svg('<image href="https://evil.example/x.png"/>'),
      svg('<image xlink:href="//evil.example/x.png"/>'),
      svg('<use href="https://evil.example/s.svg#a"/>'),
      svg('<image href="data:text/html;base64,PHNjcmlwdD4="/>'),
      svg('<image href="data:image/svg+xml;base64,PHN2Zz4="/>'),
      svg('<path fill="url(https://evil.example/p)" d="M0 0"/>'),
      svg('<style>@import "https://evil.example/a.css";</style>'),
      svg('<animate attributeName="href" to="javascript:alert(1)"/>'),
      svg('<set attributeName="onload" to="x"/>'),
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + svg('&x;'),
      '<html><body><svg></svg></body></html>',
      'not markup at all',
    ]
    for (const text of refused) assert.ok(svgRefusal(text), text)
  })
  test('shapes, gradients and embedded pixels are fine', () => {
    assert.equal(
      svgRefusal(
        '<?xml version="1.0"?>\n' +
          svg(
            '<defs><linearGradient id="g1"><stop offset="0" stop-color="#fff"/></linearGradient></defs>' +
              '<path fill="url(#g1)" d="M0 0L1 1Z"/><use href="#g1"/>' +
              '<image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>',
          ),
      ),
      undefined,
    )
  })
  test('a picture is what its bytes say, not its name', () => {
    assert.equal(rasterTypeOf(discPng()), 'image/png')
    assert.equal(rasterTypeOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
    assert.equal(rasterTypeOf(new TextEncoder().encode('GIF89a....')), 'image/gif')
    assert.equal(rasterTypeOf(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
    assert.equal(rasterTypeOf(new TextEncoder().encode('<svg xmlns="…"></svg>')), undefined)
    assert.equal(rasterTypeOf(new TextEncoder().encode('<!doctype html><script>')), undefined)
    assert.equal(rasterTypeOf(makePdf([['x']])), undefined)
    assert.equal(rasterTypeOf(new Uint8Array()), undefined)
  })
})

describe('pdf_to_markdown and vectorize_image', () => {
  test('a PDF of the workspace becomes a .md next to it; the run is told the file was written', async () => {
    const { files, tools } = await setup()
    await files.write('/attachments/report.pdf', makePdf([['Quarterly report']]))
    const events: Record<string, unknown>[] = []
    const out = await run(
      tools,
      'pdf_to_markdown',
      { path: 'attachments/report.pdf' },
      { agentRun: { runId: 'r', emit: (e: Record<string, unknown>) => events.push(e) } },
    )
    assert.equal(out.ok, true)
    assert.equal(out.path, '/attachments/report.md')
    assert.match((await files.read('/attachments/report.md'))!.content, /Quarterly report/)
    assert.equal(JSON.stringify(out).includes('Quarterly'), false, 'the text is not in the result')
    assert.deepEqual(
      events.map((e) => [e.type, e.path, e.mediaType]),
      [['file.written', '/attachments/report.md', 'text/markdown']],
    )
  })
  test('a scanned PDF: said so, nothing written', async () => {
    const { files, tools } = await setup()
    await files.write('/scan.pdf', makePdf([[]]))
    const out = await run(tools, 'pdf_to_markdown', { path: '/scan.pdf' })
    assert.deepEqual([out.ok, out.scanned], [false, true])
    assert.match(String(out.error), /no text in it/)
    assert.deepEqual(await paths(files), ['/scan.pdf'])
  })
  test('a path that leaves the workspace is refused before anything is read or started', async () => {
    const log = { made: 0, terminated: 0 }
    const { files, tools } = await setup({
      pdfWorker: inlineWorker<PdfRequest, PdfResult>(convertPdfBytes, log),
      vectorizeWorker: inlineWorker<VectorizeRequest, VectorizeResult>(traceBytes, log),
    })
    // Real files a climbing path would reach if it were repaired instead of refused.
    await files.write('/x.pdf', makePdf([['Secret']]))
    await files.write('/x.png', discPng())
    for (const path of ['../../etc/passwd', '/attachments/../x.pdf', '/a/b/../../x.png', '..']) {
      const pdf = await run(tools, 'pdf_to_markdown', { path })
      assert.match(String(pdf.error), /leaves the workspace/, path)
      const svg = await run(tools, 'vectorize_image', { path })
      assert.match(String(svg.error), /leaves the workspace/, path)
    }
    for (const path of ['/a\u0000.pdf', '/x\u202e.png', '', '   ']) {
      assert.equal((await run(tools, 'pdf_to_markdown', { path })).ok, false, path)
      assert.match(
        String((await run(tools, 'vectorize_image', { path })).error),
        /file path is required|cannot have/,
        path,
      )
    }
    assert.equal(log.made, 0)
    assert.deepEqual(await paths(files), ['/x.pdf', '/x.png'])
  })
  test('a file that is not there, and a file that is not a PDF', async () => {
    const { files, tools } = await setup()
    assert.match(
      String((await run(tools, 'pdf_to_markdown', { path: '/none.pdf' })).error),
      /no file/,
    )
    await files.write('/notes.pdf', 'just text')
    assert.match(
      String((await run(tools, 'pdf_to_markdown', { path: '/notes.pdf' })).error),
      /not a PDF/,
    )
    assert.deepEqual(await paths(files), ['/notes.pdf'])
  })
  test('a picture is traced (really) into an .svg next to it', async () => {
    const { files, tools } = await setup()
    await files.write('/attachments/logo.png', discPng())
    const events: Record<string, unknown>[] = []
    const out = await run(
      tools,
      'vectorize_image',
      { path: '/attachments/logo.png', preset: 'logo', colors: 4 },
      { agentRun: { runId: 'r', emit: (e: Record<string, unknown>) => events.push(e) } },
    )
    assert.equal(out.ok, true)
    assert.equal(out.path, '/attachments/logo.svg')
    assert.deepEqual([out.width, out.height], [48, 48])
    const written = (await files.read('/attachments/logo.svg'))!
    assert.equal(written.mimeType, 'image/svg+xml')
    assert.match(written.content, /^<svg /)
    assert.equal(JSON.stringify(out).includes('<svg'), false, 'the markup is not in the result')
    assert.deepEqual(
      events.map((e) => [e.type, e.path, e.mediaType]),
      [['file.written', '/attachments/logo.svg', 'image/svg+xml']],
    )
  })
  test('the output is an .svg in the workspace, whatever name the model asks for', async () => {
    const { files, tools } = await setup()
    await files.write('/logo.png', discPng())
    for (const output of ['/index.html', '/logo.svg.html', '../logo.svg', '/x/../../logo.svg']) {
      const out = await run(tools, 'vectorize_image', { path: '/logo.png', output })
      assert.equal(out.ok, false, output)
    }
    assert.deepEqual(await paths(files), ['/logo.png'])
    const out = await run(tools, 'vectorize_image', { path: '/logo.png', output: '/out/mark.svg' })
    assert.equal(out.path, '/out/mark.svg')
  })
  test('what is traced is a raster picture by its bytes: an SVG or HTML named .png is not', async () => {
    const log = { made: 0, terminated: 0 }
    const { files, tools } = await setup({
      vectorizeWorker: inlineWorker<VectorizeRequest, VectorizeResult>(traceBytes, log),
    })
    await files.write(
      '/evil.png',
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
    )
    await files.write('/page.png', new TextEncoder().encode('<!doctype html><script>1</script>'))
    for (const path of ['/evil.png', '/page.png']) {
      const out = await run(tools, 'vectorize_image', { path })
      assert.match(String(out.error), /not a picture this can trace/)
    }
    assert.equal(log.made, 0)
    assert.deepEqual(await paths(files), ['/evil.png', '/page.png'])
  })
  test('an SVG that is not inert is never written, even if the tracer made it', async () => {
    const evil = (svg: string) =>
      inlineWorker<VectorizeRequest, VectorizeResult>(() => ({
        ok: true,
        result: { svg, width: 1, height: 1, pathCount: 1, colors: 1 },
      }))
    for (const svg of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
    ]) {
      const { files, tools } = await setup({ vectorizeWorker: evil(svg) })
      await files.write('/logo.png', discPng())
      const out = await run(tools, 'vectorize_image', { path: '/logo.png' })
      assert.match(String(out.error), /The SVG was not saved/)
      assert.deepEqual(await paths(files), ['/logo.png'])
    }
  })
  test('an SVG over the size cap is not written', async () => {
    const big = `<svg xmlns="http://www.w3.org/2000/svg">${'<path d="M0 0L1 1Z"/>'.repeat(300_000)}</svg>`
    assert.ok(big.length > FILE_LIMITS.maxSvgBytes)
    const { files, tools } = await setup({
      vectorizeWorker: inlineWorker<VectorizeRequest, VectorizeResult>(() => ({
        ok: true,
        result: { svg: big, width: 1, height: 1, pathCount: 1, colors: 1 },
      })),
    })
    await files.write('/logo.png', discPng())
    const out = await run(tools, 'vectorize_image', { path: '/logo.png' })
    assert.match(String(out.error), /the limit is 5 MB/)
    assert.deepEqual(await paths(files), ['/logo.png'])
  })
  test("neither is marked read-only: what lets them run unasked is the app's rule, by name (consent.ts)", async () => {
    const { tools } = await setup()
    for (const name of ['pdf_to_markdown', 'vectorize_image'])
      assert.notEqual((tools[name] as { readOnly?: boolean }).readOnly, true, name)
  })
})

describe('a derived file is made unasked; replacing a file that is there asks, as fs_write does', () => {
  /** The run's consent gate, as a tool reaches it (`options.agentRun.approve`). */
  const gate = (decide: () => void = () => {}) => {
    const asked: { tool: string; input: Record<string, unknown>; readOnly: boolean }[] = []
    const agentRun = {
      emit: () => {},
      approve: async (tool: string, input: unknown, readOnly: boolean) => {
        asked.push({ tool, input: input as Record<string, unknown>, readOnly })
        decide()
      },
    }
    return { asked, opts: { agentRun } }
  }
  const denied = () => {
    throw new ToolDeniedError()
  }

  test('a new file: nothing is asked', async () => {
    const { files, tools } = await setup()
    await files.write('/a/logo.png', discPng())
    await files.write('/a/report.pdf', makePdf([['Hello there']]))
    const { asked, opts } = gate()
    assert.equal((await run(tools, 'vectorize_image', { path: '/a/logo.png' }, opts)).ok, true)
    assert.equal((await run(tools, 'pdf_to_markdown', { path: '/a/report.pdf' }, opts)).ok, true)
    assert.deepEqual(asked, [])
  })
  test('a file that is there: asked as a write of that path, before any work', async () => {
    const log = { made: 0, terminated: 0 }
    const { files, tools } = await setup({
      vectorizeWorker: inlineWorker<VectorizeRequest, VectorizeResult>(traceBytes, log),
      pdfWorker: inlineWorker<PdfRequest, PdfResult>(convertPdfBytes, log),
    })
    await files.write('/a/logo.png', discPng())
    await files.write('/a/report.pdf', makePdf([['Hello there']]))
    await files.write('/a/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    await files.write('/a/report.md', 'my own notes')
    await files.write('/mine.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const { asked, opts } = gate(denied)
    await assert.rejects(run(tools, 'vectorize_image', { path: '/a/logo.png' }, opts), {
      name: 'ToolDeniedError',
    })
    await assert.rejects(
      run(tools, 'vectorize_image', { path: '/a/logo.png', output: '/mine.svg' }, opts),
      { name: 'ToolDeniedError' },
    )
    await assert.rejects(run(tools, 'pdf_to_markdown', { path: '/a/report.pdf' }, opts), {
      name: 'ToolDeniedError',
    })
    assert.deepEqual(
      asked.map((a) => [a.tool, a.input.path, a.input.replacedBy, a.readOnly]),
      [
        ['fs_write', '/a/logo.svg', 'vectorize_image', false],
        ['fs_write', '/mine.svg', 'vectorize_image', false],
        ['fs_write', '/a/report.md', 'pdf_to_markdown', false],
      ],
    )
    assert.equal(log.made, 0, 'refused before a worker was started')
    assert.equal((await files.read('/a/report.md'))!.content, 'my own notes')
    assert.equal((await files.read('/mine.svg'))!.content.includes('path'), false)
  })
  test('allowed: the file is replaced', async () => {
    const { files, tools } = await setup()
    await files.write('/a/report.pdf', makePdf([['Hello there']]))
    await files.write('/a/report.md', 'old')
    const { asked, opts } = gate()
    const out = await run(tools, 'pdf_to_markdown', { path: '/a/report.pdf' }, opts)
    assert.equal(out.ok, true)
    assert.equal(asked.length, 1)
    assert.match((await files.read('/a/report.md'))!.content, /Hello there/)
  })
})
