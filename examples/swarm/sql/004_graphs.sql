-- The Orchestrator mode: the graph versions of an orchestrated turn, as the swarm RECORDED them -
-- version 1 by the planner's activity (orchestratorPlan), every later one by an edit the editor's
-- activity applied (orchestratorRevise). A node visit runs only a node of a version recorded here
-- for its session and turn, byte for byte (runOrchestratedNode): a workflow input cannot add a
-- node, a tool, a model or an instruction the core did not check. Written once per version: a
-- retried activity finds its version here and returns it instead of asking the model again.
-- Never edit this file once applied: add the next one (005_...).
CREATE TABLE swarm_graphs (
  session_id text NOT NULL,
  turn integer NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  -- The pause (the engine's wave) the edit was applied at; NULL for the planner's version 1.
  at_wave integer,
  -- The graph as the core's planner / editor wrote it (what the editor is shown next time).
  graph jsonb NOT NULL,
  -- The definition the engine runs (the core's portable definition: every node names its tools).
  definition jsonb NOT NULL,
  -- The revision the engine was handed at `at_wave` (NULL for version 1).
  revision jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, turn, version)
);
