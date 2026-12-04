// The format as a JSON Schema (draft 2020-12): for editors, other languages and tools that check
// JSON against a schema. It describes the SHAPE; `validatePipelineDocument` is the full check
// (references between nodes and edges, routes, secret values), which a schema cannot express.
// `examples/pipelines` holds its zod schema to this one (tests/format.test.ts there).
import {
  PIPELINE_EDGE_ID_PATTERN,
  PIPELINE_FORMAT_LIMITS as L,
  PIPELINE_MODEL_PATTERN,
  PIPELINE_NAME_PATTERN,
  PIPELINE_NODE_ID_PATTERN,
  PIPELINE_SERVER_NAME_PATTERN,
  PIPELINE_TOOL_NAME_PATTERN,
} from './validate.js'
import { NODE_AGENT_SETTINGS_LIMITS, PIPELINE_NODE_THINKING } from './agent-settings.js'
import { SECRET_NAME } from './secrets.js'
import { PIPELINE_FORMAT, PIPELINE_SCHEMA_VERSION } from './types.js'

const src = (re: RegExp): string => re.source

const names = (re: RegExp, max: number) => ({
  type: 'array',
  maxItems: max,
  uniqueItems: true,
  items: { type: 'string', pattern: src(re) },
})

/** `$id` of the schema: a name, not a URL to fetch. */
export const PIPELINE_DOCUMENT_SCHEMA_ID = `urn:dudko-dev:agent-pipeline:${PIPELINE_SCHEMA_VERSION}`

export const pipelineDocumentJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: PIPELINE_DOCUMENT_SCHEMA_ID,
  title: 'Pipeline definition',
  description:
    'A pipeline of agents: nodes, edges with conditions as data, and references to tools, MCP servers, skills, models and secrets by name. Never a secret value.',
  type: 'object',
  additionalProperties: false,
  required: ['format', 'schemaVersion', 'name', 'entry', 'nodes', 'edges'],
  properties: {
    $schema: { type: 'string', maxLength: 500 },
    format: { const: PIPELINE_FORMAT },
    schemaVersion: { const: PIPELINE_SCHEMA_VERSION },
    name: { type: 'string', pattern: src(PIPELINE_NAME_PATTERN) },
    title: { type: 'string', maxLength: L.titleChars },
    description: { type: 'string', maxLength: L.descriptionChars },
    entry: { type: 'string', minLength: 1, maxLength: 64 },
    limits: {
      type: 'object',
      additionalProperties: false,
      properties: {
        maxNodeVisits: { type: 'integer', minimum: 1, maximum: L.maxNodeVisits },
        maxRuns: { type: 'integer', minimum: 1, maximum: L.maxRuns },
        onLimit: { enum: ['continue', 'stop'] },
      },
    },
    nodes: { type: 'array', minItems: 1, maxItems: L.maxNodes, items: { $ref: '#/$defs/node' } },
    edges: { type: 'array', maxItems: L.maxEdges, items: { $ref: '#/$defs/edge' } },
  },
  $defs: {
    node: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', pattern: src(PIPELINE_NODE_ID_PATTERN) },
        name: { type: 'string', maxLength: L.titleChars },
        instructions: { type: 'string', maxLength: L.instructionsChars },
        model: { type: 'string', pattern: src(PIPELINE_MODEL_PATTERN) },
        tools: names(PIPELINE_TOOL_NAME_PATTERN, L.maxNamesPerList),
        mcpServers: names(PIPELINE_SERVER_NAME_PATTERN, L.maxNamesPerList),
        skills: names(PIPELINE_TOOL_NAME_PATTERN, L.maxNamesPerList),
        secrets: names(SECRET_NAME, L.maxSecretsPerNode),
        routes: { type: 'array', maxItems: L.maxRoutes, items: { $ref: '#/$defs/route' } },
        join: { enum: ['all', 'any'] },
        settings: {
          type: 'object',
          properties: {
            agent: {
              description:
                "How the node's agent runs (agent-settings.ts): absent fields are the runner's defaults.",
              type: 'object',
              properties: {
                maxOutputTokens: {
                  type: 'integer',
                  minimum: 0,
                  maximum: NODE_AGENT_SETTINGS_LIMITS.maxOutputTokens,
                },
                maxSteps: {
                  type: 'integer',
                  minimum: 1,
                  maximum: NODE_AGENT_SETTINGS_LIMITS.maxSteps,
                },
                thinking: { enum: [...PIPELINE_NODE_THINKING] },
                temperature: {
                  type: 'number',
                  minimum: 0,
                  maximum: NODE_AGENT_SETTINGS_LIMITS.temperature,
                },
                planning: { type: 'boolean' },
                synthesize: { type: 'boolean' },
              },
              additionalProperties: false,
            },
          },
        },
        position: {
          type: 'object',
          additionalProperties: false,
          required: ['x', 'y'],
          properties: { x: { type: 'number' }, y: { type: 'number' } },
        },
      },
    },
    route: {
      type: 'object',
      additionalProperties: false,
      required: ['label'],
      properties: {
        label: { type: 'string', minLength: 1, maxLength: L.routeLabelChars },
        description: { type: 'string', maxLength: L.descriptionChars },
      },
    },
    edge: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'from', 'to'],
      properties: {
        id: { type: 'string', pattern: src(PIPELINE_EDGE_ID_PATTERN) },
        from: { type: 'string', minLength: 1, maxLength: 64 },
        to: { type: 'string', minLength: 1, maxLength: 64 },
        when: { $ref: '#/$defs/condition' },
      },
    },
    condition: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['kind'],
          properties: { kind: { const: 'always' } },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['kind'],
          properties: { kind: { const: 'otherwise' } },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'text'],
          properties: {
            kind: { const: 'contains' },
            text: { type: 'string', minLength: 1, maxLength: L.conditionTextChars },
            caseSensitive: { type: 'boolean' },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'pattern'],
          properties: {
            kind: { const: 'matches' },
            pattern: { type: 'string', minLength: 1, maxLength: L.conditionTextChars },
            flags: { type: 'string', pattern: '^[imsu]{0,4}$' },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'label'],
          properties: {
            kind: { const: 'route' },
            label: { type: 'string', minLength: 1, maxLength: L.routeLabelChars },
          },
        },
      ],
    },
  },
} as const
