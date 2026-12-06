// The TEST-ONLY Angular page of the pipeline: `injectPipeline` (this package's BUILT `dist`,
// `./pipeline`) shown in `<dd-pipeline-editor>` (the element's `./pipeline`, with
// `CUSTOM_ELEMENTS_SCHEMA`): the definition as its `value`, the run's snapshot as its `state`, its
// `dd-pipeline-change` back into the definition. A standalone component bootstrapped with JIT,
// zone-less. The run is scripted (`runNode`): a node answers when the test calls
// `window.finish(id)`; `window.requests` keeps what each node was asked.
import '@angular/compiler'
import '@dudko.dev/agent-web-element/pipeline'
import {
  CUSTOM_ELEMENTS_SCHEMA,
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import { bootstrapApplication } from '@angular/platform-browser'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import { injectPipeline } from '../../dist/pipeline.js'

declare global {
  interface Window {
    finish: (id: string) => void
    requests: Record<string, string>
    angularReady?: boolean
  }
}

const waiting = new Map<string, () => void>()
window.requests = {}
window.finish = (id) => waiting.get(id)?.()

const runNode = async (node: { id: string }, input: PipelineNodeInput) => {
  window.requests[node.id] = input.request
  await new Promise<void>((resolve) => waiting.set(node.id, resolve))
  waiting.delete(node.id)
  return { text: `${node.id} done` }
}

const DEFINITION: PipelineDefinition = {
  version: 1,
  name: 'Release notes',
  entry: 'writer',
  nodes: [
    { id: 'writer', name: 'Writer', position: { x: 0, y: 0 } },
    { id: 'reviewer', name: 'Reviewer', position: { x: 320, y: 0 } },
  ],
  edges: [{ id: 'e1', from: 'writer', to: 'reviewer' }],
}

@Component({
  selector: 'app-root',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <main>
      <h1>Angular: injectPipeline</h1>
      <dd-pipeline-editor
        id="editor"
        [value]="definition()"
        [state]="pipeline.state()"
        (dd-pipeline-change)="definition.set($any($event).detail.value)"
      ></dd-pipeline-editor>
      <div class="bar">
        <button id="run" [disabled]="pipeline.isRunning()" (click)="pipeline.run('Go')">Run</button>
        <button id="pause" [disabled]="!pipeline.isRunning()" (click)="pipeline.pause()">
          Pause
        </button>
        <input id="note" aria-label="Note" #note />
        <button id="resume" [disabled]="!pipeline.paused()" (click)="pipeline.resume(note.value)">
          Resume
        </button>
      </div>
      <p id="status">{{ pipeline.status() }}</p>
      <p id="paused">{{ pipeline.paused() ? 'paused' : '' }}</p>
      <p id="held">{{ pipeline.held().join(',') }}</p>
      <p id="answer">{{ pipeline.result()?.text ?? '' }}</p>
    </main>
  `,
})
class PipelinePage {
  readonly definition = signal(DEFINITION)
  readonly pipeline = injectPipeline(this.definition, { runNode })
}

bootstrapApplication(PipelinePage, { providers: [provideZonelessChangeDetection()] }).then(
  () => (window.angularReady = true),
  (error: unknown) => console.error(error),
)
