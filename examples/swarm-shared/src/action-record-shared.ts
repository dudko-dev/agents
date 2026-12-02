// The core's `neutralizeActionRecords` (packages/agent/src/action-record.ts), copied: the
// session's reducer keeps the user's words of a turn - its input and what was steered into it -
// in the conversation, and only the runner may write a `[done: ...]` record there. A workflow
// cannot import the core, so the reducer neutralizes with this copy (deterministic: a regex).
// tests/action-record.test.ts holds it to the core's.

// "[done:" (any case, any spacing) written by anyone but the runner.
const LOOKALIKE = /\[(\s*done\s*:)/gi

// A text kept in the conversation with every "[done:" in it made "(done:".
export const neutralizeActionRecords = (text: string): string => text.replace(LOOKALIKE, '($1')
