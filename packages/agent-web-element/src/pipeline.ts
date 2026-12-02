/**
 * `@dudko.dev/agent-web-element/pipeline` - importing it defines `<dd-pipeline-editor>` (unless the
 * page already has that tag: it is never redefined). The class and `definePipelineEditor` (another
 * tag name) are exported too. The editor only: it runs nothing.
 */
import { definePipelineEditor } from './pipeline-element.js'

export * from './pipeline-element.js'
export { PIPELINE_CSS, pipelineHostCss, shadowPipelineCss } from './pipeline-styles.js'

definePipelineEditor()
