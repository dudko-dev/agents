<!-- TEST-ONLY: the README's Svelte 5 pipeline example (runes), compiled by svelte/compiler at test time. -->
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  let { definition: initial, options } = $props()
  let definition = $state.raw(initial)
  const pipeline = createPipeline(definition, options)
  const { paused, held } = pipeline
  // A new definition object is checked again; the same one changes nothing.
  $effect(() => pipeline.update(definition))
  let note = $state('')
</script>

<main>
  <h1>Svelte 5: createPipeline</h1>
  <dd-pipeline-editor
    id="editor"
    value={definition}
    state={$pipeline}
    ondd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
  <div class="bar">
    <button id="run" disabled={$pipeline.isRunning} onclick={() => pipeline.run('Go')}>Run</button>
    <button id="pause" disabled={!$pipeline.isRunning} onclick={pipeline.pause}>Pause</button>
    <input id="note" aria-label="Note" bind:value={note} />
    <button id="resume" disabled={!$paused} onclick={() => pipeline.resume(note)}>Resume</button>
  </div>
  <p id="status">{$pipeline.status}</p>
  <p id="paused">{$paused ? 'paused' : ''}</p>
  <p id="held">{$held.join(',')}</p>
  <p id="answer">{$pipeline.result?.text ?? ''}</p>
</main>
