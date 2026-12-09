// The pipeline engine: the JSON definition, its validation, the edge conditions and the scheduler.
// Pure - no agent, no I/O, no imports: a node is run by the `runNode` it is handed.
//
// DETERMINISTIC, BY CONTRACT. No clock (`Date`, `performance`), no randomness (`Math.random`,
// `crypto`), no timers, no I/O, no imports, and no global the language itself does not define:
// `DOMException` and `AbortController` are used only where the runtime has them (`abortError`,
// `createStopper`). What a run does - the calls to `runNode`, the events, the trace, the result -
// depends only on the definition, the input and the runner's answers in the order they arrive
// (and on when `signal` aborts, which is an input too). So a host can use `runPipelineGraph` as a
// deterministic scheduler and replay a run from a log of those answers, in a sandbox that has
// nothing but the language. `tests/pipeline-determinism.test.ts` (both packages) holds the file to
// it: a scan of its source, and a run inside a `node:vm` context with only the language's globals.
//
// A DELIBERATE COPY. `packages/agent/src/pipeline-engine.ts` and
// `packages/agent-web/src/pipeline/engine.ts` are the same file, byte for byte: change both, with
// tests (`tests/pipeline-agent.test.ts` in the Node package fails when they differ). Only the adapter
// that runs a node with a package's own `createAgent` is different (`pipeline.ts` /
// `pipeline/index.ts`).

// ── The definition (plain JSON) ──────────────────────────────────────────────

export interface PipelineDefinition {
  version: 1
  name?: string
  // The id of the node that receives the request.
  entry: string
  nodes: PipelineNode[]
  edges: PipelineEdge[]
  limits?: {
    // Visits of one node (default 3).
    maxNodeVisits?: number
    // Node runs of the whole pipeline (default 25).
    maxRuns?: number
    // What a cap does to the run (default 'continue'): 'continue' drops the refused activation
    // and goes on with what is left; 'stop' ends the run at the first refused activation - nothing
    // else starts, the visits under way finish, and the result says which cap stopped it.
    onLimit?: PipelineLimitAction
  }
}

export type PipelineLimitAction = 'continue' | 'stop'

export interface PipelineNode {
  id: string
  name?: string
  // This node's role, added to its agent's system prompt.
  instructions?: string
  // Keys the host resolves. Never a model object, never a secret.
  model?: string
  skills?: string[]
  tools?: string[]
  mcpServers?: string[]
  // The node picks one of these after it answers.
  routes?: PipelineRoute[]
  // How a node activated by several edges waits for them (default 'all').
  join?: 'all' | 'any'
  // Passed to the host's resolver untouched.
  settings?: Record<string, unknown>
  // For editors; the runner ignores it.
  position?: { x: number; y: number }
}

export interface PipelineRoute {
  label: string
  description?: string
}

export type PipelineCondition =
  | { kind: 'always' }
  | { kind: 'contains'; text: string; caseSensitive?: boolean }
  | { kind: 'matches'; pattern: string; flags?: string }
  | { kind: 'route'; label: string }
  | { kind: 'otherwise' }

export interface PipelineEdge {
  // Unique. An edge without one is given `e<its position in edges>` (see normalizePipeline).
  id?: string
  from: string
  to: string
  // Absent = always.
  when?: PipelineCondition
}

// ── Bounds ───────────────────────────────────────────────────────────────────

export const PIPELINE_LIMITS = {
  // Defaults of `limits`.
  maxNodeVisits: 3,
  maxRuns: 25,
  // The largest values `limits` accepts (the smallest is 1).
  maxNodeVisitsCeiling: 100,
  maxRunsCeiling: 1000,
  // The size of a definition.
  maxNodes: 200,
  maxEdges: 1000,
  maxRoutes: 20,
  // `matches`: the longest pattern, and the largest compiled program (what `a{50}` grows into).
  maxPatternLength: 500,
  maxPatternProgram: 1000,
  // `contains` and `matches` look at this many leading characters of an output.
  conditionInputChars: 50_000,
  // The longest reason a runner may give for a route (longer is cut).
  maxRouteReasonChars: 500,
} as const

// ── What a run hands out ─────────────────────────────────────────────────────

export interface PipelineUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens?: number
  cachedInputTokens?: number
  cacheWriteTokens?: number
}

export interface PipelineNodeSource {
  nodeId: string
  name?: string
  text: string
}

export interface PipelineNodeInput {
  // The original input of the run.
  request: string
  // The outputs that activated this visit (empty for the entry node's first visit).
  from: PipelineNodeSource[]
  // 1 for the first visit of this node.
  visit: number
  // The most visits a node may have in this run (limits.maxNodeVisits): with `visit`, the node
  // knows its last one. Set by runPipelineGraph.
  maxVisits?: number
  // The node's routes that can no longer go anywhere when this visit starts: every node the route
  // leads to has used all its visits (or the run all of its), so taking it ends that way at the
  // limit. A fact for the node and its route call, never a change to what the route does. Set by
  // runPipelineGraph; absent when none is closed.
  closedRoutes?: PipelineClosedRoute[]
}

export interface PipelineClosedRoute {
  label: string
  // The nodes it leads to, by name (their id when unnamed).
  to: string[]
}

export interface PipelineNodeOutput {
  text: string
  usage?: PipelineUsage
  // One of the node's `routes` labels; anything else counts as no route.
  route?: string
  // Why that route, in a sentence (the router's own words). Kept only with a route; cut at
  // PIPELINE_LIMITS.maxRouteReasonChars.
  reason?: string
  // The visit failed, said as a result instead of a throw - only with `revise` (runPipelineGraph):
  // no edge fires from it, it is not a last node, and the reviser is asked at the wave's boundary
  // (`failed` in its view). Without `revise` it fails the run, as a throw does.
  failed?: string
}

export interface PipelineNodeContext<E = never> {
  // Aborted when the run is aborted, or when another node of the wave failed. Where the runtime
  // has no AbortController, a stand-in with `aborted`, `reason`, `onabort`, `throwIfAborted()` and
  // `addEventListener` / `removeEventListener` for 'abort'.
  signal: AbortSignal
  pipeline: PipelineDefinition
  // Forward one of the node's own events; the runner adds `nodeId` and `visit`.
  emit: (event: E) => void
}

export type PipelineNodeRunner<E = never> = (
  node: PipelineNode,
  input: PipelineNodeInput,
  ctx: PipelineNodeContext<E>,
) => Promise<PipelineNodeOutput>

export type PipelineStop = 'maxRuns' | 'maxNodeVisits' | 'aborted'

export type PipelineEvent =
  | { type: 'pipeline.started'; pipeline?: string }
  | { type: 'pipeline.node.started'; nodeId: string; visit: number; from: string[] }
  | {
      type: 'pipeline.node.finished'
      nodeId: string
      visit: number
      text: string
      route?: string
      reason?: string
      usage?: PipelineUsage
      // The visit failed and said so (`PipelineNodeOutput.failed`, with `revise` only).
      failed?: string
    }
  | { type: 'pipeline.node.failed'; nodeId: string; visit: number; error: string }
  // The host's check after the node's agent answered found problems (createPipeline's
  // `checkNode`): `attempt` 1 is the first answer; `retrying` - the agent is asked again with them,
  // else they are put under the node's output.
  | {
      type: 'pipeline.node.checked'
      nodeId: string
      visit: number
      problems: string[]
      attempt: number
      retrying: boolean
    }
  // An activation a cap refused, or one a revision removed (its node, or `finish`): the node does
  // not start.
  | {
      type: 'pipeline.node.skipped'
      nodeId: string
      from: string[]
      reason: 'maxRuns' | 'maxNodeVisits' | 'removed'
    }
  // The reviser (`revise`) changed the graph at a wave's boundary: `version` counts from 1 (the
  // definition the run started with), `definition` is the one the run goes on with.
  | {
      type: 'pipeline.revised'
      version: number
      definition: PipelineDefinition
      reason?: string
    }
  // `visit` is the visit of the SOURCE node whose output decided the edge.
  | {
      type: 'pipeline.edge'
      from: string
      to: string
      edgeId: string
      visit: number
      fired: boolean
    }
  | { type: 'pipeline.finished'; stoppedBy?: PipelineStop; runs: number }

// A node's own event, as the runner forwards it.
export type PipelineNodeEvent<E> = E & { nodeId: string; visit: number }

export type PipelineTraceEntry =
  | {
      type: 'node'
      nodeId: string
      visit: number
      wave: number
      from: string[]
      text: string
      route?: string
      reason?: string
      usage?: PipelineUsage
      failed?: string
    }
  | { type: 'edge'; from: string; to: string; edgeId: string; visit: number; fired: boolean }
  // An activation a cap refused, or a revision removed: the node did not run.
  | {
      type: 'dropped'
      nodeId: string
      from: string[]
      reason: 'maxRuns' | 'maxNodeVisits' | 'removed'
    }
  // A revision applied at the boundary before `wave` (`revise`).
  | { type: 'revised'; version: number; wave: number; reason?: string }

