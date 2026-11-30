// The TEST-ONLY Angular app the browser tests load: a standalone component bootstrapped with JIT
// (`@angular/compiler` compiles its template in the browser - no Angular CLI, no AOT), zone-less,
// with `injectAgent` from this package's BUILT `dist`. Bundled by `e2e/page-server.ts`; the core
// and `@ai-sdk/google` come from the page's import map, as an app's own copies.
import '@angular/compiler'
import { Component, provideZonelessChangeDetection, signal } from '@angular/core'
import { bootstrapApplication } from '@angular/platform-browser'
import { defineTool, MemoryCredentialStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { injectAgent, type InjectedAgent } from '../../dist/index.js'

declare global {
  interface Window {
    /** The panel's agent, for the tests to look at (`undefined` once it was destroyed). */
    panelAgent?: InjectedAgent
    /** Every `injectAgent` result the page made, in order. */
    agents: InjectedAgent[]
    /** What the `save_note` tool wrote. */
    notes: string[]
    angularReady?: boolean
  }
}
window.agents = []
window.notes = []

/** The AI SDK's schema shape, by hand. */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

const config: BrowserAgentConfig = {
  model: { providerType: 'google', model: 'gemini-test', credentialRef: 'google' },
  credentials: new MemoryCredentialStore({ google: 'test-key' }),
  toolMode: 'native',
  toolApproval: { mode: 'ask-writes' },
  tools: {
    save_note: defineTool({
      description: 'Save a note.',
      inputSchema: anyObject as never,
      execute: async (input: { text?: string }) => {
        window.notes.push(String(input.text))
        return 'saved'
      },
    }),
  },
}

@Component({
  selector: 'agent-panel',
  template: `
    <p data-testid="status">{{ agent.status() }}</p>
    <p data-testid="flags">ready={{ agent.isReady() }} running={{ agent.isRunning() }}</p>
    <ul data-testid="messages">
      @for (m of agent.messages(); track m.id) {
        <li [attr.data-role]="m.role">{{ m.content }}</li>
      }
    </ul>
    @for (a of agent.pendingApprovals(); track a.id) {
      <div data-testid="approval">
        <code>{{ a.name }}</code>
        <button data-testid="allow" (click)="agent.approve(a.id)">Allow</button>
        <button data-testid="deny" (click)="agent.deny(a.id)">Deny</button>
      </div>
    }
    <input data-testid="box" #box />
    <button data-testid="send" [disabled]="!agent.isReady()" (click)="agent.run(box.value)">
      Send
    </button>
  `,
})
class PanelComponent {
  readonly agent = injectAgent(config)
  constructor() {
    window.panelAgent = this.agent
    window.agents.push(this.agent)
  }
}

@Component({
  selector: 'app-root',
  imports: [PanelComponent],
  template: `
    @if (shown()) {
      <agent-panel />
    }
    <button data-testid="toggle" (click)="shown.set(!shown())">Toggle</button>
  `,
})
class RootComponent {
  readonly shown = signal(true)
}

bootstrapApplication(RootComponent, { providers: [provideZonelessChangeDetection()] }).then(
  () => (window.angularReady = true),
  (error: unknown) => console.error(error),
)
