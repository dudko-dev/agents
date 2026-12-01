# CLAUDE.md

> The workspace project `studio` at `apps/studio`: Pipeline Studio, the front end of the
> pipelines executor (`examples/pipelines`), served at https://agent.dudko.dev/studio/. The root
> `CLAUDE.md` has the workspace commands and the shared rules; `README.md` is what it does.

## Rules

- **Nothing runs a model here.** The page edits, saves and starts runs on an executor; it holds no
  provider key and builds no agent. Keep it so: a run is the executor's.
- **The operator token** lives in the core's vault (`src/settings.ts`, database `agent-studio`),
  goes out only as `Authorization: Bearer` to the executor's URL (`src/executor.ts`, `credentials:
  'omit'`), never in localStorage, a cookie, a URL or a log. The e2e checks localStorage.
- **No logic of the editor or the format is re-implemented here**: the canvas is the React
  package's `PipelineEditor`, a run's state is the ui package's `pipelineStateReducer`
  (`src/run-fold.ts` adds only the executor's run-level events), documents are the ui package's
  `pipeline-format` (`definitionToDocument`, `validatePipelineDocument`). A change to what those do
  is made there.
- **The CSP** of `/studio/*` is in `apps/site/public/_headers`; `vite.config.ts` reads it for the
  preview server, and the e2e fails on a violation. No inline script, no `eval`, no frame.
- Dark only, the site's tokens (copied into `src/studio.css`); phone first - every screen at 390 px
  with no sideways scroll (the e2e checks).
- Its strings are English and its own (it is a tool page, not the chat): the editor's strings are
  the React package's `PipelineLabels`.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio
```