export interface PipelineResult {
  // The output of the last terminal node to finish; several of the same wave are joined under
  // their names.
  text: string
  outputs: Record<string, { visit: number; text: string; route?: string; reason?: string }[]>
  // Node runs, edge decisions and dropped activations, in order.
  trace: PipelineTraceEntry[]
  usage: PipelineUsage
  stoppedBy?: PipelineStop
  // Node runs started.
  runs: number
}

export interface PipelineIssue {
  code: string
  message: string
  nodeId?: string
  edgeId?: string
  // Position in `edges`.
  edgeIndex?: number
}

export interface PipelineValidation {
  ok: boolean
  errors: PipelineIssue[]
  warnings: PipelineIssue[]
}

export class PipelineValidationError extends Error {
  errors: PipelineIssue[]
  constructor(errors: PipelineIssue[]) {
    super(`Invalid pipeline: ${errors.map((e) => e.message).join('; ')}`)
    this.name = 'PipelineValidationError'
    this.errors = errors
  }
}

export class PipelineNodeError extends Error {
  nodeId: string
  visit: number
  constructor(nodeId: string, visit: number, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    super(`Pipeline node "${nodeId}" failed (visit ${visit}): ${reason}`, { cause })
    this.name = 'PipelineNodeError'
    this.nodeId = nodeId
    this.visit = visit
  }
}

// ── `matches`: a matcher that cannot backtrack ───────────────────────────────
//
// A definition may come from someone else, and a backtracking regex engine (the browser's, Node's)
// has no timeout: `(a+)+$` on thirty characters is enough to hang a tab. So a pattern is NOT run by
// RegExp. It is compiled to a small program and simulated over the input one character at a time,
// keeping the SET of positions the program can be in (a Pike VM): the work is bounded by
// (input length) x (program size), whatever the pattern. The price is a subset of the syntax: no
// backreferences and no lookaround (they are what needs backtracking), no \p{...}.

type Assertion = 'start' | 'end' | 'word' | 'not-word'

type Ast =
  | { t: 'char'; c: number }
  | { t: 'any' }
  // Flat pairs: lo, hi, lo, hi ...
  | { t: 'set'; r: number[]; neg: boolean }
  | { t: 'assert'; k: Assertion }
  | { t: 'cat'; items: Ast[] }
  | { t: 'alt'; items: Ast[] }
  | { t: 'rep'; item: Ast; min: number; max: number }

type Inst =
  | { op: 'char'; c: number }
  | { op: 'any' }
  | { op: 'set'; r: number[]; neg: boolean }
  | { op: 'assert'; k: Assertion }
  | { op: 'split'; x: number; y: number }
  | { op: 'jmp'; x: number }
  | { op: 'match' }

const cp = (s: string): number => s.codePointAt(0) as number

const DIGIT = [0x30, 0x39]
const WORD = [0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a]
const SPACE = [
  0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f,
  0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff,
]
const MAX_CODE_POINT = 0x10ffff
const MAX_REPEAT = 1000

const inRanges = (r: number[], c: number): boolean => {
  for (let i = 0; i < r.length; i += 2) {
    if (c >= r[i] && c <= r[i + 1]) return true
  }
  return false
}

// The ranges NOT covered by `r`.
const complement = (r: number[]): number[] => {
  const pairs: [number, number][] = []
  for (let i = 0; i < r.length; i += 2) pairs.push([r[i], r[i + 1]])
  pairs.sort((a, b) => a[0] - b[0])
  const out: number[] = []
  let next = 0
  for (const [lo, hi] of pairs) {
    if (lo > next) out.push(next, lo - 1)
    next = Math.max(next, hi + 1)
  }
  if (next <= MAX_CODE_POINT) out.push(next, MAX_CODE_POINT)
  return out
}

const isLineEnd = (c: number): boolean => c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029
const isWordChar = (c: number | undefined): boolean => c !== undefined && inRanges(WORD, c)
const isHex = (c: number | undefined): boolean =>
  c !== undefined && /^[0-9a-fA-F]$/.test(String.fromCodePoint(c))
const isDigit = (c: number | undefined): boolean => c !== undefined && c >= 0x30 && c <= 0x39

const parsePattern = (pattern: string): Ast => {
  const src = Array.from(pattern, cp)
  let i = 0
  const peek = (offset = 0): number | undefined => src[i + offset]
  const is = (ch: string, offset = 0): boolean => src[i + offset] === cp(ch)
  const fail = (message: string): never => {
    throw new Error(`${message} (at ${i})`)
  }

  const hex = (digits: number): number => {
    let value = 0
    for (let n = 0; n < digits; n++) {
      if (!isHex(peek())) fail('a bad hexadecimal escape')
      value = value * 16 + parseInt(String.fromCodePoint(src[i++]), 16)
    }
    return value
  }

  // After the backslash. A class shorthand comes back as ranges, anything else as one character.
  const escape = (inClass: boolean): { c: number } | { r: number[] } | { k: Assertion } => {
    const c = peek()
    if (c === undefined) return fail('a pattern cannot end with a backslash')
    i++
    const ch = String.fromCodePoint(c)
    switch (ch) {
      case 'd':
        return { r: DIGIT }
      case 'D':
        return { r: complement(DIGIT) }
      case 'w':
        return { r: WORD }
      case 'W':
        return { r: complement(WORD) }
      case 's':
        return { r: SPACE }
      case 'S':
        return { r: complement(SPACE) }
      case 'b':
        return inClass ? { c: 0x08 } : { k: 'word' }
      case 'B':
        return inClass ? fail('\\B is not allowed in a class') : { k: 'not-word' }
      case 'n':
        return { c: 0x0a }
      case 'r':
        return { c: 0x0d }
      case 't':
        return { c: 0x09 }
      case 'f':
        return { c: 0x0c }
      case 'v':
        return { c: 0x0b }
      case '0':
        return isDigit(peek()) ? fail('octal escapes are not supported') : { c: 0 }
      case 'x':
        return { c: hex(2) }
      case 'u': {
        if (!is('{')) return { c: hex(4) }
        i++
        let value = 0
        let digits = 0
        while (isHex(peek())) {
          value = value * 16 + parseInt(String.fromCodePoint(src[i++]), 16)
          digits++
          if (value > MAX_CODE_POINT) fail('a code point out of range')
        }
        if (!digits || !is('}')) fail('a bad \\u{...} escape')
        i++
        return { c: value }
      }
      case 'k':
        return fail('backreferences are not supported')
      case 'p':
      case 'P':
        return fail('\\p{...} is not supported')
      case 'c':
        return fail('\\c control escapes are not supported')
      default:
        if (isDigit(c)) return fail('backreferences are not supported')
        if (/^[a-zA-Z]$/.test(ch)) return fail(`unknown escape \\${ch}`)
        return { c }
    }
  }

  const klass = (): Ast => {
    const neg = is('^')
    if (neg) i++
    const r: number[] = []
    for (;;) {
      const c = peek()
      if (c === undefined) return fail('an unterminated class')
      if (is(']')) {
        i++
        break
      }
      i++
      let lo: number
      if (c === cp('\\')) {
        const e = escape(true)
        if ('r' in e) {
          r.push(...e.r)
          continue
        }
        lo = (e as { c: number }).c
      } else {
        lo = c
      }
      if (is('-') && peek(1) !== undefined && !is(']', 1)) {
        i++
        let hi = src[i++]
        if (hi === cp('\\')) {
          const e = escape(true)
          if (!('c' in e)) return fail('a bad range in a class')
          hi = e.c
        }
        if (hi < lo) fail('a range out of order in a class')
        r.push(lo, hi)
      } else {
        r.push(lo, lo)
      }
    }
    return { t: 'set', r, neg }
  }

  // `{n}`, `{n,}`, `{n,m}` at the cursor, or undefined when the brace is not a quantifier.
  const braces = (): { min: number; max: number } | undefined => {
    let j = i + 1
    const number = (): number | undefined => {
      const start = j
      while (isDigit(src[j])) j++
      return j > start ? Number(String.fromCodePoint(...src.slice(start, j))) : undefined
    }
    const min = number()
    if (min === undefined) return undefined
    let max: number | undefined = min
    if (src[j] === cp(',')) {
      j++
      max = number() ?? Infinity
    }
    if (src[j] !== cp('}')) return undefined
    i = j + 1
    if (max < min) fail('a quantifier out of order')
    if (min > MAX_REPEAT || (max !== Infinity && max > MAX_REPEAT)) {
      fail(`a repeat count above ${MAX_REPEAT}`)
    }
    return { min, max }
  }

  const atom = (): Ast => {
    const c = src[i++]
    switch (String.fromCodePoint(c)) {
      case '(': {
        if (is('?')) {
          if (is(':', 1)) {
            i += 2
          } else if (is('<', 1) && !is('=', 2) && !is('!', 2)) {
            // A named group: the name is dropped, nothing is captured.
            while (peek() !== undefined && !is('>')) i++
            if (peek() === undefined) fail('an unterminated group name')
            i++
          } else {
            fail('lookaround is not supported')
          }
        }
        const inner = alternation()
        if (!is(')')) fail('an unterminated group')
        i++
        return inner
      }
      case '[':
        return klass()
      case '.':
        return { t: 'any' }
      case '^':
        return { t: 'assert', k: 'start' }
      case '$':
        return { t: 'assert', k: 'end' }
      case '\\': {
        const e = escape(false)
        if ('k' in e) return { t: 'assert', k: e.k }
        return 'r' in e ? { t: 'set', r: e.r, neg: false } : { t: 'char', c: e.c }
      }
      case '*':
      case '+':
      case '?':
        return fail('nothing to repeat')
      case '{':
        i--
        if (braces()) fail('nothing to repeat')
        i++
        return { t: 'char', c }
      default:
        return { t: 'char', c }
    }
  }

  const repetition = (): Ast => {
    let item = atom()
    for (;;) {
      let q: { min: number; max: number } | undefined
      if (is('*')) q = { min: 0, max: Infinity }
      else if (is('+')) q = { min: 1, max: Infinity }
      else if (is('?')) q = { min: 0, max: 1 }
      if (q) i++
      else if (is('{')) q = braces()
      if (!q) return item
      if (item.t === 'assert') fail('nothing to repeat')
      // Lazy (`*?`): the same answer for a yes/no test.
      if (is('?')) i++
      item = { t: 'rep', item, min: q.min, max: q.max }
    }
  }

  const sequence = (): Ast => {
    const items: Ast[] = []
    while (peek() !== undefined && !is('|') && !is(')')) items.push(repetition())
    return items.length === 1 ? items[0] : { t: 'cat', items }
  }

  function alternation(): Ast {
    const items = [sequence()]
    while (is('|')) {
      i++
      items.push(sequence())
    }
    return items.length === 1 ? items[0] : { t: 'alt', items }
  }

  const ast = alternation()
  if (i < src.length) fail('an unmatched )')
  return ast
}

