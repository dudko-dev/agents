import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { APICallError, generateText } from 'ai'
import { createAttachConverter, AttachError } from '../src/files/attach.ts'
import { fileProblemMessage, fileProblemOf } from '../src/files/errors.ts'
import { FILE_LIMITS } from '../src/files/limits.ts'
import {
  PathError,
  outputPath,
  safeFileName,
  siblingPath,
  workspacePath,
} from '../src/files/names.ts'
import { Workspace, readBytes, type WriteFailure } from '../src/files/workspace.ts'
import { en } from '../src/i18n/en.ts'
import { createTranslator } from '../src/i18n/format.ts'
import { INPUT_REFUSED, refusedInput, watchModel } from '../src/models/watch.ts'
import { toUserError } from '../src/providers/user-error.ts'
import { convertPdfBytes } from '../src/tools/docs/pdf.convert.ts'
import type { PdfRequest, PdfResult } from '../src/tools/docs/protocol.ts'
import { inlineWorker, makePdf } from './helpers/files.ts'

const t = createTranslator('en', en, en)

describe('a file name is one segment of the workspace, whatever it was', () => {
  test('directories of a name are dropped: a name from a device or an archive cannot be a path', () => {
    assert.equal(safeFileName('../../etc/passwd'), 'passwd')
    assert.equal(safeFileName('..\\..\\Windows\\system.ini'), 'system.ini')
    assert.equal(safeFileName('C:\\Users\\me\\report.pdf'), 'report.pdf')
    assert.equal(safeFileName('/attachments/../keys/secret.txt'), 'secret.txt')
    assert.equal(safeFileName('a/b/c.md'), 'c.md')
    for (const name of ['../x', '..', '.', './..', 'a/..', '....//', '\\..\\', '..%2f..']) {
      const safe = safeFileName(name)
      assert.ok(!safe.includes('/') && !safe.includes('\\'), `${name} → ${safe}`)
      assert.ok(!safe.startsWith('.'), `${name} → ${safe}`)
      assert.notEqual(safe, '')
    }
  })
  test('no hidden names, no control or direction characters, a bounded length with the extension kept', () => {
    assert.equal(safeFileName('.env'), 'env')
    assert.equal(safeFileName('...'), 'file')
    assert.equal(safeFileName(''), 'file')
    assert.equal(safeFileName('', 'document.pdf'), 'document.pdf')
    assert.equal(safeFileName('a\u0000b\u202e.txt'), 'a_b_.txt')
    assert.equal(safeFileName('отчёт за год.pdf'), 'отчёт_за_год.pdf')
    const long = safeFileName(`${'x'.repeat(300)}.pdf`)
    assert.equal(long.length, FILE_LIMITS.maxNameChars)
    assert.ok(long.endsWith('.pdf'))
  })
})

describe('a path a tool is given names a file of the workspace or is refused', () => {
  test('.. is refused, not repaired', () => {
    for (const path of [
      '../secrets',
      '/attachments/../../x',
      '/a/../b',
      'a/..',
      '..',
      '/..',
      '\\..\\x',
      '/a/b/../../../c',
    ])
      assert.throws(() => workspacePath(path), PathError, path)
  })
  test('normalised: absolute, no empty or "." segments, backslashes as slashes', () => {
    assert.equal(workspacePath('attachments/a.pdf'), '/attachments/a.pdf')
    assert.equal(workspacePath('//attachments/./a.pdf'), '/attachments/a.pdf')
    assert.equal(workspacePath('\\uploads\\b.csv'), '/uploads/b.csv')
  })
  test('nothing, a control character, a direction mark and an over-long path are refused', () => {
    for (const path of ['', '   ', '/', undefined, 7, '/a\u0000b', '/a\nb', '/a\u202eb.svg'])
      assert.throws(() => workspacePath(path), PathError, String(path))
    assert.throws(() => workspacePath(`/${'a'.repeat(FILE_LIMITS.maxPathChars)}`), PathError)
  })
  test('what a tool writes goes next to its source, with the extension of what it made', () => {
    assert.equal(siblingPath('/attachments/report.pdf', '.md'), '/attachments/report.md')
    assert.equal(siblingPath('/logo', '.svg'), '/logo.svg')
    assert.equal(outputPath('/a/logo.png', '.svg'), '/a/logo.svg')
    assert.equal(outputPath('/a/logo.png', '.svg', '/out/mark.SVG'), '/out/mark.SVG')
    // The model cannot pick another kind of file, or a place outside.
    assert.throws(() => outputPath('/a/logo.png', '.svg', '/index.html'), PathError)
    assert.throws(() => outputPath('/a/logo.png', '.svg', '/a/logo.svg.html'), PathError)
    assert.throws(() => outputPath('/a/logo.png', '.svg', '../logo.svg'), PathError)
  })
})

