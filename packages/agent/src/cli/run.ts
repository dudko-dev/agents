import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { stdin as input, stdout as output } from 'node:process'
import { createInterface } from 'node:readline/promises'
import type {
  AgentEvent,
  IConversationTurn,
  IRunFile,
  IUsage,
  RunControl,
  ThinkingSetting,
  ToolApprovalMode,
} from '../index.ts'
import { createAgent, createRunControl, loadSkillsFromDir } from '../index.ts'
import { actionRecordOf, neutralizeActionRecords, withActionRecord } from '../action-record.ts'
import { isSummaryTurn } from '../compaction.ts'
import { loadConfig, skillsDirFromEnv } from './config.ts'
import { applyFitReference, describeFitReference, parseFitReferenceMode } from './fit-reference.ts'
import { parseElicitationMode } from './elicit.ts'
import { createPromptQuestions, toolApprovalPrompt, type IPromptQuestions } from './questions.ts'
import { createGraphTracker, renderGraphLines } from './graph.ts'
import { describeSubagents, parseLiveLine, resolveSubagent, shortId } from './live.ts'
import { plainText } from './terminal.ts'

const HISTORY_LIMIT = 16
const APPROVAL_MODES: readonly ToolApprovalMode[] = [
  'autopilot',
  'ask-writes',
  'ask-all',
  'read-only',
]

// The console, for everything the REPL says: model, tool and server text is cleaned of terminal
// control characters on the way out (terminal.ts). The REPL's own escape codes go straight to
// process.stdout.
const clean = (parts: unknown[]): unknown[] =>
  parts.map((part) => (typeof part === 'string' ? plainText(part) : part))
const print = (...parts: unknown[]): void => console.log(...clean(parts))
const printError = (...parts: unknown[]): void => console.error(...clean(parts))
const write = (text: string): boolean => process.stdout.write(plainText(text))

// ANSI dim for the model's thoughts; plain text when stdout is not a TTY.
const DIM = output.isTTY ? '\x1b[2m' : ''
const UNDIM = output.isTTY ? '\x1b[22m' : ''

const truncate = (s: string, n = 240): string => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > n ? `${flat.slice(0, n)}...` : flat
}

const formatJson = (v: unknown): string => {
  try {
    return truncate(JSON.stringify(v))
  } catch {
    return String(v)
  }
}

// "1234 tokens (in=1000 out=234 reasoning=50 cached=800)" - what the session has spent.
// Media calls are not tokens: they are shown beside them, in their own units.
const describeMedia = (u: IUsage): string =>
  u.mediaCalls
    ? ` media=${u.mediaCalls} call(s) (images=${u.imagesGenerated ?? 0} speech-chars=${u.speechCharacters ?? 0} transcribed-sec=${Math.round(u.transcriptionSeconds ?? 0)})`
    : ''

const describeSpent = (u: IUsage): string =>
  `${u.totalTokens} tokens (in=${u.inputTokens} out=${u.outputTokens}${u.reasoningTokens ? ` reasoning=${u.reasoningTokens}` : ''}${u.cachedInputTokens ? ` cached=${u.cachedInputTokens}` : ''}${u.cacheWriteTokens ? ` cache-write=${u.cacheWriteTokens}` : ''})${describeMedia(u)}${u.decisionCalls ? ` decisions=${u.decisionCalls} call(s)` : ''} this session`

// "[decide]  replan: continue 0.93 used" / "... fell back (low-confidence)": one decision-model
// question (AGENT_DECISION_MODEL) and what became of it.
export const describeDecision = (e: Extract<AgentEvent, { type: 'decision' }>): string =>
  `[decide]  ${e.point}: ${e.choice ?? '-'}${e.confidence !== undefined ? ` ${e.confidence.toFixed(2)}` : ''} ${e.accepted ? 'used' : `fell back (${e.reason ?? 'error'}${e.error ? `: ${e.error}` : ''})`}`