const compileAst = (ast: Ast): Inst[] => {
  const prog: Inst[] = []
  const push = (inst: Inst): number => {
    if (prog.length >= PIPELINE_LIMITS.maxPatternProgram) {
      throw new Error(
        `the pattern is too complex (more than ${PIPELINE_LIMITS.maxPatternProgram} steps once its repeats are unrolled)`,
      )
    }
    prog.push(inst)
    return prog.length - 1
  }
  const emit = (node: Ast): void => {
    switch (node.t) {
      case 'char':
        push({ op: 'char', c: node.c })
        return
      case 'any':
        push({ op: 'any' })
        return
      case 'set':
        push({ op: 'set', r: node.r, neg: node.neg })
        return
      case 'assert':
        push({ op: 'assert', k: node.k })
        return
      case 'cat':
        for (const item of node.items) emit(item)
        return
      case 'alt': {
        const exits: Extract<Inst, { op: 'jmp' }>[] = []
        node.items.forEach((item, index) => {
          if (index === node.items.length - 1) {
            emit(item)
            return
          }
          const split: Inst = { op: 'split', x: 0, y: 0 }
          split.x = push(split) + 1
          emit(item)
          const exit: Extract<Inst, { op: 'jmp' }> = { op: 'jmp', x: 0 }
          push(exit)
          exits.push(exit)
          split.y = prog.length
        })
        for (const exit of exits) exit.x = prog.length
        return
      }
      case 'rep': {
        for (let n = 0; n < node.min; n++) emit(node.item)
        if (node.max === Infinity) {
          const split: Inst = { op: 'split', x: 0, y: 0 }
          const at = push(split)
          split.x = at + 1
          emit(node.item)
          push({ op: 'jmp', x: at })
          split.y = prog.length
          return
        }
        const skips: Extract<Inst, { op: 'split' }>[] = []
        for (let n = node.min; n < node.max; n++) {
          const split: Extract<Inst, { op: 'split' }> = { op: 'split', x: 0, y: 0 }
          split.x = push(split) + 1
          skips.push(split)
          emit(node.item)
        }
        for (const split of skips) split.y = prog.length
        return
      }
    }
  }
  emit(ast)
  push({ op: 'match' })
  return prog
}

const ALLOWED_FLAGS = 'imsu'

// A compiled `matches` condition: does the pattern occur anywhere in the text?
type Matcher = (text: string) => boolean

// Throws an Error that says what is wrong with the pattern or the flags.
const compileMatcher = (pattern: string, flags = ''): Matcher => {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    throw new Error('the pattern is empty')
  }
  if (pattern.length > PIPELINE_LIMITS.maxPatternLength) {
    throw new Error(`the pattern is longer than ${PIPELINE_LIMITS.maxPatternLength} characters`)
  }
  if (typeof flags !== 'string') throw new Error('flags must be a string')
  for (const flag of flags) {
    if (!ALLOWED_FLAGS.includes(flag)) {
      throw new Error(`flag "${flag}" is not allowed (allowed: ${ALLOWED_FLAGS})`)
    }
  }
  if (new Set(flags).size !== flags.length) throw new Error('a flag is repeated')
  // The subset must also be a regular expression as JavaScript reads it. Compiling is linear;
  // the RegExp is never executed.
  try {
    new RegExp(pattern, flags)
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err))
  }
  const prog = compileAst(parsePattern(pattern))
  const ignoreCase = flags.includes('i')
  const multiline = flags.includes('m')
  const dotAll = flags.includes('s')
  // A case mapping that is not one character for one character (ß → SS) is no mapping.
  const single = (c: number, mapped: string): number =>
    mapped.length === String.fromCodePoint(cp(mapped)).length ? cp(mapped) : c
  const lower = (c: number): number => single(c, String.fromCodePoint(c).toLowerCase())
  const upper = (c: number): number => single(c, String.fromCodePoint(c).toUpperCase())

  return (text: string): boolean => {
    const input = Array.from(text.slice(0, PIPELINE_LIMITS.conditionInputChars), cp)
    const n = input.length
    // mark[pc] === generation: this program position is already on the list for this character.
    const mark = new Int32Array(prog.length)
    let generation = 0
    let matched = false
    const stack: number[] = []

    const holds = (k: Assertion, pos: number): boolean => {
      switch (k) {
        case 'start':
          return pos === 0 || (multiline && isLineEnd(input[pos - 1]))
        case 'end':
          return pos === n || (multiline && isLineEnd(input[pos]))
        case 'word':
          return isWordChar(input[pos - 1]) !== isWordChar(input[pos])
        case 'not-word':
          return isWordChar(input[pos - 1]) === isWordChar(input[pos])
      }
    }

    // Follow the jumps from `start` and list every position that waits for a character.
    const add = (list: number[], start: number, pos: number): void => {
      stack.push(start)
      while (stack.length) {
        const pc = stack.pop() as number
        if (mark[pc] === generation) continue
        mark[pc] = generation
        const inst = prog[pc]
        switch (inst.op) {
          case 'jmp':
            stack.push(inst.x)
            break
          case 'split':
            stack.push(inst.y, inst.x)
            break
          case 'assert':
            if (holds(inst.k, pos)) stack.push(pc + 1)
            break
          case 'match':
            matched = true
            break
          default:
            list.push(pc)
        }
      }
    }

    let current: number[] = []
    let next: number[] = []
    generation++
    add(current, 0, 0)
    for (let pos = 0; pos < n && !matched; pos++) {
      const c = input[pos]
      const lo = ignoreCase ? lower(c) : c
      const up = ignoreCase ? upper(c) : c
      generation++
      for (const pc of current) {
        const inst = prog[pc]
        let ok = false
        if (inst.op === 'char') {
          ok =
            inst.c === c || (ignoreCase && (inst.c === lo || inst.c === up || lower(inst.c) === lo))
        } else if (inst.op === 'any') {
          ok = dotAll || !isLineEnd(c)
        } else if (inst.op === 'set') {
          const inside =
            inRanges(inst.r, c) || (ignoreCase && (inRanges(inst.r, lo) || inRanges(inst.r, up)))
          ok = inside !== inst.neg
        }
        if (ok) add(next, pc + 1, pos + 1)
      }
      // A match may start at any character.
      add(next, 0, pos + 1)
      current = next
      next = []
    }
    return matched
  }
}

// ── Conditions ───────────────────────────────────────────────────────────────

const CONDITION_KINDS = ['always', 'contains', 'matches', 'route', 'otherwise']

// Does a condition hold for a node's output? `otherwise` is not decided here: it depends on the
// node's other edges, and answers false. Throws on an invalid pattern - validate first.
export const testPipelineCondition = (
  when: PipelineCondition | undefined,
  output: { text: string; route?: string },
  matcher?: (text: string) => boolean,
): boolean => {
  if (!when || when.kind === 'always') return true
  switch (when.kind) {
    case 'contains': {
      const text = output.text.slice(0, PIPELINE_LIMITS.conditionInputChars)
      return when.caseSensitive
        ? text.includes(when.text)
        : text.toLowerCase().includes(when.text.toLowerCase())
    }
    case 'matches':
      return (matcher ?? compileMatcher(when.pattern, when.flags))(output.text)
    case 'route':
      return output.route !== undefined && output.route === when.label
    default:
      return false
  }
}

// ── Validation ───────────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isId = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