describe('the workspace', () => {
  test('a file over the size cap is refused and reported; writeOwn is not reported', async () => {
    const files = new Workspace({ memory: true, maxFileBytes: 16 })
    const failures: WriteFailure[] = []
    const off = files.onWriteFailure((f) => failures.push(f))
    await assert.rejects(files.write('/big.txt', 'x'.repeat(17)))
    assert.deepEqual(failures, [{ path: '/big.txt', problem: 'too-large' }])
    await assert.rejects(
      files.writeDataUrl('/big.bin', `data:text/plain;base64,${btoa('y'.repeat(40))}`),
    )
    assert.equal(failures.length, 2)
    await assert.rejects(files.writeOwn('/big2.txt', 'x'.repeat(17)))
    assert.equal(failures.length, 2)
    off()
    await assert.rejects(files.write('/big.txt', 'x'.repeat(17)))
    assert.equal(failures.length, 2)
    assert.deepEqual(await files.list(), [])
  })
  test('readBytes: text as UTF-8, binary as its bytes, nothing for no file', async () => {
    const files = new Workspace({ memory: true })
    await files.write('/a.txt', 'héllo')
    await files.write('/b.bin', new Uint8Array([0, 255, 7]))
    assert.deepEqual(
      [...(await readBytes(files, '/a.txt'))!.bytes],
      [...new TextEncoder().encode('héllo')],
    )
    assert.deepEqual([...(await readBytes(files, '/b.bin'))!.bytes], [0, 255, 7])
    assert.equal(await readBytes(files, '/none'), undefined)
  })
  test('why a file was not kept, in words of the catalog', () => {
    assert.equal(fileProblemOf(new Error('"/a" is 99 bytes; the limit is 16')), 'too-large')
    assert.equal(
      fileProblemOf(Object.assign(new Error('x'), { name: 'QuotaExceededError' })),
      'quota',
    )
    assert.equal(fileProblemOf(new Error('The quota has been exceeded.')), 'quota')
    assert.equal(fileProblemOf(new Error('boom')), 'failed')
    const said = (p: Parameters<typeof fileProblemMessage>[0]) => {
      const m = fileProblemMessage(p, 'a.pdf')
      return t(m.key, m.params)
    }
    assert.equal(said('too-large'), 'a.pdf is larger than 10 MB, so it was not added.')
    assert.match(said('quota'), /no room left for a\.pdf/)
    assert.equal(said('failed'), 'a.pdf could not be saved.')
  })
})

