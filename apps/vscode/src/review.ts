// The chat's prompt and its one-turn review (`/review`). The chat always works the same way: the
// tools the trust and the approval mode mount, under GENERAL_PREAMBLE. A `/review` turn is a
// SECURITY BOUNDARY (`tests/review.test.ts`, each guard with a mutation check): it runs on an agent
// of its own with only REVIEW_TOOLS (a subset of what was mounted - nothing that writes or runs),
// the core in 'read-only' whatever the approval mode, the same rules, no MCP server.
import { CODE_READ_TOOLS } from './tools/code-tools.ts'
import { GIT_READ_TOOLS } from './tools/git-tools.ts'
import { SEMANTIC_TOOL } from './tools/semantic-tools.ts'

export * from './review-command.ts'

const READ_TOOLS = ['read_file', 'list_files', 'search_text', 'open_file', SEMANTIC_TOOL] as const

/** The review comments' tool: only a `/review` turn has it. */
export const REVIEW_COMMENT_TOOL = 'add_review_comment'

/** How to find code, best first. */
export const FIND_CODE_LINE =
  "To find code, go from the most exact to the widest: the language servers first (find_symbol for a name, document_symbols for a file's outline, go_to_definition, find_references, find_implementations, call_hierarchy), then search_code_semantic when you have it (by meaning, when you do not know the names), then search_text (ripgrep, exact text). Read only the ranges you need."

/** Every turn but a review: how to work, fix a failing test, study the project. */
export const GENERAL_PREAMBLE = [
  'Do what the person asks: read the code first, change it in small steps, run the tests or the build when it helps.',
  'A failing test: run it with run_tests (narrowed to the file or the test when you can), read the failure and the code it points at, make the smallest fix, run it again. Never weaken, skip or delete a test to make it pass.',
  'Studying the project: explore it (the README, the manifests, the entry points, the main types and how they connect) and explain it in the chat. Write a .md file only when the person asks for one.',
  FIND_CODE_LINE,
].join('\n')

/** A `/review` turn's tools: reading, the code, git's reading tools and the review comments. */
export const REVIEW_TOOLS: ReadonlySet<string> = new Set([
  ...READ_TOOLS,
  ...CODE_READ_TOOLS,
  ...GIT_READ_TOOLS,
  REVIEW_COMMENT_TOOL,
])

export const REVIEW_PREAMBLE = [
  'Review: you review changes; you change nothing (this turn has no tool that writes).',
  "What to review: what the person names; otherwise the current branch's changes against its base (git_diff with branch: true), or what is staged (git_diff with staged: true) when they say so.",
  'Read the changed files around each hunk before you judge it. Look for bugs, missing edge cases, security problems, broken tests, unclear names - not for style a formatter fixes.',
  'Put each finding at its line with add_review_comment (severity issue / suggestion / question / nit). Then answer with a short summary: the findings by severity, each as file:line.',
].join('\n')

/** What the agent is asked in a `/review` turn. */
export const reviewGoal = (args: string): string =>
  args ? `Review: ${args}` : "Review the current branch's changes against its base."
