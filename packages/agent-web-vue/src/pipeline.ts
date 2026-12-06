// `@dudko.dev/agent-web-vue/pipeline`: a pipeline run (`@dudko.dev/agent-web-ui/pipeline`'s
// `createPipelineRunController`) as Vue 3 state. Its own entry: it imports the core's pipeline API
// (through the ui package's `./pipeline`), which a chat does not need. The editor for Vue is
// `<dd-pipeline-editor>` (`@dudko.dev/agent-web-element/pipeline`).
export {
  PIPELINE_KEY,
  injectPipeline,
  providePipeline,
  usePipeline,
  type UsePipelineOptions,
  type UsePipelineReturn,
} from './use-pipeline.js'
export {
  createInitialPipelineRunSnapshot,
  pipelineNodeView,
} from '@dudko.dev/agent-web-ui/pipeline'
export type {
  PipelineControllerRunOptions,
  PipelineRunActions,
  PipelineRunController,
  PipelineRunControllerOptions,
  PipelineRunSnapshot,
  PipelineUiState,
  PipelineNodeView,
} from '@dudko.dev/agent-web-ui/pipeline'
