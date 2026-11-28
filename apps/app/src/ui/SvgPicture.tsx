import { useEffect, useState } from 'react'
import type { VirtualFileSystem } from '@dudko.dev/agent-web'

/**
 * An SVG file of the workspace, shown as a PICTURE: an `<img>` whose source is the file as a
 * data: URL. In an image nothing of an SVG runs or loads (no script, no event handler, no
 * external reference), which is why it is never put into the page as markup - a file may have
 * come from anywhere, not only from the tracer.
 */
export const SvgPicture = ({ files, path }: { files: VirtualFileSystem; path: string }) => {
  const [src, setSrc] = useState<string | undefined>()
  useEffect(() => {
    let active = true
    void files.read(path).then(
      (file) => {
        if (!active || !file || file.encoding !== 'utf8') return
        setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`)
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [files, path])
  return src ? <img className="svg-picture" src={src} alt={path.split('/').pop() ?? path} /> : null
}
