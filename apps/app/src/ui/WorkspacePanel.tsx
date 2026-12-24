import { useEffect, useRef, useState } from 'react'
import { FilesPanel, type FilesPanelProps } from '@dudko.dev/agent-web-react'
import { fileProblemMessage, fileProblemOf } from '../files/errors.ts'
import { archiveName, zipWorkspace } from '../files/export.ts'
import { FILE_LIMITS, megabytes } from '../files/limits.ts'
import { safeFileName } from '../files/names.ts'
import { Workspace } from '../files/workspace.ts'
import { ZIP_LIMITS, ZipError } from '../files/zip.ts'
import { useI18n } from '../i18n/react.tsx'
import { holdReload } from '../state/reload-safety.ts'
import { onOtherTabChange } from '../storage.ts'
import { HtmlFilePreview, isHtmlFile } from './HtmlFilePreview.tsx'

const TEXT_TYPE = /^text\/|json|xml|yaml|markdown|csv|javascript|typescript|svg/
const TEXT_NAME =
  /\.(txt|md|markdown|json|jsonl|ndjson|csv|tsv|ya?ml|xml|html?|css|svg|m?[jt]sx?|py|sh|log|sql|toml|ini)$/i

/**
 * A file from the device into `/uploads`: text as text (so the agent reads it), the rest as bytes.
 * Placed (`Workspace.place`): a file of that name with other content is never replaced - the
 * newcomer is `name-2.ext`; the same file again is not kept twice.
 */
const storeUpload = async (files: Workspace, file: File): Promise<void> => {
  if (file.size > FILE_LIMITS.maxFileBytes)
    throw new Error(`${file.size} bytes; the limit is ${FILE_LIMITS.maxFileBytes}`)
  const path = `/uploads/${safeFileName(file.name)}`
  if (TEXT_TYPE.test(file.type) || TEXT_NAME.test(file.name)) {
    const text = await file.text()
    if (!text.includes('\u0000')) {
      await files.place(path, text, { own: true, ...(file.type ? { mimeType: file.type } : {}) })
      return
    }
  }
  await files.place(path, new Uint8Array(await file.arrayBuffer()), {
    own: true,
    mimeType: file.type || 'application/octet-stream',
  })
}

/**
 * The chat's Files panel: the React package's (the list, the preview - text as text, a picture
 * as an `<img>`, so an SVG or HTML file never becomes markup of the page - download and delete),
 * with the app's own upload (the size cap and the browser's quota said in the catalog's words),
 * an HTML file drawn in the sandboxed frame (`HtmlFilePreview`) in place of its text,
 * "Download all (.zip)" (the archive is made here, in the browser) and "Delete all files".
 */
export const WorkspacePanel = (props: FilesPanelProps) => {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | undefined>()
  const [count, setCount] = useState(0)
  const [zipping, setZipping] = useState(false)
  // The HTML file whose preview is open (the package's panel opens and closes by the same clicks).
  const [html, setHtml] = useState<string | undefined>()
  const files = props.files
  const own = files instanceof Workspace ? files : undefined

  useEffect(() => {
    let active = true
    const read = () =>
      void files.list().then(
        (list) => {
          if (!active) return
          setCount(list.length)
          // A preview whose file went away closes.
          setHtml((open) => (open && list.some((f) => f.path === open) ? open : undefined))
        },
        () => {},
      )
    read()
    const off = files.onChange(read)
    // ...and what another tab wrote or deleted (the package's list follows it by itself).
    const offOther = onOtherTabChange('files', read)
    return () => {
      active = false
      off()
      offOther()
    }
  }, [files])

  const upload = async (list: File[]) => {
    if (!own) return
    setProblem(undefined)
    // Loaded again now, the page would lose what is not written yet.
    const release = holdReload(() => true)
    for (const file of list) {
      try {
        await storeUpload(own, file)
      } catch (err) {
        const said = fileProblemMessage(fileProblemOf(err), file.name)
        setProblem(t(said.key, said.params))
      }
    }
    release()
  }

  const downloadAll = async () => {
    setProblem(undefined)
    setZipping(true)
    try {
      const { parts } = await zipWorkspace(files)
      const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type: 'application/zip' }))
      const a = document.createElement('a')
      a.href = url
      a.download = archiveName()
      a.click()
      // The download has the blob by now; the URL is not needed after it started.
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      setProblem(
        err instanceof ZipError && (err.code === 'too-large' || err.code === 'too-many')
          ? t('files.zipTooLarge', { mb: megabytes(ZIP_LIMITS.maxTotalBytes) })
          : t('files.zipFailed'),
      )
    } finally {
      setZipping(false)
    }
  }

  return (
    <div className={`workspace${html ? ' workspace--html' : ''}`}>
      <FilesPanel
        {...props}
        allowUpload={false}
        removeErrorText={() => t('mem.err.forget')}
        onOpen={(file) => {
          props.onOpen?.(file)
          setHtml((open) =>
            open === file.path || !isHtmlFile(file.path, file.mimeType) ? undefined : file.path,
          )
        }}
      />
      {html && <HtmlFilePreview key={html} files={files} path={html} />}
      {problem && (
        <p className="notice workspace__problem" role="alert">
          {problem}
        </p>
      )}
      <div className="workspace__actions">
        <button type="button" className="btn btn--small" onClick={() => input.current?.click()}>
          {t('files.add')}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid="workspace-upload"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? [])
            e.target.value = ''
            void upload(list)
          }}
        />
        {count > 0 && (
          <button
            type="button"
            className="btn btn--small"
            disabled={zipping}
            aria-busy={zipping}
            onClick={() => void downloadAll()}
          >
            {t('files.downloadAll')}
          </button>
        )}
        {count > 0 && (
          <button
            type="button"
            className="btn btn--small btn--danger"
            onClick={() => {
              if (!window.confirm(t('files.clearConfirm'))) return
              setProblem(undefined)
              void files.clear().catch(() => setProblem(t('mem.err.forget')))
            }}
          >
            {t('files.clear')}
          </button>
        )}
      </div>
      <p className="muted small workspace__note">{t('files.note')}</p>
    </div>
  )
}
