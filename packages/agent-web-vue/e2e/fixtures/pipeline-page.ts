import { createApp, defineComponent, h, shallowRef } from 'vue'
import '@dudko.dev/agent-web-element/pipeline'
import type { PipelineDefinition, PipelineNodeInput } from '@dudko.dev/agent-web'
import { usePipeline } from '../../dist/pipeline.js'

/**
 * A TEST-ONLY page: `usePipeline` (this package's `dist`, `./pipeline`) shown in
 * `<dd-pipeline-editor>` (the element's `./pipeline`): the definition as its `value`, the run's
 * snapshot as its `state`, its `dd-pipeline-change` back into the definition. The run is scripted
 * (`runNode`): a node answers when the test calls `window.finish(id)`; `window.requests` keeps what
 * each node was asked. Bundled by `page-server.ts` for the test alone, never deployed.
 */

declare global {
  interface Window {
    finish: (id: string) => void
    requests: Record<string, string>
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

const Page = defineComponent({
  setup() {
    const definition = shallowRef(DEFINITION)
    const pipeline = usePipeline(definition, { runNode })
    const note = shallowRef('')
    return () =>
      h('main', [
        h('h1', 'Vue: usePipeline'),
        h('dd-pipeline-editor', {
          id: 'editor',
          value: definition.value,
          state: pipeline.state.value,
          'onDd-pipeline-change': (e: CustomEvent<{ value: PipelineDefinition }>) =>
            (definition.value = e.detail.value),
        }),
        h('div', { class: 'bar' }, [
          h(
            'button',
            { id: 'run', disabled: pipeline.isRunning.value, onClick: () => pipeline.run('Go') },
            'Run',
          ),
          h(
            'button',
            { id: 'pause', disabled: !pipeline.isRunning.value, onClick: () => pipeline.pause() },
            'Pause',
          ),
          h('input', {
            id: 'note',
            'aria-label': 'Note',
            value: note.value,
            onInput: (e: Event) => (note.value = (e.target as HTMLInputElement).value),
          }),
          h(
            'button',
            {
              id: 'resume',
              disabled: !pipeline.paused.value,
              onClick: () => pipeline.resume(note.value),
            },
            'Resume',
          ),
        ]),
        h('p', { id: 'status' }, pipeline.status.value),
        h('p', { id: 'paused' }, pipeline.paused.value ? 'paused' : ''),
        h('p', { id: 'held' }, pipeline.held.value.join(',')),
        h('p', { id: 'answer' }, pipeline.result.value?.text ?? ''),
      ])
  },
})

createApp(Page).mount(document.getElementById('app')!)
