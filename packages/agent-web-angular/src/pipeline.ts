// `@dudko.dev/agent-web-angular/pipeline`: a pipeline run as Angular signals. Its own entry: it
// imports the core's pipeline API (through the ui package's `./pipeline`), which a chat does not
// need. The editor for Angular is `<dd-pipeline-editor>` (`@dudko.dev/agent-web-element/pipeline`,
// with `CUSTOM_ELEMENTS_SCHEMA`).
export {
  injectPipeline,
  type InjectPipelineOptions,
  type InjectedPipeline,
} from './inject-pipeline.js'
export { pipelineNodeView } from '@dudko.dev/agent-web-ui/pipeline'
export type {
  PipelineControllerRunOptions,
  PipelineNodeView,
  PipelineRunActions,
  PipelineRunController,
  PipelineRunControllerOptions,
  PipelineRunSnapshot,
  PipelineUiState,
} from '@dudko.dev/agent-web-ui/pipeline'
