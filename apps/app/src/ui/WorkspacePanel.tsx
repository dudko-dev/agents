import { useState } from 'react'
import { FilesPanel, type FilesPanelProps } from '@dudko.dev/agent-web-react'
import { fileProblemMessage, fileProblemOf } from '../files/errors.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { safeFileName } from '../files/names.ts'
import { Workspace } from '../files/workspace.ts'
import { useI18n } from '../i18n/react.tsx'
import { holdReload } from '../state/reload-safety.ts'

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
 * The chat's Files panel: the React package's (the list, the preview under its file - text as
 * text, a picture as an `<img>`, an HTML page in the sandboxed frame - download, delete, "download
 * all" and "delete all"), with the app's own upload (the size cap and the browser's quota said in
 * the catalog's words, never replacing a file of the same name) and the app's words.
 */
export const WorkspacePanel = (props: FilesPanelProps) => {
  const { t } = useI18n()
  const [problem, setProblem] = useState<string | undefined>()
  const files = props.files
  const own = files instanceof Workspace ? files : undefined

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

  return (
    <div className="workspace">
      <FilesPanel
        {...props}
        labels={{
          ...props.labels,
          upload: t('files.add'),
          filesDownloadAll: t('files.downloadAll'),
          filesDeleteAll: t('files.clear'),
          filesDeleteAllConfirm: t('files.clearConfirm'),
          filesNote: t('files.note'),
          filesZipTooLarge: (mb) => t('files.zipTooLarge', { mb }),
          filesZipFailed: t('files.zipFailed'),
        }}
        onUpload={upload}
        uploadInputProps={{ 'data-testid': 'workspace-upload' }}
        removeErrorText={() => t('mem.err.forget')}
        notice={
          problem && (
            <p className="notice workspace__problem" role="alert">
              {problem}
            </p>
          )
        }
      />
    </div>
  )
}
