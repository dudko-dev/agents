// Structured-output schemas of the native path (`agent/schemas.ts`), as the JSON Schemas the
// TypeScript core's Zod schemas produce. No `maxItems` / `minItems` (Anthropic refuses them in
// structured output): the caps are applied in code.

const _planStep = <String, Object?>{
  'type': 'object',
  'properties': {
    'description': {'type': 'string'},
    'expectedOutcome': {'type': 'string'},
    'suggestedTools': {
      'type': 'array',
      'items': {'type': 'string'},
    },
  },
  'required': ['description'],
  'additionalProperties': false,
};

const _tieredPlanStep = <String, Object?>{
  'type': 'object',
  'properties': {
    'description': {'type': 'string'},
    'expectedOutcome': {'type': 'string'},
    'suggestedTools': {
      'type': 'array',
      'items': {'type': 'string'},
    },
    'complexity': {
      'type': 'string',
      'enum': ['low', 'medium', 'high'],
    },
  },
  'required': ['description'],
  'additionalProperties': false,
};

const planSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'thought': {'type': 'string'},
    'steps': {'type': 'array', 'items': _planStep},
    'skills': {
      'type': 'array',
      'items': {'type': 'string'},
    },
  },
  'required': ['thought', 'steps'],
  'additionalProperties': false,
};

const tieredPlanSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'thought': {'type': 'string'},
    'steps': {'type': 'array', 'items': _tieredPlanStep},
    'skills': {
      'type': 'array',
      'items': {'type': 'string'},
    },
  },
  'required': ['thought', 'steps'],
  'additionalProperties': false,
};

const replanSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'decision': {
      'type': 'string',
      'enum': ['continue', 'revise', 'finish'],
    },
    'reason': {'type': 'string'},
    'plan': {
      'type': 'array',
      'items': {'type': 'string'},
    },
  },
  'required': ['decision', 'reason'],
  'additionalProperties': false,
};