// The id of an edge: its own, or `e<position>` when it has none.
const edgeIdOf = (edge: unknown, index: number): string =>
  isRecord(edge) && isId(edge.id) ? edge.id : `e${index}`

const edgeRef = (edge: unknown, index: number): { edgeId: string; edgeIndex: number } => ({
  edgeId: edgeIdOf(edge, index),
  edgeIndex: index,
})

// A copy of a definition in which every edge has an id (`e0`, `e1`, ... for the ones that had
// none), so an event or an editor can always name an edge. Editing the original afterwards
// changes nothing in the copy.
export const normalizePipeline = (definition: PipelineDefinition): PipelineDefinition => {
  const def = JSON.parse(JSON.stringify(definition)) as PipelineDefinition
  if (isRecord(def) && Array.isArray(def.edges)) {
    def.edges.forEach((edge, index) => {
      if (isRecord(edge)) edge.id = edgeIdOf(edge, index)
    })
  }
  return def
}

const inRange = (v: unknown, max: number): boolean =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max

// Check a definition. Pure: nothing is run, and a pattern is compiled but never executed.
export const validatePipeline = (definition: PipelineDefinition): PipelineValidation => {
  const errors: PipelineIssue[] = []
  const warnings: PipelineIssue[] = []
  const error = (code: string, message: string, at: Partial<PipelineIssue> = {}): void => {
    errors.push({ code, message, ...at })
  }
  const done = (): PipelineValidation => ({ ok: errors.length === 0, errors, warnings })

  const def = definition as unknown
  if (!isRecord(def)) {
    error('definition', 'a pipeline definition must be an object')
    return done()
  }
  if (def.version !== 1) {
    error('version', `unsupported pipeline version ${JSON.stringify(def.version)} (expected 1)`)
  }
  const nodes = Array.isArray(def.nodes) ? (def.nodes as unknown[]) : undefined
  const edges = Array.isArray(def.edges) ? (def.edges as unknown[]) : undefined
  if (!nodes || nodes.length === 0) error('nodes', 'a pipeline needs at least one node')
  if (!edges) error('edges', '`edges` must be an array')
  if (nodes && nodes.length > PIPELINE_LIMITS.maxNodes) {
    error('nodes', `more than ${PIPELINE_LIMITS.maxNodes} nodes`)
  }
  if (edges && edges.length > PIPELINE_LIMITS.maxEdges) {
    error('edges', `more than ${PIPELINE_LIMITS.maxEdges} edges`)
  }

  const ids = new Set<string>()
  const routesOf = new Map<string, string[]>()
  for (const [index, node] of (nodes ?? []).entries()) {
    if (!isRecord(node) || !isId(node.id)) {
      error('node.id', `node #${index + 1} has no id`)
      continue
    }
    const nodeId = node.id
    if (ids.has(nodeId)) {
      error('node.duplicate', `duplicate node id "${nodeId}"`, { nodeId })
      continue
    }
    ids.add(nodeId)
    if (node.join !== undefined && node.join !== 'all' && node.join !== 'any') {
      error('node.join', `node "${nodeId}": join must be "all" or "any"`, { nodeId })
    }
    const labels: string[] = []
    if (node.routes !== undefined) {
      if (!Array.isArray(node.routes) || node.routes.length > PIPELINE_LIMITS.maxRoutes) {
        error(
          'node.routes',
          `node "${nodeId}": routes must be a list of at most ${PIPELINE_LIMITS.maxRoutes}`,
          { nodeId },
        )
      } else {
        for (const route of node.routes as unknown[]) {
          if (!isRecord(route) || !isId(route.label)) {
            error('node.routes', `node "${nodeId}": a route has no label`, { nodeId })
          } else if (labels.includes(route.label)) {
            error('node.routes', `node "${nodeId}": duplicate route "${route.label}"`, { nodeId })
          } else {
            labels.push(route.label)
          }
        }
      }
    }
    routesOf.set(nodeId, labels)
  }

  if (!isId(def.entry)) {
    error('entry', 'the pipeline has no entry node')
  } else if (!ids.has(def.entry)) {
    error('entry', `the entry node "${def.entry}" does not exist`)
  }

  const out = new Map<string, string[]>()
  const edgeIds = new Set<string>()
  const otherwise = new Set<string>()
  const routed = new Set<string>()
  for (const [index, edge] of (edges ?? []).entries()) {
    const at = edgeRef(edge, index)
    const label = `edge "${at.edgeId}"`
    if (!isRecord(edge)) {
      error('edge', `${label} is not an object`, at)
      continue
    }
    // Given ids and the ones handed out (`e<position>`) share one namespace.
    if (edge.id !== undefined && !isId(edge.id)) error('edge.id', `${label} has an empty id`, at)
    if (edgeIds.has(at.edgeId)) error('edge.duplicate', `duplicate edge id "${at.edgeId}"`, at)
    edgeIds.add(at.edgeId)
    const from = edge.from
    const to = edge.to
    const fromOk = isId(from) && ids.has(from)
    const toOk = isId(to) && ids.has(to)
    if (!fromOk)
      error('edge.from', `${label} starts at an unknown node ${JSON.stringify(from)}`, at)
    if (!toOk) error('edge.to', `${label} leads to an unknown node ${JSON.stringify(to)}`, at)
    if (fromOk && toOk) out.set(from, [...(out.get(from) ?? []), to])

    const when = edge.when
    if (when === undefined) continue
    if (!isRecord(when) || !CONDITION_KINDS.includes(when.kind as string)) {
      error('edge.when', `${label} has an unknown condition`, at)
      continue
    }
    switch (when.kind) {
      case 'contains':
        if (typeof when.text !== 'string' || when.text.length === 0) {
          error('edge.when', `${label}: "contains" needs a text`, at)
        }
        break
      case 'matches':
        try {
          compileMatcher(when.pattern as string, (when.flags ?? '') as string)
        } catch (err) {
          error('edge.pattern', `${label}: ${(err as Error).message}`, at)
        }
        break
      case 'route':
        if (fromOk) routed.add(from)
        if (!isId(when.label)) {
          error('edge.route', `${label}: "route" needs a label`, at)
        } else if (fromOk && !(routesOf.get(from) ?? []).includes(when.label)) {
          error(
            'edge.route',
            `${label}: node "${from}" has no route "${when.label}"`,
            fromOk ? { ...at, nodeId: from } : at,
          )
        }
        break
      case 'otherwise':
        if (fromOk) {
          if (otherwise.has(from)) {
            error('edge.otherwise', `node "${from}" has more than one "otherwise" edge`, {
              ...at,
              nodeId: from,
            })
          }
          otherwise.add(from)
        }
        break
    }
  }

  if (def.limits !== undefined) {
    if (!isRecord(def.limits)) {
      error('limits', '`limits` must be an object')
    } else {
      const { maxNodeVisits, maxRuns, onLimit } = def.limits
      if (
        maxNodeVisits !== undefined &&
        !inRange(maxNodeVisits, PIPELINE_LIMITS.maxNodeVisitsCeiling)
      ) {
        error(
          'limits',
          `limits.maxNodeVisits must be a whole number from 1 to ${PIPELINE_LIMITS.maxNodeVisitsCeiling}`,
        )
      }
      if (maxRuns !== undefined && !inRange(maxRuns, PIPELINE_LIMITS.maxRunsCeiling)) {
        error(
          'limits',
          `limits.maxRuns must be a whole number from 1 to ${PIPELINE_LIMITS.maxRunsCeiling}`,
        )
      }
      if (onLimit !== undefined && onLimit !== 'continue' && onLimit !== 'stop') {
        error('limits', 'limits.onLimit must be "continue" or "stop"')
      }
    }
  }

  // Warnings describe a graph that is at least well-formed.
  if (errors.length > 0 || !isId(def.entry)) return done()

  const reached = new Set<string>([def.entry])
  const queue = [def.entry]
  while (queue.length) {
    for (const to of out.get(queue.pop() as string) ?? []) {
      if (!reached.has(to)) {
        reached.add(to)
        queue.push(to)
      }
    }
  }
  for (const nodeId of ids) {
    if (!reached.has(nodeId)) {
      warnings.push({
        code: 'unreachable',
        message: `node "${nodeId}" cannot be reached from the entry node`,
        nodeId,
      })
    }
    if ((routesOf.get(nodeId) ?? []).length > 0 && !routed.has(nodeId)) {
      warnings.push({
        code: 'routes.unused',
        message: `node "${nodeId}" has routes but no edge with a "route" condition`,
        nodeId,
      })
    }
  }

  // A cycle is allowed (the caps bound it); say so once, naming one.
  const state = new Map<string, 'open' | 'closed'>()
  const path: string[] = []
  const findCycle = (nodeId: string): string[] | undefined => {
    state.set(nodeId, 'open')
    path.push(nodeId)
    for (const to of out.get(nodeId) ?? []) {
      if (state.get(to) === 'open') return [...path.slice(path.indexOf(to)), to]
      if (!state.has(to)) {
        const found = findCycle(to)
        if (found) return found
      }
    }
    path.pop()
    state.set(nodeId, 'closed')
    return undefined
  }
  const cycle = findCycle(def.entry)
  if (cycle) {
    warnings.push({
      code: 'cycle',
      message: `the pipeline has a loop (${cycle.join(' → ')}); limits.maxNodeVisits and limits.maxRuns bound it`,
      nodeId: cycle[0],
    })
  }
  return done()
}

