// The chat's modes: what the agent is asked to do, as a preamble of its system prompt and a set of
// tools. Picked in the chat's header or with `/mode` (`webview/main.ts`), kept per workspace by the
// host. A SECURITY BOUNDARY (`tests/modes.test.ts`, each guard with a mutation check): a mode only
// ever TAKES tools away - its tools are a subset of what the trust and the approval mode already
// mounted, its approval mode never looser than theirs, and the rules (deny / ask) are the same in
// every mode. "Review" and "Study the project" cannot change a file the way "Write code" does:
// Review mounts nothing that writes and runs the core in 'read-only'; Study may create one
// Markdown file, only when asked - shown in a diff and asked, like any write.
import { CODE_READ_TOOLS } from './tools/code-tools.ts'
import { GIT_READ_TOOLS } from './tools/git-tools.ts'
import { SEMANTIC_TOOL } from './tools/semantic-tools.ts'
import { WRITE_TOOL_NAMES } from './tools/write-tools.ts'
import type { WorkMode } from './mode-names.ts'

export * from './mode-names.ts'

const READ_TOOLS = ['read_file', 'list_files', 'search_text', 'open_file', SEMANTIC_TOOL] as const

/** How to find code, best first (the "Write code" and "Study" preambles). */
export const FIND_CODE_LINE =
  "To find code, go from the most exact to the widest: the language servers first (find_symbol for a name, document_symbols for a file's outline, go_to_definition, find_references, find_implementations, call_hierarchy), then search_code_semantic when you have it (by meaning, when you do not know the names), then search_text (ripgrep, exact text). Read only the ranges you need."

export interface ModeSpec {
  /** Whether a tool of the full set stays in this mode. */
  keeps: (tool: string) => boolean
  /** The most this mode allows: 'read-only' takes the core to read-only, whatever else says. */
  approval: 'ask-writes' | 'read-only'
  /** Writes only to Markdown files (`.md`). */
  markdownOnly: boolean
  /** The preamble (after the fixed part of the system prompt). */
  preamble: string
}

const set = (...names: readonly string[]) => {
  const s = new Set(names)
  return (tool: string) => s.has(tool)
}

export const MODES: Record<WorkMode, ModeSpec> = {
  write: {
    // Everything the trust and the approval mode mounted, except what only a review shows.
    keeps: (tool) => tool !== 'add_review_comment',
    approval: 'ask-writes',
    markdownOnly: false,
    preamble:
      'Mode: Write code. Do what the person asks: read the code first, change it in small steps, run the tests or the build when it helps.\n' +
      FIND_CODE_LINE,
  },
  'fix-test': {
    keeps: set(
      ...READ_TOOLS,
      ...CODE_READ_TOOLS,
      ...GIT_READ_TOOLS,
      ...WRITE_TOOL_NAMES,
      'run_tests',
    ),
    approval: 'ask-writes',
    markdownOnly: false,
    preamble: [
      'Mode: Fix a failing test. Work in this loop:',
      '1. Run the failing test(s) with run_tests - narrowed to the file or the test when you can (find the test command in the project: package.json scripts, Makefile, pyproject.toml…). Look at get_problems too.',
      '2. Read the failure and the code it points at (read_file, go_to_definition, find_references). Find the cause - do not weaken, skip or delete the test.',
      '3. Propose the smallest fix as file edits (each is shown in a diff and asked).',
      '4. Run the test(s) again to confirm. Stop when they pass, or say what blocks you.',
    ].join('\n'),
  },
  review: {
    keeps: set(...READ_TOOLS, ...CODE_READ_TOOLS, ...GIT_READ_TOOLS, 'add_review_comment'),
    approval: 'read-only',
    markdownOnly: false,
    preamble: [
      'Mode: Review. You review changes; you change nothing (this mode has no tool that writes).',
      "What to review: what the person names; otherwise the current branch's changes against its base (git_diff with branch: true), or what is staged (git_diff with staged: true) when they say so.",
      'Read the changed files around each hunk before you judge it. Look for bugs, missing edge cases, security problems, broken tests, unclear names - not for style a formatter fixes.',
      'Put each finding at its line with add_review_comment (severity issue / suggestion / question / nit). Then answer with a short summary: the findings by severity, each as file:line.',
    ].join('\n'),
  },
  study: {
    keeps: set(...READ_TOOLS, ...CODE_READ_TOOLS, ...GIT_READ_TOOLS, 'create_file'),
    approval: 'ask-writes',
    markdownOnly: true,
    preamble: [
      'Mode: Study the project. You read; you do not change the code.',
      'Explore the structure (list_files, the README and the manifests, the entry points; find_symbol, document_symbols and go_to_definition for the main types, call_hierarchy for how they connect), then explain the architecture: the parts, what each does, how they talk, where to start reading, how to build and test.',
      FIND_CODE_LINE,
      'Write a Markdown file (create_file, a .md file only) ONLY if the person asked for one - otherwise answer in the chat.',
    ].join('\n'),
  },
}
