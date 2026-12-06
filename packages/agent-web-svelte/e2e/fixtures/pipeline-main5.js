// TEST-ONLY entry (Svelte 5): the pipeline page - createPipeline shown in <dd-pipeline-editor>.
import { mount } from 'svelte'
import Pipeline from './Pipeline5.svelte'
import { definition, runNode } from './pipeline-host.js'

mount(Pipeline, {
  target: document.getElementById('root'),
  props: { definition, options: { runNode } },
})
window.svelteMajor = 5
