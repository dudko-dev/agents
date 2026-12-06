// TEST-ONLY entry (Svelte 4): the pipeline page - createPipeline shown in <dd-pipeline-editor>.
import Pipeline from './Pipeline4.svelte'
import { definition, runNode } from './pipeline-host.js'

new Pipeline({
  target: document.getElementById('root'),
  props: { definition, options: { runNode } },
})
window.svelteMajor = 4
