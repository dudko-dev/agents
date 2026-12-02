// The pipeline definition format as a zod schema: what this executor parses a saved document with,
// before the format's full check (`validatePipelineDocument` of @dudko.dev/agent-web-ui: the
// graph's references, routes, secret values) and the core's engine check (`validatePipeline`).
// The format's source of truth is that module (it imports nothing, so the editor in the browser and
// this Worker share it; the ui package takes no zod at run time). This schema mirrors it, and
// tests/format.test.ts holds the two to the same verdicts on the shared fixtures and to the same
// shape as its JSON Schema (`pipelineDocumentJsonSchema`).
import {
  PIPELINE_EDGE_ID_PATTERN,
  PIPELINE_FORMAT,
  PIPELINE_FORMAT_LIMITS as L,
  PIPELINE_MODEL_PATTERN,
  PIPELINE_NAME_PATTERN,
  PIPELINE_NODE_ID_PATTERN,
  PIPELINE_SCHEMA_VERSION,
  PIPELINE_SERVER_NAME_PATTERN,
  PIPELINE_TOOL_NAME_PATTERN,
  SECRET_NAME,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { z } from 'zod'

const names = (re: RegExp, max: number) =>
  z
    .array(z.string().regex(re))
    .max(max)
    .refine((a) => new Set(a).size === a.length, 'names must be unique')

const route = z.strictObject({
  label: z.string().min(1).max(L.routeLabelChars),
  description: z.string().max(L.descriptionChars).optional(),
})

export const pipelineConditionZod = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('always') }),
  z.strictObject({ kind: z.literal('otherwise') }),
  z.strictObject({
    kind: z.literal('contains'),
    text: z.string().min(1).max(L.conditionTextChars),
    caseSensitive: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('matches'),
    pattern: z.string().min(1).max(L.conditionTextChars),
    flags: z
      .string()
      .regex(/^[imsu]{0,4}$/)
      .refine((f) => new Set(f).size === f.length, 'a flag is repeated')
      .optional(),
  }),
  z.strictObject({ kind: z.literal('route'), label: z.string().min(1).max(L.routeLabelChars) }),
])

const node = z.strictObject({
  id: z.string().regex(PIPELINE_NODE_ID_PATTERN),
  name: z.string().max(L.titleChars).optional(),
  instructions: z.string().max(L.instructionsChars).optional(),
  model: z.string().regex(PIPELINE_MODEL_PATTERN).optional(),
  tools: names(PIPELINE_TOOL_NAME_PATTERN, L.maxNamesPerList).optional(),
  mcpServers: names(PIPELINE_SERVER_NAME_PATTERN, L.maxNamesPerList).optional(),
  skills: names(PIPELINE_TOOL_NAME_PATTERN, L.maxNamesPerList).optional(),
  secrets: names(SECRET_NAME, L.maxSecretsPerNode).optional(),
  routes: z.array(route).max(L.maxRoutes).optional(),
  join: z.enum(['all', 'any']).optional(),
  settings: z.record(z.string(), z.json()).optional(),
  position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
})

const edge = z.strictObject({
  id: z.string().regex(PIPELINE_EDGE_ID_PATTERN),
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
  when: pipelineConditionZod.optional(),
})

export const pipelineDocumentZod = z.strictObject({
  $schema: z.string().max(500).optional(),
  format: z.literal(PIPELINE_FORMAT),
  schemaVersion: z.literal(PIPELINE_SCHEMA_VERSION),
  name: z.string().regex(PIPELINE_NAME_PATTERN),
  title: z.string().max(L.titleChars).optional(),
  description: z.string().max(L.descriptionChars).optional(),
  entry: z.string().min(1).max(64),
  limits: z
    .strictObject({
      maxNodeVisits: z.number().int().min(1).max(L.maxNodeVisits).optional(),
      maxRuns: z.number().int().min(1).max(L.maxRuns).optional(),
      onLimit: z.enum(['continue', 'stop']).optional(),
    })
    .optional(),
  nodes: z.array(node).min(1).max(L.maxNodes),
  edges: z.array(edge).max(L.maxEdges),
})

export type PipelineDocumentZod = z.infer<typeof pipelineDocumentZod>

// zod's issues as the format's: a JSON Pointer and a sentence.
export const zodIssues = (error: z.ZodError): { path: string; code: string; message: string }[] =>
  error.issues.map((i) => ({
    path: i.path.map((p) => `/${String(p).replace(/~/g, '~0').replace(/\//g, '~1')}`).join(''),
    code: i.code,
    message: i.message,
  }))
