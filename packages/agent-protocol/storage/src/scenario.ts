// A storage scenario: operations in order, each with what it must answer. Plain JSON, so a
// backend in any language reads the same files; the matchers are the package's own
// (src/matchers.ts): `$present`, `$absent`, `$type`, `$oneOf`, `$contains`, `$var`, `$gte`,
// `$includes`. An object matches when every key it names does (keys it does not name are free),
// an array must have the same length, a primitive must be equal.
//
// Three macros (macros.ts) keep files small: `$bytes`, `$repeat`, `$file`.
//
// The runner (runner.ts) does more than the steps say:
//   - arguments and answers are checked against spec/ports.json and spec/model.schema.json;
//   - a step that fails (`error`) must have changed NOTHING: a dump before and after are equal;
//   - at the end a dump is checked against the model's invariants (invariants.ts).

export interface IStorageStep {
  // An operation of spec/ports.json (`chats.put`, `blobs.collect`, `clock.set`...).
  op: string
  // Its arguments; `{ "$var": name }` anywhere stands for a value captured earlier.
  args?: Record<string, unknown>
  // What the answer must match (the step must succeed).
  expect?: unknown
  // The step must fail with this error code (and, when given, a message that matches).
  error?: { code: string; message?: unknown }
  // Name -> dotted path into the answer, kept for later steps' `$var`.
  capture?: Record<string, string>
  // Send the arguments as they are, unchecked against the schema (to try the ones it forbids).
  raw?: boolean
  // For a person reading a failure.
  note?: string
}

export interface IStorageScenario {
  protocolVersion: string
  name: string
  description: string
  // An operation a backend may not have: when the backend answers one of its steps with
  // `invalid_argument` "not implemented: <op>", the scenario is reported as skipped, not failed.
  // The scenario's first call of it comes before anything only a backend with it would answer.
  optional?: string
  steps: IStorageStep[]
}
