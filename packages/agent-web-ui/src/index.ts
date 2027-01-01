// The main entry of @dudko.dev/agent-web-ui: the UI logic of the in-browser agent, with no
// framework. Nothing here imports React, the DOM UI of any framework, the core's `./mcp` subpath,
// the MCP SDK, the pipeline code or the MCP Apps frame code - `tests/entries.test.ts` checks it.
// MCP Apps are `./mcp-app` (the page side) and `./mcp-app-sandbox` (the server side), the
// pipeline editor's logic `./pipeline`, the generic canvas's maths `./canvas`.

// ── The headless seam: core events → UI state ────────────────────────────────
export * from './state.js'
export * from './types.js'

// ── Every UI string ──────────────────────────────────────────────────────────
export * from './labels.js'

// ── The message box, the transcript, the files ───────────────────────────────
export * from './composer.js'
export * from './named-files.js'
export * from './follow-scroll.js'
export * from './dom-root.js'
export * from './file-kinds.js'
export * from './image-resize.js'
export * from './page-context.js'
export * from './thinking.js'
export * from './format.js'
export * from './site-write.js'

export * from './motion.js'
export * from './panel-width.js'
export * from './file-tree.js'
export * from './skin.js'
export * from './presets.js'

// ── Models on this device: the catalogue's view, fit, totals, states ─────────
export * from './device-models.js'

// ── Consent, questions, a server's questions ─────────────────────────────────
export * from './approval-queue.js'
export * from './questions.js'
export * from './elicitation.js'
export * from './prompt-arming.js'

// ── Saved conversations, several tabs ────────────────────────────────────────
export * from './chat-history.js'
// The one writer of the chats, and what could not be saved.
export { ChatSaver, saveUnsavedChats, type ChatSaverHost, type ChatView } from './chat-saver.js'
export {
  forgetUnsavedChats,
  watchUnsavedChats,
  type UnsavedChat,
  // Not for hosts (`@internal`): the React package's own plumbing.
  UnsavedChats,
  unsavedChatsOf,
  within,
  type HeldSave,
} from './unsaved-chats.js'
export * from './chat-binding.js'

// ── Search over chats and files, on this device ─────────────────────────────
export * from './search.js'
export * from './chat-search.js'
export * from './file-search.js'
export * from './util.js'
export * from './core-later.js'

// ── The sandboxed frame for untrusted HTML (a security boundary) ─────────────
export * from './html-preview.js'

// ── Voice: recording, a recording as a recognizer, reading aloud ─────────────
export * from './voice/record.js'
export * from './voice/recognizer.js'
export * from './voice/speak.js'
export * from './voice/read-position.js'

// ── Structural types of the core's optional `./mcp` subpath (types only) ─────
export type * from './mcp-types.js'
