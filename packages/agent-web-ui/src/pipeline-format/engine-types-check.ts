// A compile-time check, nothing at run time (`tsc --noEmit` reads it; no entry imports it): the
// engine types mirrored in types.ts are the core's, both ways. A change to the core's definition
// that this format does not follow fails the typecheck here.
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import type { EnginePipelineDefinition } from './types.js'

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const same: Same<EnginePipelineDefinition, PipelineDefinition> = true
void same
