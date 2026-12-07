// The recorded graphs of orchestrated turns (`swarm_graphs`, sql/004_graphs.sql): version 1 is the
// planner's (orchestratorPlan), every later version an edit the editor's activity applied
// (orchestratorRevise). What a node visit is checked against (runOrchestratedNode): a node runs
// only if it is a node of a version recorded here for its session and turn.
//
// Written once per version (ON CONFLICT DO NOTHING) and read back: a retried activity whose result
// was lost finds what the first attempt recorded and returns THAT - never a second, different
// version under the same number.
import type { IGraphPlan } from '@dudko.dev/agent'
import type { PipelineDefinition, PipelineRevision } from '@dudko.dev/agent/pipeline-engine'
import { toJsonText } from './json.ts'
import type { IQueryable, IStatement } from './pool.ts'

export interface IGraphVersionRow {
  sessionId: string
  turn: number
  version: number
  atWave?: number
  graph: IGraphPlan
  definition: PipelineDefinition
  revision?: PipelineRevision
}

export const recordGraphSql = (row: IGraphVersionRow): IStatement => ({
  text:
    'INSERT INTO swarm_graphs (session_id, turn, version, at_wave, graph, definition, revision) ' +
    'VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb) ' +
    'ON CONFLICT (session_id, turn, version) DO NOTHING',
  values: [
    row.sessionId,
    row.turn,
    row.version,
    row.atWave ?? null,
    toJsonText(row.graph),
    toJsonText(row.definition),
    row.revision ? toJsonText(row.revision) : null,
  ],
})

export const graphVersionSql = (sessionId: string, turn: number, version: number): IStatement => ({
  text:
    'SELECT version, at_wave, graph, definition, revision FROM swarm_graphs ' +
    'WHERE session_id = $1 AND turn = $2 AND version = $3',
  values: [sessionId, turn, version],
})

interface IGraphDbRow {
  version: number
  at_wave: number | null
  graph: IGraphPlan
  definition: PipelineDefinition
  revision: PipelineRevision | null
}

const rowOf = (sessionId: string, turn: number, r: IGraphDbRow): IGraphVersionRow => ({
  sessionId,
  turn,
  version: r.version,
  ...(r.at_wave !== null ? { atWave: r.at_wave } : {}),
  graph: r.graph,
  definition: r.definition,
  ...(r.revision ? { revision: r.revision } : {}),
})

export interface IGraphStore {
  // Records the version unless it is on record already; either way returns what IS on record.
  record: (row: IGraphVersionRow) => Promise<IGraphVersionRow>
  version: (
    sessionId: string,
    turn: number,
    version: number,
  ) => Promise<IGraphVersionRow | undefined>
}

export const createGraphStore = (db: IQueryable): IGraphStore => {
  const version = async (
    sessionId: string,
    turn: number,
    v: number,
  ): Promise<IGraphVersionRow | undefined> => {
    const { text, values } = graphVersionSql(sessionId, turn, v)
    const r = (await db.query<IGraphDbRow>(text, values)).rows[0]
    return r ? rowOf(sessionId, turn, r) : undefined
  }
  return {
    version,
    record: async (row) => {
      const { text, values } = recordGraphSql(row)
      await db.query(text, values)
      const stored = await version(row.sessionId, row.turn, row.version)
      if (!stored) {
        throw new Error(`graph version ${row.version} of turn ${row.turn} was not recorded`)
      }
      return stored
    },
  }
}