// ── What a node is told, and how it picks a route ────────────────────────────

const titleOf = (source: { nodeId: string; name?: string }): string => source.name || source.nodeId

// The node's input as the plain text its agent reads: the request, then each predecessor's output
// under its name.
export const renderPipelineNodeInput = (input: PipelineNodeInput): string => {
  const limits = renderPipelineVisitLimits(input)
  if (input.from.length === 0 && input.visit <= 1 && !limits) return input.request
  const parts = [`Request:\n${input.request}`]
  for (const source of input.from) {
    parts.push(`Output of "${titleOf(source)}":\n${source.text}`)
  }
  if (limits) parts.push(limits)
  return parts.join('\n\n')
}

// Where a visit stands against the run's limits, in words the node and its route call both read:
// which visit this is (and whether it is the last one), and which of its routes are closed. Empty
// on a first visit with every route open.
export const renderPipelineVisitLimits = (
  input: Pick<PipelineNodeInput, 'visit' | 'maxVisits' | 'closedRoutes'>,
): string => {
  const lines: string[] = []
  if (input.visit > 1) {
    const max = input.maxVisits
    lines.push(
      max === undefined
        ? `(This is visit ${input.visit} of this step.)`
        : input.visit >= max
          ? `(This is visit ${input.visit} of this step, of at most ${max}: its LAST visit in this run.)`
          : `(This is visit ${input.visit} of this step, of at most ${max}.)`,
    )
  }
  const closed = (input.closedRoutes ?? []).filter((r) => r && typeof r.label === 'string')
  if (closed.length) {
    lines.push(
      `(Closed routes - where they lead has used all its visits, so taking one stops that way at the limit and the steps after it do not run: ${closed
        .map((r) => `"${r.label}"${r.to.length ? ` (to ${r.to.join(', ')})` : ''}`)
        .join('; ')}.)`,
    )
  }
  return lines.join('\n')
}

// The check after a node answered (`checkNode` of createPipeline): what the host found the answer
// lacks - a file the node had to write that is not there, say. At most this many problems, each
// one line of at most this many characters, are kept.
export const PIPELINE_CHECK_LIMITS = { maxProblems: 20, maxProblemChars: 500 } as const

// The problems a `checkNode` returned, made safe to put in a prompt: strings only, one line each,
// trimmed, clipped, empty ones dropped, at most `maxProblems`.
export const normalizePipelineProblems = (problems: unknown): string[] => {
  if (!Array.isArray(problems)) return []
  const out: string[] = []
  for (const p of problems) {
    if (typeof p !== 'string') continue
    const line = p.replace(/\s+/g, ' ').trim().slice(0, PIPELINE_CHECK_LIMITS.maxProblemChars)
    if (line) out.push(line)
    if (out.length >= PIPELINE_CHECK_LIMITS.maxProblems) break
  }
  return out
}

// The request of a node's visit asked again after the check found problems: the same input, then
// what is still not done - a fact the host checked, which wins over what the earlier answer said.
export const renderPipelineCheckRequest = (request: string, problems: string[]): string =>
  `${request}\n\nYour previous answer to this step was CHECKED, and the work is not done - whatever that answer said:\n${problems
    .map((p) => `- ${p}`)
    .join(
      '\n',
    )}\nDo exactly this work now with your tools (a long file in several smaller writes), check that it is really there, then answer again.`

// The answer of a visit that is still not done after its last check: the problems follow it, so the
// route call and the next step see the facts and not only the claim.
export const withPipelineCheckNote = (text: string, problems: string[]): string =>
  problems.length
    ? `${text}\n\n[Checked after this step - NOT done, whatever is said above:\n${problems
        .map((p) => `- ${p}`)
        .join('\n')}]`
    : text

export const PIPELINE_ROUTER_SYSTEM =
  'You are the Router of one step in a pipeline of agents. The step has answered. Pick the ONE ' +
  'route label that fits its answer, from the list you are given. You read the decision, you do ' +
  'not judge the work again: when the answer states its decision with one of the labels (a ' +
  'closing "Verdict: <label>", say), that label is the route, even where findings it lists as ' +
  "notes would fit another route's description; the descriptions decide only when the answer " +
  'names no label. Answer with a label exactly as it is written in the list, and nothing else. ' +
  'Where the answer has a `reason` field, say in it, in one short sentence, what in the ' +
  "step's answer decided the route."

// Enough of a long answer to judge it by: verdicts tend to sit at the end.
const ROUTER_HEAD_CHARS = 2000
const ROUTER_TAIL_CHARS = 6000

