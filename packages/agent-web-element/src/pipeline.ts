/**
 * `@dudko.dev/agent-web-element/pipeline` - importing it defines `<dd-pipeline-editor>` (unless the
 * page already has that tag: it is never redefined). The class and `definePipelineEditor` (another
 * tag name) are exported too. It drives a run only through the `controller` a page hands it.
 */
import { definePipelineEditor } from './pipeline-element.js'

export * from './pipeline-element.js'
export { PIPELINE_CSS, pipelineHostCss, shadowPipelineCss } from './pipeline-styles.js'

definePipelineEditor()