// "/audio <file> [question]": the file to attach and what to ask about it.
export const parseAudioCommand = (line: string): { file: string; text: string } | undefined => {
  const m = /^\/audio\s+(?:"([^"]+)"|(\S+))\s*([\s\S]*)$/.exec(line)
  if (!m) {
    return undefined
  }
  return { file: m[1] ?? m[2], text: m[3].trim() || 'Here is an audio file. What does it say?' }
}

const describeThinking = (t: ThinkingSetting | undefined): string => {
  if (t === undefined || t === false) {
    return 'provider default'
  }
  if (t === true) {
    return 'medium'
  }
  if (typeof t === 'string') {
    return t
  }
  return `${t.level ?? 'medium'}${t.budgetTokens ? ` (budget ${t.budgetTokens})` : ''}`
}

/**
 * One turn as the REPL history keeps it: the user's line, what they added while the agent worked
 * (in the order it got it), and the assistant's answer with the runner's record of what the turn
 * did on its last line (`withActionRecord`). A turn that ended without an answer (`ended`) is kept
 * only when a tool ran - otherwise nothing, as before. Only the runner writes a "[done: ...]": a
 * look-alike in the user's own text is made harmless.
 */
export const historyTurn = (
  prompt: string,
  delivered: string[],
  answer: string,
  record: string | undefined,
  ended?: 'stopped' | 'failed',
): IConversationTurn[] => {
  if (ended && !record) {
    return []
  }
  return [
    { role: 'user', content: neutralizeActionRecords(prompt) },
    ...delivered.map((said) => ({ role: 'user' as const, content: neutralizeActionRecords(said) })),
    { role: 'assistant', content: withActionRecord(answer, record, ended) },
  ]
}

// Keep the REPL history bounded: drop the oldest turns but never the
// compaction summary at the head (it stands for everything before it).
const trimHistory = (history: IConversationTurn[]): void => {
  while (history.length > HISTORY_LIMIT) {
    const at = history.length && isSummaryTurn(history[0]) ? 1 : 0
    history.splice(at, 1)
  }
}