// The prompt of the small call that picks a route.
export const renderPipelineRoutePrompt = (
  node: PipelineNode,
  text: string,
  // The visit the answer comes from (`PipelineNodeInput`): its role may say what to do on its last
  // visit, or when a route is closed - the route call is told the same facts as the step was.
  input?: Pick<PipelineNodeInput, 'visit' | 'maxVisits' | 'closedRoutes'>,
): string => {
  const routes = (node.routes ?? [])
    .map((r) => `- ${r.label}${r.description ? `: ${r.description}` : ''}`)
    .join('\n')
  const answer =
    text.length > ROUTER_HEAD_CHARS + ROUTER_TAIL_CHARS
      ? `${text.slice(0, ROUTER_HEAD_CHARS)}\n[...]\n${text.slice(-ROUTER_TAIL_CHARS)}`
      : text
  return [
    `Step: ${titleOf({ nodeId: node.id, name: node.name })}`,
    node.instructions ? `Its role:\n${node.instructions}` : '',
    `Routes:\n${routes}`,
    input ? renderPipelineVisitLimits(input) : '',
    `The step's answer:\n${answer}`,
    'Which route? Answer with one label from the list.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

// The label a router's answer names, or undefined: an answer that is not one of the node's labels
// is no route. Takes the structured `{ route }`, a bare label, or JSON text carrying one.
export const matchPipelineRoute = (node: PipelineNode, answer: unknown): string | undefined => {
  const labels = (node.routes ?? []).map((r) => r.label)
  let value: unknown = answer
  if (typeof value === 'string') {
    const text = value.trim()
    if (text.startsWith('{')) {
      try {
        value = JSON.parse(text)
      } catch {
        value = text
      }
    } else {
      value = text
    }
  }
  if (isRecord(value)) value = value.route
  if (typeof value !== 'string') return undefined
  const wanted = value
    .trim()
    .replace(/^["'`]+|(?<!["'`.])["'`.]+$/g, '')
    .toLowerCase()
  return labels.find((label) => label.toLowerCase() === wanted)
}

// The reason a router's structured answer gives for its route (`{ route, reason }`, or JSON text
// carrying one), cleaned to one line and cut at PIPELINE_LIMITS.maxRouteReasonChars; undefined
// when it gives none.
export const pipelineRouteReason = (answer: unknown): string | undefined => {
  let value: unknown = answer
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text.startsWith('{')) return undefined
    try {
      value = JSON.parse(text)
    } catch {
      return undefined
    }
  }
  if (!isRecord(value) || typeof value.reason !== 'string') return undefined
  const reason = value.reason.replace(/\s+/g, ' ').trim()
  return reason ? reason.slice(0, PIPELINE_LIMITS.maxRouteReasonChars) : undefined
}

// ── The scheduler ────────────────────────────────────────────────────────────

interface PlannedEdge {
  edge: PipelineEdge
  matcher?: Matcher
}

// A validated definition, ready to run. It holds maps and functions, not JSON: prepare it where it
// runs (preparePipeline is pure, so preparing the same definition twice gives the same plan).
export interface PipelinePlan {
  // The normalised copy (every edge has an id).
  definition: PipelineDefinition
  nodes: Map<string, PipelineNode>
  outgoing: Map<string, PlannedEdge[]>
  // The definition's limits, or the defaults.
  maxNodeVisits: number
  maxRuns: number
  // What a cap does to the run.
  onLimit: PipelineLimitAction
  // Can `from` reach `to` along the edges (conditions aside)?
  reaches: (from: string, to: string) => boolean
}

// Validate and compile a definition. Throws PipelineValidationError. The definition is copied
// (normalizePipeline): editing the original afterwards does not change the plan.
export const preparePipeline = (definition: PipelineDefinition): PipelinePlan => {
  const { errors } = validatePipeline(definition)
  if (errors.length > 0) throw new PipelineValidationError(errors)
  const def = normalizePipeline(definition)
  const nodes = new Map(def.nodes.map((n) => [n.id, n]))
  const outgoing = new Map<string, PlannedEdge[]>(def.nodes.map((n) => [n.id, []]))
  for (const edge of def.edges) {
    const planned: PlannedEdge = { edge }
    if (edge.when?.kind === 'matches') {
      planned.matcher = compileMatcher(edge.when.pattern, edge.when.flags)
    }
    outgoing.get(edge.from)?.push(planned)
  }
  const closure = new Map<string, Set<string>>()
  const descendants = (from: string): Set<string> => {
    let seen = closure.get(from)
    if (!seen) {
      seen = new Set<string>()
      const queue = [from]
      while (queue.length) {
        for (const { edge } of outgoing.get(queue.pop() as string) ?? []) {
          if (!seen.has(edge.to)) {
            seen.add(edge.to)
            queue.push(edge.to)
          }
        }
      }
      closure.set(from, seen)
    }
    return seen
  }
  return {
    definition: def,
    nodes,
    outgoing,
    maxNodeVisits: def.limits?.maxNodeVisits ?? PIPELINE_LIMITS.maxNodeVisits,
    maxRuns: def.limits?.maxRuns ?? PIPELINE_LIMITS.maxRuns,
    onLimit: def.limits?.onLimit ?? 'continue',
    reaches: (from, to) => descendants(from).has(to),
  }
}

// What `from` reaches in ONE pass of every loop: along the edges, but never along a loop's way
// back - an edge whose target every path from the entry to its source passes through (the target
// dominates the source: it is the loop's head). A cycle with more than one way in has no head, so
// no such edge, and stays a cycle. It depends on the graph, not on the order of `edges`.
const passReach = (plan: PipelinePlan): ((from: string, to: string) => boolean) => {
  const entry = plan.definition.entry
  // The nodes the entry reaches, and each one's predecessors among them.
  const order = [entry]
  const preds = new Map<string, string[]>([[entry, []]])
  for (let i = 0; i < order.length; i++) {
    for (const { edge } of plan.outgoing.get(order[i]) ?? []) {
      if (!preds.has(edge.to)) {
        preds.set(edge.to, [])
        order.push(edge.to)
      }
      ;(preds.get(edge.to) as string[]).push(order[i])
    }
  }
  // The dominators: the entry's are itself; a node's are itself and what all its predecessors'
  // have in common. Iterated until nothing changes (the sets only shrink).
  const dom = new Map<string, Set<string>>()
  for (const nodeId of order) dom.set(nodeId, new Set(nodeId === entry ? [entry] : order))
  for (let changed = true; changed;) {
    changed = false
    for (const nodeId of order) {
      if (nodeId === entry) continue
      const [first, ...rest] = (preds.get(nodeId) as string[]).map((p) => dom.get(p) as Set<string>)
      const next = new Set([nodeId])
      for (const d of first) if (rest.every((set) => set.has(d))) next.add(d)
      if (next.size < (dom.get(nodeId) as Set<string>).size) {
        dom.set(nodeId, next)
        changed = true
      }
    }
  }
  const closure = new Map<string, Set<string>>()
  return (from, to) => {
    let seen = closure.get(from)
    if (!seen) {
      const found = new Set<string>()
      const queue = [from]
      while (queue.length) {
        const at = queue.pop() as string
        for (const { edge } of plan.outgoing.get(at) ?? []) {
          // A loop's way back: the next pass, not this one.
          if (dom.get(at)?.has(edge.to) || found.has(edge.to)) continue
          found.add(edge.to)
          queue.push(edge.to)
        }
      }
      closure.set(from, (seen = found))
    }
    return seen.has(to)
  }
}

// What an aborted run does: 'reject' with an AbortError, or 'resolve' with what it has and
// `stoppedBy: 'aborted'`. Each package's createPipeline follows its own agent.
export type PipelineAbortBehaviour = 'reject' | 'resolve'

export interface PipelineGraphRunOptions<E = never> {
  // The request: every node's `input.request`.
  input: string
  // Read through `aborted` and `addEventListener` / `removeEventListener('abort')` only.
  signal?: AbortSignal
  // The pipeline.* events, and the nodes' own (`ctx.emit`) with `nodeId` and `visit` added. A
  // handler that throws does not break the run.
  onEvent?: (event: PipelineEvent | PipelineNodeEvent<E>) => void
  // Default 'reject'.
  onAbort?: PipelineAbortBehaviour
  // Start at another node than the entry (run again from a node): it gets `from` as the outputs
  // that activated it, and the run goes on from there by the same rules. Default: the entry,
  // with nothing.
  start?: PipelineStart
  // Asked at every wave's boundary - the wave has settled, its edges are decided, nothing is in
  // flight, the next has not started (and once more when nothing is left to run) - with a
  // read-only view of the run. Resolves with nothing (go on as it is) or a revision: a new
  // definition, activations of nodes from visits that already finished (`enqueue`), or `finish`
  // (nothing more starts). Its answer is one more INPUT of the run, applied in the order it comes:
  // the same answers of the runner and the reviser give the same run. Without it a visit's
  // `failed` fails the run; with it, a wave with a failed visit asks it, and no revision then fails
  // the run as a throw does. A reviser that throws fails the run.
  revise?: PipelineReviser
}

// What the reviser sees at a boundary. Copies: nothing it changes reaches the run.
export interface PipelineRevisionView {
  // 1 for the definition the run started with, one more per applied revision.
  version: number
  definition: PipelineDefinition
  // The wave about to start (0 = before the first).
  wave: number
  // Visits so far, per node.
  visits: Record<string, number>
  runs: number
  // Activated nodes that have not started, and the nodes whose outputs activated them.
  pending: { nodeId: string; from: string[] }[]
  // The visits of the wave that just settled that failed (`PipelineNodeOutput.failed`).
  failed: { nodeId: string; visit: number; error: string }[]
  trace: PipelineTraceEntry[]
}

export interface PipelineRevision {
  // The graph from here on. Its nodes' visit counts carry over; an activation of a node it no
  // longer has is dropped (`reason: 'removed'`).
  definition?: PipelineDefinition
  // Activate `nodeId` with the LAST outputs of nodes that already ran (`from`): an edge added from
  // a finished node fires only through this.
  enqueue?: { nodeId: string; from: string[] }[]
  // Nothing more starts: every pending activation is dropped (`reason: 'removed'`).
  finish?: boolean
  reason?: string
}

export type PipelineReviser = (
  view: PipelineRevisionView,
) => PipelineRevision | undefined | void | Promise<PipelineRevision | undefined | void>

// Where a run starts when not at the entry, and what that node is handed.
export interface PipelineStart {
  nodeId: string
  from?: PipelineNodeSource[]
}

// One finished visit, and how many of the activations it fired are still alive.
interface VisitRecord {
  nodeId: string
  name?: string
  text: string
  wave: number
  live: number
}

interface Activation {
  source: PipelineNodeSource
  record: VisitRecord
}

// The error an aborted run rejects with: a DOMException named AbortError, as the platform's own
// APIs throw. A runtime without DOMException gets an Error with the same name and message.
const abortError = (): Error => {
  if (typeof DOMException === 'function') return new DOMException('Aborted', 'AbortError')
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

// How a run stops the visits still in flight (their `ctx.signal`).
interface Stopper {
  signal: AbortSignal
  abort: () => void
}

type AbortListener =
  ((event: { type: 'abort' }) => void) | { handleEvent: (event: { type: 'abort' }) => void }

// An AbortController where the runtime has one. Without it, a stand-in with the part of
// AbortSignal a runner reads: `aborted`, `reason`, `onabort`, `throwIfAborted()` and
// `addEventListener` / `removeEventListener` for 'abort' (a listener added twice runs once; the
// signal aborts once, so `once` changes nothing). A listener that throws does not stop the others,
// nor the run.
const createStopper = (): Stopper => {
  if (typeof AbortController === 'function') {
    const controller = new AbortController()
    return { signal: controller.signal, abort: () => controller.abort() }
  }
  const listeners: AbortListener[] = []
  const signal = {
    aborted: false,
    reason: undefined as unknown,
    onabort: null as ((event: { type: 'abort' }) => void) | null,
    addEventListener(type: string, listener: AbortListener | null): void {
      if (type === 'abort' && listener && !listeners.includes(listener)) listeners.push(listener)
    },
    removeEventListener(type: string, listener: AbortListener | null): void {
      const index = listener ? listeners.indexOf(listener) : -1
      if (type === 'abort' && index >= 0) listeners.splice(index, 1)
    },
    throwIfAborted(): void {
      if (signal.aborted) throw signal.reason
    },
  }
  const abort = (): void => {
    if (signal.aborted) return
    signal.aborted = true
    signal.reason = abortError()
    const event = { type: 'abort' as const, target: signal }
    const call = (fn: (event: { type: 'abort' }) => void, thisArg: unknown): void => {
      try {
        fn.call(thisArg, event)
      } catch {
        // As a DOM listener's error: reported nowhere here, and the others still run.
      }
    }
    for (const listener of listeners.splice(0)) {
      if (typeof listener === 'function') call(listener, signal)
      else call(listener.handleEvent, listener)
    }
    if (typeof signal.onabort === 'function') call(signal.onabort, signal)
  }
  return { signal: signal as unknown as AbortSignal, abort }
}

const addUsage = (into: PipelineUsage, usage: PipelineUsage | undefined): void => {
  if (!usage) return
  const sum = into as unknown as Record<string, number>
  for (const [key, value] of Object.entries(usage)) {
    if (typeof value === 'number' && Number.isFinite(value)) sum[key] = (sum[key] ?? 0) + value
  }
}

// Run a prepared pipeline once, with `runNode` running every node: the scheduler createPipeline
// uses, public so a host can run a graph with a runner of its own (a queue job, a remote worker,
// a child workflow). The scheduling rules (waves, the join rule, the caps) are in the package's
// docs; the runner's side of the contract:
// - `runNode(node, input, ctx)` is called once per visit, never for an activation a cap refused.
//   It resolves with `{ text, usage?, route? }`: `text` is what the edges test (anything but a
//   string counts as ''), `usage` is added to the result's, and `route` is one of `node.routes`'
//   labels exactly as written - anything else is no route (`matchPipelineRoute` turns a model's
//   answer into a label).
// - The visits of a wave are started in the order their nodes were first activated, before any is
//   awaited; the next wave starts once all of them have settled. A visit's output is applied
//   (events, trace, edges) when it settles, so the order the answers arrive in is part of the
//   input: the same answers in the same order give the same run.
// - A runner that rejects fails the run: the other visits' `ctx.signal` is aborted, nothing they
//   do afterwards counts, and the run rejects with a PipelineNodeError, whatever `onAbort` says.
// - `options.signal` aborting does the same to the visits in flight and settles the run at once,
//   without waiting for them: it rejects with an AbortError (`onAbort: 'reject'`, the default) or
//   resolves with what it has and `stoppedBy: 'aborted'` ('resolve').
// - `ctx.emit(event)` forwards one of the node's own events, with `nodeId` and `visit`, until the
//   run is over.
export const runPipelineGraph = async <E = never>(
  prepared: PipelinePlan,
  runNode: PipelineNodeRunner<E>,
  options: PipelineGraphRunOptions<E>,
): Promise<PipelineResult> => {
  // A revision replaces both (`revise`); without one they are what the run was given.
  let plan = prepared
  let definition = prepared.definition
  let version = 1
  const onAbort = options.onAbort ?? 'reject'
  const stopper = createStopper()
  // Set once the run is over for the nodes still in flight: their events and results are ignored.
  let halted: 'aborted' | 'failed' | undefined
  let halt: (err: Error) => void = () => {}
  const haltPromise = new Promise<never>((_, reject) => {
    halt = reject
  })
  haltPromise.catch(() => {})

  const emit = (event: PipelineEvent | PipelineNodeEvent<E>): void => {
    try {
      options.onEvent?.(event)
    } catch {
      // A handler that throws must not break the run.
    }
  }

  const visits = new Map<string, number>()
  const usage: PipelineUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  const outputs: PipelineResult['outputs'] = {}
  const trace: PipelineTraceEntry[] = []
  const terminals: VisitRecord[] = []
  const capped = new Set<'maxRuns' | 'maxNodeVisits'>()
  // The last finished visit of each node (`enqueue` hands its output on), and the failed visits
  // of the wave in flight (`revise`).
  const lastRecord = new Map<string, { record: VisitRecord; source: PipelineNodeSource }>()
  let failedNow: { nodeId: string; visit: number; error: string }[] = []
  let runs = 0
  let wave = 0
  // Activated nodes that have not started, in the order they were first activated.
  const startAt = options.start?.nodeId ?? definition.entry
  if (!plan.nodes.has(startAt)) {
    throw new PipelineValidationError([
      { code: 'start', message: `there is no node "${startAt}" to start at`, nodeId: startAt },
    ])
  }
  // The outputs the start node is handed, as if the nodes that wrote them had run (they did not
  // run in this run: they are not counted, and nothing waits for them).
  const startFrom: Activation[] = (options.start?.from ?? []).map((source) => ({
    source: {
      nodeId: String(source.nodeId),
      ...(typeof source.name === 'string' ? { name: source.name } : {}),
      text: typeof source.text === 'string' ? source.text : '',
    },
    record: { nodeId: String(source.nodeId), text: '', wave: -1, live: 1 },
  }))
  const pending = new Map<string, Activation[]>([[startAt, startFrom]])

  const result = (stoppedBy?: PipelineStop): PipelineResult => {
    const lastWave = Math.max(-1, ...terminals.map((t) => t.wave))
    const last = terminals.filter((t) => t.wave === lastWave)
    const text =
      last.length === 1
        ? last[0].text
        : last.map((t) => `## ${titleOf(t)}\n\n${t.text}`).join('\n\n')
    return { text, outputs, trace, usage, ...(stoppedBy ? { stoppedBy } : {}), runs }
  }

  const onOuterAbort = (): void => {
    if (halted) return
    halted = 'aborted'
    stopper.abort()
    halt(abortError())
  }

  // The node's routes whose every target can no longer run (its visits used, or the run's), as
  // this visit starts - the visit itself counted.
  const closedRoutesOf = (node: PipelineNode): { closedRoutes?: PipelineClosedRoute[] } => {
    const closed: PipelineClosedRoute[] = []
    const full = (id: string) => (visits.get(id) ?? 0) >= plan.maxNodeVisits || runs >= plan.maxRuns
    for (const { label } of node.routes ?? []) {
      const to = (plan.outgoing.get(node.id) ?? [])
        .map(({ edge }) => edge)
        .filter((e) => e.when?.kind === 'route' && e.when.label === label)
        .map((e) => e.to)
      if (to.length && to.every(full)) {
        closed.push({
          label,
          to: [...new Set(to)].map((id) => titleOf({ nodeId: id, name: plan.nodes.get(id)?.name })),
        })
      }
    }
    return closed.length ? { closedRoutes: closed } : {}
  }

  const visit = async (nodeId: string, activations: Activation[]): Promise<void> => {
    const node = plan.nodes.get(nodeId) as PipelineNode
    const number = (visits.get(nodeId) ?? 0) + 1
    visits.set(nodeId, number)
    runs++
    const from = activations.map((a) => a.source.nodeId)
    emit({ type: 'pipeline.node.started', nodeId, visit: number, from })

    let output: PipelineNodeOutput
    try {
      output = await runNode(
        node,
        {
          request: options.input,
          from: activations.map((a) => ({ ...a.source })),
          visit: number,
          maxVisits: plan.maxNodeVisits,
          ...closedRoutesOf(node),
        },
        {
          signal: stopper.signal,
          pipeline: definition,
          emit: (event) => {
            if (!halted) emit({ ...event, nodeId, visit: number })
          },
        },
      )
    } catch (err) {
      // Already over (an abort, or another node failed first): this is the fallout, not a cause.
      if (halted) return
      halted = 'failed'
      const failure = new PipelineNodeError(nodeId, number, err)
      emit({
        type: 'pipeline.node.failed',
        nodeId,
        visit: number,
        error: err instanceof Error ? err.message : String(err),
      })
      stopper.abort()
      halt(failure)
      return
    }
    if (halted) return

    const text = typeof output?.text === 'string' ? output.text : ''
    // A failure said as a result: without a reviser it is a throw; with one, the visit is on
    // record but nothing fires from it, and the boundary asks the reviser.
    const failedWith =
      typeof output?.failed === 'string' && output.failed ? output.failed.slice(0, 2000) : undefined
    if (failedWith !== undefined && !options.revise) {
      halted = 'failed'
      emit({ type: 'pipeline.node.failed', nodeId, visit: number, error: failedWith })
      stopper.abort()
      halt(new PipelineNodeError(nodeId, number, new Error(failedWith)))
      return
    }
    if (failedWith !== undefined) {
      addUsage(usage, output?.usage)
      trace.push({
        type: 'node',
        nodeId,
        visit: number,
        wave,
        from,
        text,
        ...(output?.usage ? { usage: output.usage } : {}),
        failed: failedWith,
      })
      emit({
        type: 'pipeline.node.finished',
        nodeId,
        visit: number,
        text,
        ...(output?.usage ? { usage: output.usage } : {}),
        failed: failedWith,
      })
      failedNow.push({ nodeId, visit: number, error: failedWith })
      // What a node enqueued after it is handed: the failure, in words.
      lastRecord.set(nodeId, {
        record: { nodeId, name: node.name, text, wave, live: 0 },
        source: {
          nodeId,
          ...(node.name ? { name: node.name } : {}),
          text: text || `[failed] ${failedWith}`,
        },
      })
      return
    }
    const route = (node.routes ?? []).some((r) => r.label === output?.route)
      ? output.route
      : undefined
    // A reason only explains a route: without one it is dropped.
    const reason =
      route !== undefined && typeof output?.reason === 'string' && output.reason.trim()
        ? output.reason.trim().slice(0, PIPELINE_LIMITS.maxRouteReasonChars)
        : undefined
    addUsage(usage, output?.usage)
    const optional = {
      ...(route !== undefined ? { route } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(output?.usage ? { usage: output.usage } : {}),
    }
    ;(outputs[nodeId] ??= []).push({
      visit: number,
      text,
      ...(route !== undefined ? { route } : {}),
      ...(reason !== undefined ? { reason } : {}),
    })
    trace.push({ type: 'node', nodeId, visit: number, wave, from, text, ...optional })
    emit({ type: 'pipeline.node.finished', nodeId, visit: number, text, ...optional })

    // Every edge whose condition holds fires; `otherwise` only when none of the others did.
    const edges = plan.outgoing.get(nodeId) ?? []
    const fired = edges.map(({ edge, matcher }) =>
      testPipelineCondition(edge.when, { text, route }, matcher),
    )
    const anyFired = fired.some(Boolean)
    const record: VisitRecord = { nodeId, name: node.name, text, wave, live: 0 }
    lastRecord.set(nodeId, {
      record,
      source: { nodeId, ...(node.name ? { name: node.name } : {}), text },
    })
    const targets = new Set<string>()
    edges.forEach(({ edge }, index) => {
      const fires = edge.when?.kind === 'otherwise' ? !anyFired : fired[index]
      const decision = {
        from: nodeId,
        to: edge.to,
        edgeId: edge.id as string,
        visit: number,
        fired: fires,
      }
      trace.push({ type: 'edge', ...decision })
      emit({ type: 'pipeline.edge', ...decision })
      // Two edges to the same node carry the output once.
      if (!fires || targets.has(edge.to)) return
      targets.add(edge.to)
      const waiting = pending.get(edge.to) ?? []
      waiting.push({ source: { nodeId, ...(node.name ? { name: node.name } : {}), text }, record })
      pending.set(edge.to, waiting)
    })
    record.live = targets.size
    // Terminal: it ran and activated nothing.
    if (record.live === 0) terminals.push(record)
  }

  // A cap refused the activation (or a revision removed it): the visits that fired it may have
  // become terminal.
  const drop = (
    nodeId: string,
    activations: Activation[],
    reason: 'maxRuns' | 'maxNodeVisits' | 'removed',
  ) => {
    if (reason !== 'removed') capped.add(reason)
    const from = activations.map((a) => a.source.nodeId)
    trace.push({ type: 'dropped', nodeId, from, reason })
    emit({ type: 'pipeline.node.skipped', nodeId, from, reason })
    for (const { record } of activations) {
      record.live--
      // The start node's handed-in outputs are not visits of this run: never terminal.
      if (record.live === 0 && record.wave >= 0) terminals.push(record)
    }
  }

  // join 'all': wait while another pending node can still reach this one through the graph (a
  // path to a node never needs to pass through it, so plain reachability is the whole test).
  const deferred = (nodeId: string, all: string[], reaches = plan.reaches): boolean =>
    (plan.nodes.get(nodeId)?.join ?? 'all') === 'all' &&
    all.some((other) => other !== nodeId && reaches(other, nodeId))
  // Made the first time every waiting node waits for another (passReach).
  let inPass: ((from: string, to: string) => boolean) | undefined

  // The reviser's turn at a boundary (`revise`): its answer applied, or the failures of the wave
  // that just settled fail the run.
  const boundary = async (): Promise<void> => {
    const failed = failedNow
    failedNow = []
    if (!options.revise) return
    const view: PipelineRevisionView = {
      version,
      definition: JSON.parse(JSON.stringify(definition)) as PipelineDefinition,
      wave,
      visits: Object.fromEntries(visits),
      runs,
      pending: [...pending].map(([nodeId, acts]) => ({
        nodeId,
        from: acts.map((a) => a.source.nodeId),
      })),
      failed: failed.map((f) => ({ ...f })),
      trace: JSON.parse(JSON.stringify(trace)) as PipelineTraceEntry[],
    }
    const revision = await Promise.race([Promise.resolve(options.revise(view)), haltPromise])
    if (halted) return
    if (!revision || (!revision.definition && !revision.enqueue?.length && !revision.finish)) {
      if (failed.length) {
        const first = failed[0]
        // The failure that ends the run is said as one, as a thrown visit's is: a view of the run
        // (the chat's graph sheet) reads the run as failed, at that node.
        emit({
          type: 'pipeline.node.failed',
          nodeId: first.nodeId,
          visit: first.visit,
          error: first.error,
        })
        halted = 'failed'
        stopper.abort()
        halt(new PipelineNodeError(first.nodeId, first.visit, new Error(first.error)))
      }
      return
    }
    const reason =
      typeof revision.reason === 'string' && revision.reason.trim()
        ? revision.reason.trim().slice(0, PIPELINE_LIMITS.maxRouteReasonChars)
        : undefined
    if (revision.definition) {
      // Throws PipelineValidationError: a reviser must hand a valid definition.
      plan = preparePipeline(revision.definition)
      definition = plan.definition
      inPass = undefined
      version += 1
      trace.push({ type: 'revised', version, wave, ...(reason ? { reason } : {}) })
      emit({
        type: 'pipeline.revised',
        version,
        definition: JSON.parse(JSON.stringify(definition)) as PipelineDefinition,
        ...(reason ? { reason } : {}),
      })
      for (const nodeId of [...pending.keys()]) {
        if (plan.nodes.has(nodeId)) continue
        const activations = pending.get(nodeId) as Activation[]
        pending.delete(nodeId)
        drop(nodeId, activations, 'removed')
      }
    }
    if (revision.finish) {
      for (const nodeId of [...pending.keys()]) {
        const activations = pending.get(nodeId) as Activation[]
        pending.delete(nodeId)
        drop(nodeId, activations, 'removed')
      }
      return
    }
    for (const item of revision.enqueue ?? []) {
      if (!plan.nodes.has(item.nodeId)) continue
      for (const fromId of item.from ?? []) {
        const last = lastRecord.get(fromId)
        if (!last) continue
        // The visit hands its output on again: it is no longer a last node.
        const at = terminals.indexOf(last.record)
        if (at >= 0) terminals.splice(at, 1)
        last.record.live += 1
        const waiting = pending.get(item.nodeId) ?? []
        if (waiting.some((a) => a.source.nodeId === fromId)) {
          last.record.live -= 1
          if (last.record.live === 0) terminals.push(last.record)
          continue
        }
        waiting.push({ source: { ...last.source }, record: last.record })
        pending.set(item.nodeId, waiting)
      }
    }
  }

  emit({ type: 'pipeline.started', ...(definition.name ? { pipeline: definition.name } : {}) })
  options.signal?.addEventListener('abort', onOuterAbort, { once: true })
  try {
    if (options.signal?.aborted) onOuterAbort()
    // Set when a wave settled: the reviser is asked once per boundary.
    let settled = false
    for (;;) {
      if (halted) break
      if (options.revise && settled) {
        settled = false
        await boundary()
        if (halted) break
      }
      if (pending.size === 0) break
      const waiting = [...pending.keys()]
      let ready = waiting.filter((nodeId) => !deferred(nodeId, waiting))
      // Everybody waits for somebody: they reach each other through a loop. A wait that goes back
      // through a loop's head is for the loop's next pass, so only the waits within this pass
      // count: the nodes nothing reaches within it start, and a join inside the loop goes on
      // waiting for its slower branch.
      if (ready.length === 0) {
        const reaches = (inPass ??= passReach(plan))
        ready = waiting.filter((nodeId) => !deferred(nodeId, waiting, reaches))
      }
      // Still everybody (a cycle with more than one way in has no head): nobody would ever
      // start, so all of them do.
      if (ready.length === 0) ready = waiting
      // onLimit 'stop': a refused activation ends the run - this wave starts nothing, and what is
      // still waiting is dropped with it.
      const capOf = (nodeId: string): 'maxNodeVisits' | 'maxRuns' | undefined =>
        (visits.get(nodeId) ?? 0) >= plan.maxNodeVisits
          ? 'maxNodeVisits'
          : runs >= plan.maxRuns
            ? 'maxRuns'
            : undefined
      const cause = plan.onLimit === 'stop' ? ready.map(capOf).find(Boolean) : undefined
      if (cause) {
        for (const nodeId of [...pending.keys()]) {
          const activations = pending.get(nodeId) as Activation[]
          pending.delete(nodeId)
          drop(nodeId, activations, capOf(nodeId) ?? cause)
        }
        break
      }
      const starting: Promise<void>[] = []
      for (const nodeId of ready) {
        const activations = pending.get(nodeId) as Activation[]
        pending.delete(nodeId)
        if ((visits.get(nodeId) ?? 0) >= plan.maxNodeVisits) {
          drop(nodeId, activations, 'maxNodeVisits')
        } else if (runs >= plan.maxRuns) {
          drop(nodeId, activations, 'maxRuns')
        } else {
          starting.push(visit(nodeId, activations))
        }
      }
      if (starting.length === 0) continue
      await Promise.race([Promise.all(starting), haltPromise])
      wave++
      settled = true
    }
    if (halted) await haltPromise
  } catch (err) {
    if (halted !== 'aborted') throw err
    emit({ type: 'pipeline.finished', stoppedBy: 'aborted', runs })
    if (onAbort === 'reject') throw err
    return result('aborted')
  } finally {
    options.signal?.removeEventListener('abort', onOuterAbort)
  }
  const stoppedBy = capped.has('maxRuns')
    ? 'maxRuns'
    : capped.has('maxNodeVisits')
      ? 'maxNodeVisits'
      : undefined
  emit({ type: 'pipeline.finished', ...(stoppedBy ? { stoppedBy } : {}), runs })
  return result(stoppedBy)
}
