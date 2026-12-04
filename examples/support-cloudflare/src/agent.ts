// The support agent, as the swarm runtime's steps build it (swarm-cloudflare's `useAgentSetup`):
// one model, the four skills, the run-stable system prompt, and TWO tools of its own -
// contact_author, made per turn for its session, and open_site_page (site.ts: it returns the URL of
// one of the site's pages, which the visitor's page opens; it reaches nothing). Nothing else: no MCP server, no web_fetch
// (`egress`), no code (`sandbox`), no files, no subagents (static or dynamic), no question to the
// visitor (`askUser`), no notebook (`learning`) - the core turns none of them on unasked, and
// tests/agent.test.ts holds the agent's tool list to exactly contact_author + open_site_page
// + the skill readers. Before the agent runs, the classifier (gate.ts) decides whether it runs at all.
import type { IAgentConfig } from '@dudko.dev/agent'
import type { IAgentSetup } from 'swarm-cloudflare/worker'
import { classifyMessage, screenEmail } from './classifier.ts'
import type { ISupportConfig } from './config.ts'
import { CONTACT_TOOL, contactAuthorTool, type IContactDeps } from './contact.ts'
import { gatedCreateAgent } from './gate.ts'
import type { IModels } from './model.ts'
import { SYSTEM_PROMPT } from './prompt.ts'
import { OPEN_PAGE_TOOL, openSitePageTool } from './site.ts'
import { SKILLS } from './skills.ts'

// What a turn's tool reaches outside the agent (index.ts wires them to the bindings).
export interface ISupportPorts {
  owner: (sessionId: string) => Promise<string | undefined>
  take: IContactDeps['take']
  once: IContactDeps['once']
  release: IContactDeps['release']
  send: IContactDeps['send']
  log?: IContactDeps['log']
}

export const supportAgentConfig = (cfg: ISupportConfig, models: IModels): IAgentConfig => ({
  clientName: 'agent-support',
  model: models.model,
  mcpServers: {},
  tools: {},
  skills: SKILLS,
  systemPrompt: SYSTEM_PROMPT,
  // Claude Haiku 5.5 thinks adaptively by default at effort `medium`: `low` for a chat.
  thinking: 'low',
  // A visitor's message is one piece of work - load the skill, read the page, answer: no
  // planner call (one direct step with both tools and the skill readers, asked for the answer
  // itself), and no synthesizer call when that step said something. A failed step still reaches
  // the replanner, which may plan steps that repair it (`maxIterations`).
  planning: false,
  synthesize: 'auto',
  maxIterations: 3,
  maxStepsPerTask: 6,
  maxPlanSteps: 3,
  maxToolCalls: 10,
  limits: { maxTotalTokens: cfg.limits.runMaxTokens },
  toolApproval: { mode: 'autopilot' },
  compaction: { auto: true },
  logLevel: 'warn',
})

export const supportSetup = (
  cfg: ISupportConfig,
  models: IModels,
  ports: ISupportPorts,
): IAgentSetup => ({
  config: supportAgentConfig(cfg, models),
  modelOf: () => models.model as Exclude<IAgentConfig['model'], string>,
  subagents: {},
  pipelines: {},
  turnConfig: (sessionId, base) => ({
    ...base,
    tools: {
      [CONTACT_TOOL]: contactAuthorTool({
        sessionId,
        email: cfg.email,
        owner: () => ports.owner(sessionId),
        screen: (summary, message) => screenEmail(models.classifier, summary, message),
        take: ports.take,
        once: ports.once,
        release: ports.release,
        send: ports.send,
        ...(ports.log ? { log: ports.log } : {}),
      }),
      [OPEN_PAGE_TOOL]: openSitePageTool(),
    },
  }),
  createAgent: gatedCreateAgent({
    classify: (input, history) => classifyMessage(models.classifier, input, history ?? []),
  }),
  // Never steered: the classifier (the gate) reads only a fresh run's input, so text sent into a
  // running turn would reach the model unclassified. The gateway refuses `steer` too (index.ts,
  // guards.ts); this keeps the step from reading or sending anything whatever arrives.
  steering: false,
})
