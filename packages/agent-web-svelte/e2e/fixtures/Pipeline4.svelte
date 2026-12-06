<!-- TEST-ONLY: the README's Svelte 4 pipeline example, compiled by Svelte 4's compiler at test time. -->
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  export let definition
  export let options
  const pipeline = createPipeline(definition, options)
  const { paused, held } = pipeline
  // A new definition object is checked again; the same one changes nothing.
  $: pipeline.update(definition)
  let note = ''
</script>

<main>
  <h1>Svelte 4: createPipeline</h1>
  <dd-pipeline-editor
    id="editor"
    value={definition}
    state={$pipeline}
    on:dd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
  <div class="bar">
    <button id="run" disabled={$pipeline.isRunning} on:click={() => pipeline.run('Go')}>Run</button>
    <button id="pause" disabled={!$pipeline.isRunning} on:click={pipeline.pause}>Pause</button>
    <input id="note" aria-label="Note" bind:value={note} />
    <button id="resume" disabled={!$paused} on:click={() => pipeline.resume(note)}>Resume</button>
  </div>
  <p id="status">{$pipeline.status}</p>
  <p id="paused">{$paused ? 'paused' : ''}</p>
  <p id="held">{$held.join(',')}</p>
  <p id="answer">{$pipeline.result?.text ?? ''}</p>
</main>
