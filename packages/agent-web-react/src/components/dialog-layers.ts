import { useEffect, useRef } from 'react'

/** The package's modal dialogs open now, in the order they opened (the file dialog, the viewer). */
const layers: object[] = []

/**
 * Registers a modal dialog for as long as it is mounted, and answers whether it is the TOPMOST:
 * only that one takes the keys (Esc, Tab, arrows). A dialog opened from inside another - a file
 * that a previewed Markdown file links, a picture it links - is above it, and the one below
 * leaves the keys alone: both listen on the document, and the one below would otherwise close
 * too on Esc, and pull focus back to itself on Tab.
 */
export const useDialogLayer = (): (() => boolean) => {
  const me = useRef<object>({})
  useEffect(() => {
    const layer = me.current
    layers.push(layer)
    return () => {
      const at = layers.lastIndexOf(layer)
      if (at >= 0) layers.splice(at, 1)
    }
  }, [])
  return () => layers[layers.length - 1] === me.current
}
