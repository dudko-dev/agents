// The ids this platform adds to swarm-shared's (session-ids.ts: a session's children and their
// streams, named the same on every platform). A function of what it names, so a retried start
// names the same thing, never a second one.
const encoder = new TextEncoder()

export const sha256Hex = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

// A fresh run's id, named by the attempt: examples/swarm's `runIdOf` (the same digest of the same
// parts, so a run id means the same on every platform).
export const runIdOf = async (stream: string, turn: number, runNo: number): Promise<string> =>
  `run-${(await sha256Hex(`${stream}\n${turn}\n${runNo}`)).slice(0, 32)}`

// A child's workflow id (swarm-shared names it: `subagent-<session>-<run>-<item>`, a node visit's
// with `.<node>.<visit>` after its pipeline's, an orchestrated turn's graph `graph-<session>-<turn>`):
// what a task's body may carry.
export const WORKFLOW_ID = /^(subagent|pipeline|graph)-[A-Za-z0-9_.-]{1,400}$/