describe('attaching a file the model does not get as it is', () => {
  const pdfWorker = inlineWorker<PdfRequest, PdfResult>(convertPdfBytes)
  const file = (bytes: Uint8Array, name: string, type: string) =>
    new File([bytes as BlobPart], name, { type })

  test('a PDF: kept in the workspace, converted (really), its Markdown is the attachment', async () => {
    const files = new Workspace({ memory: true })
    const convert = createAttachConverter({ files, pdfWorker, t })
    const out = await convert(
      file(
        makePdf([['Quarterly report', 'Revenue grew 12 percent.']]),
        '../Q3 report.pdf',
        'application/pdf',
      ),
    )
    assert.equal(out.name, 'Q3_report.md')
    assert.match(out.text, /Revenue grew 12 percent/)
    assert.deepEqual(
      (await files.list()).map((f) => [f.path, f.mimeType]),
      [['/attachments/Q3_report.pdf', 'application/pdf']],
    )
  })
  test('a long PDF: whole in the workspace, its beginning (and where the rest is) in the message', async () => {
    const files = new Workspace({ memory: true })
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i} ${'word '.repeat(12)}`)
    const pages = Array.from({ length: 40 }, () => lines)
    const convert = createAttachConverter({ files, pdfWorker, t })
    const out = await convert(file(makePdf(pages), 'book.pdf', 'application/pdf'))
    assert.equal(out.name, 'book.excerpt.md')
    assert.match(out.text, /^\[This is the beginning of a long document/)
    assert.match(out.text, /\/attachments\/book\.md/)
    assert.ok(out.text.length < FILE_LIMITS.maxInlineChars + 600)
    const whole = await files.read('/attachments/book.md')
    assert.ok(whole && whole.content.length > FILE_LIMITS.maxInlineChars)
  })
  test('a scanned PDF (no text layer) is said in words, and nothing is attached', async () => {
    const files = new Workspace({ memory: true })
    const convert = createAttachConverter({ files, pdfWorker, t })
    await assert.rejects(convert(file(makePdf([[]]), 'scan.pdf', 'application/pdf')), (err) => {
      assert.ok(err instanceof AttachError)
      assert.equal(err.message, en['pdf.scanned'])
      return true
    })
  })
  test('a file that is not a PDF at all, and a worker that stops: one sentence, not a parser error', async () => {
    const files = new Workspace({ memory: true })
    const convert = createAttachConverter({ files, pdfWorker, t })
    await assert.rejects(
      convert(file(new TextEncoder().encode('<html>'), 'fake.pdf', 'application/pdf')),
      { message: en['pdf.failed'] },
    )
    const broken = createAttachConverter({
      files,
      t,
      pdfWorker: inlineWorker<PdfRequest, PdfResult>(() => Promise.reject(new Error('wasm'))),
    })
    await assert.rejects(broken(file(makePdf([['x']]), 'a.pdf', 'application/pdf')), {
      message: en['pdf.failed'],
    })
  })
  test('a PDF the workspace cannot keep is said in words before anything is converted', async () => {
    const files = new Workspace({ memory: true, maxFileBytes: 10 })
    const log = { made: 0, terminated: 0 }
    const convert = createAttachConverter({
      files,
      t,
      pdfWorker: inlineWorker<PdfRequest, PdfResult>(convertPdfBytes, log),
    })
    await assert.rejects(convert(file(makePdf([['x']]), 'a.pdf', 'application/pdf')), {
      message: 'a.pdf is larger than 10 MB, so it was not added.',
    })
    assert.equal(log.made, 0)
  })
  test('an image or another file the chat model cannot read: said in words (the composer asks only then)', async () => {
    const convert = createAttachConverter({ files: new Workspace({ memory: true }), pdfWorker, t })
    await assert.rejects(convert(file(new Uint8Array([1]), 'a.png', 'image/png')), {
      message: en['att.noImages'],
    })
    await assert.rejects(convert(file(new Uint8Array([1]), 'a.zip', 'application/zip')), {
      message: en['att.noFiles'],
    })
  })
  test("a run the provider ended over an attachment says so in the UI's words", () => {
    assert.deepEqual(
      toUserError(
        'The model "x/y" can\'t take images (the provider said: no vision). Remove the image, or switch…',
      ),
      { key: 'att.noImages' },
    )
    assert.deepEqual(toUserError('The model "m" can\'t take PDF files. Convert…'), {
      key: 'att.noFiles',
    })
    assert.deepEqual(toUserError('The model "m" can\'t take file attachments.'), {
      key: 'att.noFiles',
    })
    assert.deepEqual(toUserError('something else'), { key: 'err.run' })
  })
})

describe('a provider that refuses what was attached', () => {
  const failing = (status: number, message: string, body = '') => ({
    specificationVersion: 'v4' as const,
    provider: 'google.generative-ai',
    modelId: 'gemini-x',
    supportedUrls: {},
    doGenerate: async () => {
      throw new APICallError({
        message,
        url: 'https://example.test/x',
        requestBodyValues: {},
        statusCode: status,
        responseBody: body,
        isRetryable: false,
      })
    },
    doStream: async () => {
      throw new Error('not used')
    },
  })
  const messageOf = async (status: number, message: string, body = '') => {
    const model = watchModel(
      failing(status, message, body) as never,
      'google',
      'gemini-x',
      () => {},
    )
    const err = await generateText({ model, prompt: 'hi', maxRetries: 0 }).then(
      () => undefined,
      (e: Error) => e,
    )
    return err?.message ?? ''
  }
  test('the marker says so in the app’s words - the provider’s text is still gone', async () => {
    const said = await messageOf(400, 'Image input is not supported for key AIza-SECRET', '')
    assert.match(
      said,
      /^\[provider google 400[^\]]*\] the provider refused the image or file input$/,
    )
    assert.doesNotMatch(said, /SECRET|not supported/)
    assert.equal(refusedInput(new Error('image')), false)
    assert.match(
      await messageOf(400, 'bad', '{"error":{"message":"Unsupported MIME type"}}'),
      new RegExp(INPUT_REFUSED),
    )
  })
  test('only a 400 / 415 / 422 that talks about the input: a rate limit or a bad key is not a refusal', async () => {
    assert.doesNotMatch(await messageOf(429, 'Too many image requests'), new RegExp(INPUT_REFUSED))
    assert.doesNotMatch(await messageOf(401, 'invalid key for vision'), new RegExp(INPUT_REFUSED))
    assert.doesNotMatch(await messageOf(400, 'max_tokens is too large'), new RegExp(INPUT_REFUSED))
  })
  test('the run the core ends for it is said as "cannot read images", not as a server error', () => {
    const core =
      'The model "gemini-x (google.generative-ai)" can\'t take images (the provider said: [provider google 400 INVALID_ARGUMENT] the provider refused the image or file input). Remove the image, or switch…'
    assert.deepEqual(toUserError(core), { key: 'att.noImages' })
    // Without attachments the core leaves the error as it is: a provider error by its status.
    assert.equal(
      toUserError(`[provider google 400 INVALID_ARGUMENT] ${INPUT_REFUSED}`).key,
      'err.server',
    )
  })
})