export const runRepl = async (): Promise<void> => {
  const config = loadConfig()
  // A reference picture over the bounds made smaller by sharp, when installed (an optional peer).
  const fit = await applyFitReference(
    config.media,
    parseFitReferenceMode(process.env.AGENT_MEDIA_FIT_REFERENCE),
  )
  const skillsDir = skillsDirFromEnv()
  if (skillsDir) {
    config.skills = await loadSkillsFromDir(skillsDir)
  }
  const mcpNames = Object.keys(config.mcpServers)

  // Resolve effective per-stage models: the override block wins over the
  // legacy single-string shortcut, which in turn wins over the top-level model.
  const plannerModelEff = config.planner?.model ?? config.plannerModel ?? config.model
  const synthModelEff = config.synthesizer?.model ?? config.synthesizerModel ?? config.model
  print(
    `[session] model=${config.model} planner=${plannerModelEff} synth=${synthModelEff} provider=${config.providerType}`,
  )
  print(
    `[session] maxIterations=${config.maxIterations} maxStepsPerTask=${config.maxStepsPerTask} timeoutMs=${config.llmTimeoutMs ?? 'none'} retries=${config.llmMaxRetries ?? 2}`,
  )
  print(
    `[session] thinking=${describeThinking(config.thinking)} approval=${config.toolApproval?.mode ?? 'autopilot'}${
      config.toolApproval?.rules ? ` rules=${Object.keys(config.toolApproval.rules).length}` : ''
    } skills=${config.skills?.length ?? 0}`,
  )
  print(`[mcp]     servers=${mcpNames.length ? mcpNames.join(', ') : '(none)'}`)
  const fitLine = describeFitReference(fit.status, fit.message)
  if (fitLine) {
    print(fitLine)
  }
  print(
    '[hint]    commands: /status, /usage, /tools, /history, /graph, /audio <file>, /reset, /compact, /autopilot, /approval <mode>, /reconnect, /exit\n',
  )

  // Which stream (if any) currently owns the output line.
  let streaming: 'none' | 'thought' | 'reasoning' | 'final' = 'none'
  // What the user said to the agent mid-run that it has shown the model (for the history).
  const deliveredNow: string[] = []
  // The questions put at the prompt (made with the readline below); the event log asks it which
  // closed questions it already reported.
  let questions: IPromptQuestions | undefined
  const endLine = (): void => {
    if (streaming !== 'none') {
      process.stdout.write(streaming === 'reasoning' ? `${UNDIM}\n` : '\n')
      streaming = 'none'
    }
  }

  // AGENT_MODE=orchestrator: the graph of agents a run laid out, as text (graph.ts), and `/graph`.
  const graph = createGraphTracker()
  const printGraph = (): void => {
    const view = graph.view()
    print(
      view
        ? `[graph]   ${[...renderGraphLines(view), ...view.edits].join('\n          ')}`
        : '[graph]   (none - the last run laid out no graph; AGENT_MODE=orchestrator or auto)',
    )
  }

  const onEvent = (event: AgentEvent): void => {
    const graphLines = graph.onEvent(event)
    if (graphLines.length > 0) {
      endLine()
      print(`\n[graph]   ${graphLines.join('\n          ')}`)
    }
    switch (event.type) {
      case 'log':
        endLine()
        print(`[${event.level}] ${event.message}`)
        break
      case 'plan.thought-delta':
        if (streaming !== 'thought') {
          endLine()
          process.stdout.write('\n[plan]    ')
          streaming = 'thought'
        }
        write(event.delta)
        break
      case 'plan.step-added':
        // Show the partial step as soon as the planner has streamed enough
        // to display. The same step may be revised before plan.created lands;
        // we re-render from plan.created when it arrives (cleaner than tracking
        // partial->final diffs in the REPL).
        endLine()
        print(`          ${event.index + 1}. ${event.step.description}`)
        break
      case 'plan.created':
        if (streaming === 'thought') {
          endLine()
        } else {
          endLine()
          print(`\n[plan]    ${event.plan.thought}`)
        }
        for (const [i, s] of event.plan.steps.entries()) {
          const tools = s.suggestedTools?.length ? `  (tools: ${s.suggestedTools.join(', ')})` : ''
          print(`          ${i + 1}. ${s.description}${tools}`)
        }
        break
      case 'plan.revised':
        endLine()
        print(`\n[replan]  reason=${event.reason}`)
        for (const [i, s] of event.plan.steps.entries()) {
          print(`          ${i + 1}. ${s.description}`)
        }
        break
      case 'skill.activated':
        endLine()
        print(`[skill]   ${event.name} (by ${event.by})`)
        break
      case 'step.start':
        endLine()
        print(
          `\n[step ${event.index}/${event.total}] ${event.step.description}${event.tier ? ` (${event.tier}: ${event.model})` : ''}`,
        )
        break
      case 'step.escalated':
        endLine()
        print(`  ^ escalated ${event.from} -> ${event.to} (${event.model}): ${event.reason}`)
        break
      case 'step.reasoning-delta':
      case 'final.reasoning-delta':
        if (streaming !== 'reasoning') {
          endLine()
          process.stdout.write(`${DIM}[think]   `)
          streaming = 'reasoning'
        }
        write(event.delta)
        break
      case 'step.tool-call':
        endLine()
        print(`  -> ${event.name} ${formatJson(event.input)}`)
        break
      case 'step.tool-result': {
        endLine()
        const status = event.ok ? 'ok' : 'fail'
        print(`  <- ${event.name} ${status} ${formatJson(event.output)}`)
        break
      }
      case 'tools.discovered':
        endLine()
        print(
          `  ?? find_tools "${event.query}" -> ${event.names.length ? event.names.join(', ') : '(nothing)'}`,
        )
        break
      case 'mcp.elicitation-answered':
        // What was answered at the prompt is visible there; show what nobody decided (unless
        // the prompt already said so when it closed the question).
        if (event.automatic && !questions?.closedAtPrompt(event.id)) {
          endLine()
          print(
            `  !! ${event.tool}: the server's question was answered "${event.action}" automatically (${event.reason ?? 'no reason'})`,
          )
        }
        break
      case 'user.question-answered':
        // What was answered at the prompt is visible there; say when nobody decided (unless the
        // prompt already said so when it closed the question).
        if (event.automatic && !questions?.closedAtPrompt(event.id)) {
          endLine()
          print(
            `  !! the agent's question went unanswered (${event.reason ?? event.action}): it goes on with its own judgment`,
          )
        }
        break
      case 'tool.approval-resolved':
        // Prompted decisions are visible at the prompt; show the automatic ones (unless the
        // prompt already said so when it closed the question).
        if (event.automatic && !event.approved && !questions?.closedAtPrompt(event.id)) {
          endLine()
          print(`  !! ${event.name} denied: ${event.reason ?? 'no reason'}`)
        }
        break
      case 'subagent.start':
        endLine()
        print(
          `  >> subagent ${event.name} ${shortId(event.id)}${event.profile ? ` [${event.profile}]` : ''}: ${truncate(event.task, 160)}`,
        )
        break
      case 'subagent.event': {
        // The child's own log, tagged so parallel children can be told apart (and stopped).
        const child = event.event
        const tag = `${event.name} ${shortId(event.id)}`
        if (child.type === 'step.start') {
          endLine()
          print(
            `     [${tag}] step ${child.index}/${child.total}: ${truncate(child.step.description, 120)}`,
          )
        } else if (child.type === 'step.tool-call') {
          endLine()
          print(`     [${tag}] -> ${child.name} ${formatJson(child.input)}`)
        } else if (child.type === 'step.tool-result') {
          endLine()
          print(`     [${tag}] <- ${child.name} ${child.ok ? 'ok' : 'fail'}`)
        }
        break
      }
      case 'subagent.complete':
        endLine()
        print(
          `  << subagent ${event.name} done (${event.usage.totalTokens} tokens): ${truncate(event.text, 160)}`,
        )
        break
      case 'subagent.error':
        endLine()
        print(
          event.stopped
            ? `  << subagent ${event.name} ${shortId(event.id)} stopped by you`
            : `  << subagent ${event.name} failed: ${event.error}`,
        )
        break
      case 'skill.learned':
        endLine()
        print(
          `[learned] ${event.update ? 'updated' : 'new'} skill "${event.name}": ${truncate(event.description, 160)}${event.sources.length ? ` (from ${event.sources.slice(0, 3).join(', ')})` : ''}`,
        )
        break
      case 'skill.forgotten':
        endLine()
        print(`[learned] forgot "${event.name}"`)
        break
      case 'message.queued':
        endLine()
        print(
          `[you->agent] queued, the agent sees it at its next boundary: ${truncate(event.text, 160)}`,
        )
        break
      case 'message.delivered':
        endLine()
        print(`[you->agent] delivered (${event.at}): ${truncate(event.text, 160)}`)
        deliveredNow.push(event.text)
        break
      case 'step.complete':
        endLine()
        print(
          `  = ${truncate(event.result.summary, 400)} (${event.result.durationMs}ms, ${event.result.toolCalls.length} tool calls)`,
        )
        break
      case 'replan.decision':
        if (event.mode !== 'continue' || event.cause === 'user-message') {
          endLine()
          print(`[replan]  ${event.mode} (${event.cause}): ${event.reason}`)
        }
        break
      case 'decision':
        endLine()
        print(describeDecision(event))
        break
      case 'media.generated':
        endLine()
        print(
          `[media]   ${event.kind} saved: ${event.path} (${event.mediaType}, ${event.bytes} bytes)`,
        )
        break
      case 'media.transcribed':
        endLine()
        print(
          `[media]   transcribed ${event.name}${event.durationInSeconds ? ` (${Math.round(event.durationInSeconds)}s)` : ''}: ${truncate(event.text, 160)}`,
        )
        break
      case 'usage':
        // Per-run total surfaces in [meta] via result.usage. We do not
        // accumulate here.
        break
      case 'retry':
        // If the planner is retrying, the partial thought we already streamed
        // is no longer authoritative - flush the line and reset the flag.
        endLine()
        print(`[retry]   ${event.phase} attempt=${event.attempt}: ${event.error}`)
        break
      case 'budget.exceeded':
        endLine()
        print(`[budget]  ${event.kind} cap reached: ${event.tokens}/${event.cap} - finishing early`)
        break
      case 'revisions.exceeded':
        endLine()
        print(`[budget]  max ${event.cap} replan-revisions reached - finishing early`)
        break
      case 'context.compacted':
        endLine()
        print(
          `[compact] ${event.scope}: ~${event.beforeTokens} -> ~${event.afterTokens} tokens${event.fallback ? ' (no summary: older messages shortened)' : ''}`,
        )
        break
      case 'final.text-delta':
        if (streaming !== 'final') {
          endLine()
          process.stdout.write('\nassistant> ')
          streaming = 'final'
        }
        write(event.delta)
        break
      case 'final':
        if (streaming === 'final') {
          process.stdout.write('\n\n')
          streaming = 'none'
        } else {
          endLine()
          print(`\nassistant> ${event.text}\n`)
        }
        break
      case 'error':
        // A planner failure may interrupt mid-stream. Flush the partial
        // [plan] line so the next output (fallback plan or error) starts
        // cleanly, mirroring what the retry case does.
        endLine()
        printError(`[error] (${event.phase}) ${event.error.message}`)
        break
    }
  }

  const rl = createInterface({ input, output })
  let runController: AbortController | null = null
  let inputController: AbortController | null = null
  // The run in flight, so a line typed meanwhile can reach it.
  let control: RunControl | null = null
  // Said too late for a run (or just as it ended): sent as the next prompt.
  let followUp: string | undefined

  // Approval prompts and MCP questions go through the REPL's readline, one at a time (parallel
  // tool calls would otherwise interleave them). A question the agent stops waiting for - its
  // bound ran out, the run was stopped (Ctrl-C) - is closed at once with one line, so the next
  // one is not stuck behind it (questions.ts).
  questions = createPromptQuestions({
    question: (prompt, options) => rl.question(plainText(prompt), options),
    print: (line) => print(`\n${line}`),
    beforeAsk: endLine,
    runSignal: () => runController?.signal,
    approvalPrompt: toolApprovalPrompt,
  })
  config.toolApproval = { ...config.toolApproval, onRequest: questions.approval }

  // MCP elicitation (AGENT_MCP_ELICITATION): a server's question to the user is put at this
  // prompt, in the same queue as the approval questions. Off by default: without the callback
  // the agent declares no capability and a server cannot ask.
  if (parseElicitationMode(process.env.AGENT_MCP_ELICITATION) !== 'off') {
    config.onElicitation = questions.elicitation
  }
  // The agent's own questions (AGENT_ASK_USER=on, config.askUser): printed with numbered choices
  // and answered at this prompt, in the same queue. Off by default: without a handler no tool.
  if (config.askUser) {
    config.askUser = {
      ...(typeof config.askUser === 'object' ? config.askUser : {}),
      onQuestion: questions.question,
    }
  }

  const agent = await createAgent(config, onEvent)
  // /autopilot toggles back to the last non-autopilot mode.
  let lastAskMode: ToolApprovalMode =
    agent.getToolApprovalMode() === 'autopilot' ? 'ask-writes' : agent.getToolApprovalMode()

  const tools = agent.listTools()
  print(
    `[tools]   available=${tools.length}${tools.length ? `: ${tools.map((t) => t.name).join(', ')}` : ''}`,
  )
  const history: IConversationTurn[] = []
  const keepTurn = (turn: IConversationTurn[]): void => {
    history.push(...turn)
    trimHistory(history)
  }

  // Use process-level SIGINT instead of rl.on('SIGINT'): the latter only fires
  // while rl.question() is actively reading. During `await agent.run(...)`
  // readline is idle, so Ctrl-C would otherwise hit Node's default handler
  // (terminate). With this listener:
  //   - Ctrl-C during a run: aborts the run via runController (an open
  //     approval question is cancelled with it).
  //   - Ctrl-C at the prompt: aborts the rl.question() via inputController,
  //     which makes the await reject with AbortError - the loop catches it
  //     and breaks cleanly. (Just calling rl.close() does NOT always reject
  //     a pending question() in node:readline/promises, which is what made
  //     Ctrl-C "hang" before this fix.)
  //   - Double Ctrl-C: hard exit. agent.close() against an unresponsive MCP
  //     transport can itself hang; the second Ctrl-C is the user's escape
  //     hatch out of the cleanup phase.
  let sigIntCount = 0
  const onSigInt = () => {
    sigIntCount++
    if (sigIntCount >= 2) {
      print('\n[abort] forcing exit')
      process.exit(130)
    }
    if (runController) {
      print('\n[abort] cancelling current run...')
      runController.abort()
      return
    }
    if (inputController) {
      inputController.abort()
      return
    }
  }
  process.on('SIGINT', onSigInt)
  // While readline is reading (the prompt, an approval question) the TTY is
  // in raw mode and Ctrl-C reaches readline instead of the process; route it
  // to the same handler (only one of the two ever fires for a keypress).
  rl.on('SIGINT', onSigInt)

  // A line typed while a run goes: text is said TO the agent (it sees it at its next
  // boundary, and the replanner re-checks the plan); /agents and /stop steer subagents.
  // While an approval question is open readline hands the line to that question instead.
  const onLiveLine = (line: string): void => {
    const live = parseLiveLine(line)
    switch (live.kind) {
      case 'ignore':
        return
      case 'hint':
        endLine()
        print(
          '[hint]    commands work between runs. During a run: type text to tell the agent something, /agents, /stop <n>, /graph, Ctrl-C to cancel',
        )
        return
      case 'graph':
        endLine()
        printGraph()
        return
      case 'agents': {
        endLine()
        const running = control?.subagents() ?? []
        print(running.length ? '[agents]' : '[agents]  (none running)')
        for (const row of describeSubagents(running)) {
          print(row)
        }
        return
      }
      case 'stop': {
        endLine()
        const picked = resolveSubagent(control?.subagents() ?? [], live.target)
        if (typeof picked === 'string') {
          print(`[stop]    ${picked}`)
        } else if (control?.stopSubagent(picked.id)) {
          print(`[stop]    stopping ${picked.name} ${shortId(picked.id)}...`)
        } else {
          print(`[stop]    ${picked.name} ${shortId(picked.id)} already finished`)
        }
        return
      }
      case 'say':
        // The run may have ended a moment ago: then it is simply the next prompt.
        if (!control?.send(live.text)) {
          followUp = followUp ? `${followUp}\n\n${live.text}` : live.text
        }
        return
    }
  }

  try {
    while (true) {
      let prompt: string
      if (followUp !== undefined) {
        prompt = followUp
        followUp = undefined
        print(
          `\n[follow-up] sending what the last run never showed the agent: ${truncate(prompt, 200)}`,
        )
      } else {
        inputController = new AbortController()
        try {
          prompt = (await rl.question('\nyou> ', { signal: inputController.signal })).trim()
          sigIntCount = 0
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') {
            // Ctrl-C at the prompt is the canonical way out of the REPL.
            break
          }
          // Any other rejection (e.g. stdin EOF) - bail out the same way.
          break
        } finally {
          inputController = null
        }
      }
      if (!prompt) {
        continue
      }
      if (prompt === '/exit' || prompt === '/quit') {
        break
      }
      if (prompt === '/tools') {
        if (tools.length === 0) {
          print('[tools] (none)')
        } else {
          for (const t of tools) {
            print(
              `  - ${t.name}${t.readOnly ? ' (read-only)' : ''}: ${truncate(t.description, 200)}`,
            )
          }
        }
        continue
      }
      if (prompt === '/status') {
        const limits = config.limits ?? {}
        const caps = [
          limits.maxInputTokens ? `in=${limits.maxInputTokens}` : '',
          limits.maxOutputTokens ? `out=${limits.maxOutputTokens}` : '',
          limits.maxReasoningTokens ? `reasoning=${limits.maxReasoningTokens}` : '',
          (limits.maxTotalTokens ?? config.maxTotalTokens)
            ? `total=${limits.maxTotalTokens ?? config.maxTotalTokens}`
            : '',
          config.maxToolCalls ? `toolCalls=${config.maxToolCalls}` : '',
        ].filter(Boolean)
        print(`[status] model=${config.model} planner=${plannerModelEff} synth=${synthModelEff}`)
        print(
          `[status] tools=${tools.length} strategy=${config.toolSelectionStrategy ?? 'auto'} mcp=${mcpNames.join(', ') || '(none)'} historyTurns=${history.length}`,
        )
        print(
          `[status] thinking=${describeThinking(config.thinking)} approval=${agent.getToolApprovalMode()} limits=${caps.length ? caps.join(' ') : '(none)'}`,
        )
        print(
          `[status] compaction=${config.compaction?.auto === false ? 'manual' : 'auto'} window=${config.compaction?.contextWindowTokens ?? 128_000} at=${agent.compactionThresholdTokens} skills=${
            agent
              .listSkills()
              .map((s) => s.name)
              .join(', ') || '(none)'
          }`,
        )
        continue
      }
      if (prompt === '/usage') {
        print(`[usage]   ${describeSpent(agent.usage)}`)
        continue
      }
      if (prompt === '/history') {
        if (history.length === 0) {
          print('[history] (empty)')
        } else {
          for (const t of history) {
            print(`  ${t.role}: ${truncate(t.content, 200)}`)
          }
        }
        continue
      }
      if (prompt === '/reset') {
        history.length = 0
        print('[history] cleared')
        continue
      }
      if (prompt === '/compact') {
        const r = await agent.compact({ history, force: true })
        if (r.compacted) {
          history.splice(0, history.length, ...r.history)
          print(`[compact] history: ~${r.beforeTokens} -> ~${r.afterTokens} tokens`)
        } else {
          print('[compact] nothing to compact')
        }
        continue
      }
      if (prompt === '/autopilot') {
        const current = agent.getToolApprovalMode()
        if (current === 'autopilot') {
          agent.setToolApprovalMode(lastAskMode)
        } else {
          lastAskMode = current
          agent.setToolApprovalMode('autopilot')
        }
        print(`[approval] mode=${agent.getToolApprovalMode()}`)
        continue
      }
      if (prompt === '/approval' || prompt.startsWith('/approval ')) {
        const mode = prompt.slice('/approval'.length).trim()
        if (!mode) {
          print(`[approval] mode=${agent.getToolApprovalMode()}`)
        } else if (!APPROVAL_MODES.includes(mode as ToolApprovalMode)) {
          print(`[approval] unknown mode "${mode}"; use ${APPROVAL_MODES.join(' | ')}`)
        } else {
          agent.setToolApprovalMode(mode as ToolApprovalMode)
          if (mode !== 'autopilot') {
            lastAskMode = mode as ToolApprovalMode
          }
          print(`[approval] mode=${mode}`)
        }
        continue
      }
      if (prompt === '/skills') {
        const all = agent.listSkills()
        if (all.length === 0) {
          print('[skills] (none)')
        }
        for (const s of all) {
          print(`  - ${s.name}${s.learned ? ' (learned)' : ''}: ${truncate(s.description, 160)}`)
        }
        continue
      }
      if (prompt === '/forget' || prompt.startsWith('/forget ')) {
        const name = prompt.slice('/forget'.length).trim()
        if (!name) {
          print('[forget] usage: /forget <name>  (see /skills; only skills the agent learned)')
        } else if (await agent.forgetSkill(name)) {
          print(`[forget] ${name} forgotten`)
        } else {
          print(`[forget] no learned skill named "${name}"`)
        }
        continue
      }
      if (prompt === '/agents') {
        print('[agents]  (none running - subagents show here while a run goes)')
        continue
      }
      if (prompt === '/graph') {
        printGraph()
        continue
      }
      if (prompt === '/reconnect') {
        try {
          await agent.reconnect()
          const fresh = agent.listTools()
          tools.length = 0
          for (const t of fresh) {
            tools.push(t)
          }
          print(`[mcp]     reconnected, ${tools.length} tools available`)
        } catch (err) {
          printError('[error] reconnect failed:', (err as Error).message)
        }
        continue
      }

      // /audio <file> [question]: the file goes with the run and is transcribed there.
      let files: IRunFile[] | undefined
      if (prompt === '/audio' || prompt.startsWith('/audio ')) {
        const audio = parseAudioCommand(prompt)
        if (!audio) {
          print('[audio]   usage: /audio <file> [question]  (needs AGENT_TRANSCRIPTION_MODEL)')
          continue
        }
        try {
          files = [{ data: new Uint8Array(await readFile(audio.file)), name: basename(audio.file) }]
        } catch (err) {
          printError('[error] cannot read the audio file:', (err as Error).message)
          continue
        }
        prompt = audio.text
      }

      streaming = 'none'
      graph.reset()
      runController = new AbortController()
      control = createRunControl()
      deliveredNow.length = 0
      rl.on('line', onLiveLine)
      try {
        const result = await agent.run({
          input: prompt,
          history,
          ...(files ? { files } : {}),
          signal: runController.signal,
          control,
        })
        sigIntCount = 0
        // Said while the answer was being written: nothing showed it to the model.
        if (result.undelivered?.length) {
          followUp = followUp
            ? `${followUp}\n\n${result.undelivered.join('\n\n')}`
            : result.undelivered.join('\n\n')
        }
        // The run compacted the history it was given: keep the compacted copy.
        if (result.compactedHistory) {
          history.splice(0, history.length, ...result.compactedHistory)
        }
        keepTurn(historyTurn(prompt, deliveredNow, result.text, result.actionRecord))
        const u = result.usage
        print(
          `[meta]    iterations=${result.iterations} steps=${result.trace.length} tokens=${u.totalTokens} (in=${u.inputTokens} out=${u.outputTokens}${u.reasoningTokens ? ` reasoning=${u.reasoningTokens}` : ''}${u.cachedInputTokens ? ` cached=${u.cachedInputTokens}` : ''})${describeMedia(u)} session=${agent.usage.totalTokens}`,
        )
      } catch (err) {
        endLine()
        const aborted = (err as { name?: string })?.name === 'AbortError'
        if (aborted) {
          print('[abort] run cancelled')
          sigIntCount = 0
        } else {
          printError('[error]', (err as Error).message)
        }
        // A turn that ended without an answer is kept only when a tool ran: what it did is a
        // fact the next turns must know (the runner's record, `[done: ...]`).
        keepTurn(
          historyTurn(
            prompt,
            deliveredNow,
            '',
            actionRecordOf(err),
            aborted ? 'stopped' : 'failed',
          ),
        )
        // A run that ends in an error cannot return `undelivered`; the control still has it.
        // After a cancel nothing is sent behind the user's back - they are shown instead.
        const left = control?.pending() ?? []
        if (left.length) {
          print(`[not delivered] ${left.length} message(s) the agent never saw:`)
          for (const text of left) {
            print(`  - ${truncate(text, 200)}`)
          }
        }
      } finally {
        rl.off('line', onLiveLine)
        control = null
        runController = null
      }
    }
  } finally {
    process.off('SIGINT', onSigInt)
    rl.off('SIGINT', onSigInt)
    rl.close()
    // Library-side timeout caps both the (skipped here) wait for active runs
    // AND the MCP transport teardown, so close() can never hang the CLI.
    // The double-Ctrl-C escape hatch in onSigInt is the user's belt-and-
    // suspenders against any tighter unresponsiveness.
    await agent
      .close({ timeoutMs: 5_000 })
      .catch((err: unknown) => printError('[cleanup] agent', err))
  }
}
