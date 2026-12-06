<!-- TEST-ONLY: the README's Svelte 4 pipeline example, compiled by Svelte 4's compiler at test time. -->
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  export let definition
  export let options
  const pipeline = createPipeline(definition, options)
  // A new definition object is checked again; the same one changes nothing.
  $: pipeline.update(definition)
</script>

<main>
  <h1>Svelte 4: createPipeline</h1>
  <!-- The editor's own run bar drives the run: Run / Stop, Pause / Resume with a note. -->
  <dd-pipeline-editor
    id="editor"
    value={definition}
    controller={pipeline}
    on:dd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
</main>
