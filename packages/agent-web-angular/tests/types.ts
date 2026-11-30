// A type-level test, typechecked (`typecheck`) and never run: an Angular app's code using the
// package as the README shows - a standalone component with a decorator, `injectAgent` in a field
// initializer, a config Signal, the server's `injector` option - against Angular's own types and
// the package's built `.d.ts`.
import {
  Component,
  Injectable,
  Injector,
  computed,
  inject,
  signal,
  type Signal,
} from '@angular/core'
import type { Agent, BrowserAgentConfig, ToolApprovalMode } from '@dudko.dev/agent-web'
import type { ApprovalView, ChatMessage } from '@dudko.dev/agent-web-ui'
import type { PendingQuestion } from '@dudko.dev/agent-web-ui'
import {
  injectAgent,
  type AgentController,
  type AgentControllerSnapshot,
  type InjectedAgent,
  type RunGoalOptions,
} from '../dist/index.js'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const expect = <T extends true>(): T => true as T

const config: BrowserAgentConfig = {
  model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
}

@Component({
  selector: 'app-assistant',
  standalone: true,
  template: `@for (m of agent.messages(); track m.id) {
    <p>{{ m.content }}</p>
  }`,
})
export class AssistantComponent {
  readonly agent = injectAgent(config, { autoStart: true, onEvent: () => {} })
  readonly model = signal('gemini-3.5-flash')
  readonly config = computed<BrowserAgentConfig>(() => ({
    model: { providerType: 'google', model: this.model(), credentialRef: 'google' },
  }))
  readonly changing = injectAgent(this.config)

  send(text: string): void {
    if (!this.agent.send(text)) void this.agent.run(text, { label: text } satisfies RunGoalOptions)
  }
}

@Injectable({ providedIn: 'root' })
export class AgentService {
  readonly agent: InjectedAgent = injectAgent(config, { injector: inject(Injector) })
}

declare const a: InjectedAgent
expect<Equal<typeof a.state, Signal<AgentControllerSnapshot>>>()
expect<Equal<typeof a.isReady, Signal<boolean>>>()
expect<Equal<typeof a.isRunning, Signal<boolean>>>()
expect<Equal<typeof a.messages, Signal<ChatMessage[]>>>()
expect<Equal<typeof a.pendingApprovals, Signal<ApprovalView[]>>>()
expect<Equal<typeof a.pendingQuestions, Signal<PendingQuestion[]>>>()
expect<Equal<typeof a.approvalMode, Signal<ToolApprovalMode>>>()
expect<Equal<typeof a.agent, Signal<Agent | undefined>>>()
expect<Equal<typeof a.controller, AgentController | undefined>>()
expect<
  Equal<ReturnType<typeof a.status>, 'idle' | 'initializing' | 'ready' | 'running' | 'error'>
>()
// @ts-expect-error a signal is read-only: no `set`
a.state.set
// @ts-expect-error the config is a BrowserAgentConfig or a Signal of one
injectAgent(42)
