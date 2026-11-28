import { useEffect, useRef, useState } from 'react'
import { FilesPanel, type FilesPanelProps } from '@dudko.dev/agent-web-react'
import { fileProblemMessage, fileProblemOf } from '../files/errors.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { safeFileName } from '../files/names.ts'
import { Workspace } from '../files/workspace.ts'
import { useI18n } from '../i18n/react.tsx'

const TEXT_TYPE = /^text\/|json|xml|yaml|markdown|csv|javascript|typescript|svg/
const TEXT_NAME =
  /\.(txt|md|markdown|json|jsonl|ndjson|csv|tsv|ya?ml|xml|html?|css|svg|m?[jt]sx?|py|sh|log|sql|toml|ini)$/i

/** A file from the device into `/uploads`: text as text (so the agent reads it), the rest as bytes. */
const storeUpload = async (files: Workspace, file: File): Promise<void> => {
  if (file.size > FILE_LIMITS.maxFileBytes)
    throw new Error(`${file.size} bytes; the limit is ${FILE_LIMITS.maxFileBytes}`)
  const path = `/uploads/${safeFileName(file.name)}`
  if (TEXT_TYPE.test(file.type) || TEXT_NAME.test(file.name)) {
    const text = await file.text()
    if (!text.includes('\u0000')) {
      await files.writeOwn(path, text, file.type ? { mimeType: file.type } : {})
      return
    }
  }
  await files.writeOwn(path, new Uint8Array(await file.arrayBuffer()), {
    mimeType: file.type || 'application/octet-stream',
  })
}

/**
 * The chat's Files panel: the React package's (the list, the preview - text as text, a picture
 * as an `<img>`, so an SVG or HTML file never becomes markup of the page - download and delete),
 * with the app's own upload (the size cap and the browser's quota said in the catalog's words)
 * and "Delete all files".
 */
export const WorkspacePanel = (props: FilesPanelProps) => {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | undefined>()
  const [count, setCount] = useState(0)
  const files = props.files
  const own = files instanceof Workspace ? files : undefined

  useEffect(() => {
    let active = true
    const read = () =>
      void files.list().then(
        (list) => active && setCount(list.length),
        () => {},
      )
    read()
    const off = files.onChange(read)
    return () => {
      active = false
      off()
    }
  }, [files])

  const upload = async (list: File[]) => {
    if (!own) return
    setProblem(undefined)
    for (const file of list) {
      try {
        await storeUpload(own, file)
      } catch (err) {
        const said = fileProblemMessage(fileProblemOf(err), file.name)
        setProblem(t(said.key, said.params))
      }
    }
  }

  return (
    <div className="workspace">
      <FilesPanel {...props} allowUpload={false} />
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
            className="btn btn--small btn--danger"
            onClick={() => {
              if (window.confirm(t('files.clearConfirm'))) void files.clear()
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
