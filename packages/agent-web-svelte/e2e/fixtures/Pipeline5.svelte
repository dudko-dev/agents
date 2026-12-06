<!-- TEST-ONLY: the README's Svelte 5 pipeline example (runes), compiled by svelte/compiler at test time. -->
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  let { definition: initial, options } = $props()
  let definition = $state.raw(initial)
  const pipeline = createPipeline(definition, options)
  // A new definition object is checked again; the same one changes nothing.
  $effect(() => pipeline.update(definition))
</script>

<main>
  <h1>Svelte 5: createPipeline</h1>
  <!-- The editor's own run bar drives the run: Run / Stop, Pause / Resume with a note. -->
  <dd-pipeline-editor
    id="editor"
    value={definition}
    controller={pipeline}
    ondd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
</main>
