import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ArmedButton } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: one `ArmedButton` (the "yes" of an MCP App's prompts) - in the document, or in
 * an open shadow root in the `shadow` project - and two covers the test can lay over it: one of
 * the PAGE (in the document, outside any shadow root) and one beside the button in its own root.
 * Counts the presses that went through.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface ArmedPageApi {
  /** Presses that counted (`onActivate`). */
  presses: () => number
  /** Lay a cover of the page (`'page'`) or of the button's own root (`'root'`) over it, or none. */
  cover: (which: 'page' | 'root' | 'none') => void
}

addStyles(styles)
let presses = 0
const host = mountPoint('armed')
host.className = 'awr-theme'
host.style.cssText = 'position: absolute; left: 40px; top: 40px; width: 300px; height: 120px'
createRoot(host).render(
  createElement(ArmedButton, { onActivate: () => void presses++, className: 'awr-btn' }, 'Allow'),
)

const coverStyle =
  'position: fixed; left: 0; top: 0; width: 400px; height: 200px; background: rgb(0 0 0 / 0.2); z-index: 10'
const pageCover = document.createElement('div')
pageCover.id = 'page-cover'
pageCover.style.cssText = coverStyle
const rootCover = document.createElement('div')
rootCover.id = 'root-cover'
rootCover.style.cssText = coverStyle

const api: ArmedPageApi = {
  presses: () => presses,
  cover: (which) => {
    pageCover.remove()
    rootCover.remove()
    if (which === 'page') document.body.appendChild(pageCover)
    if (which === 'root') host.parentNode!.appendChild(rootCover)
  },
}
;(window as unknown as { armedPage: ArmedPageApi }).armedPage = api
document.getElementById('status')!.textContent = 'ready'
