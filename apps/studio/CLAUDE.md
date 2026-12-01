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
- **The token is bound to its address** (security boundary - a change needs a test and a
  mutation check): the vault keeps ONE record `{ url, token }` (`src/settings.ts`), and
  `src/binding.ts` hands the token out for that exact origin only (`tokenForAddress`). An address
  in localStorage that is not the record's is never sent it (`startupDecision`: ask, don't
  connect; the form drops a filled-in token when the address changes). `tests/binding.test.ts`
  and the e2e ("the saved token goes to its own address only") pin it.
- **A run's stream ending is not the run's end** unless the run says it is over
  (`executor.ts`'s `follow`): a drop re-reads the run and reconnects from the last event; a 401 /
  403 stops for good (`onUnauthorised`: the page says Not authorised). `tests/executor.test.ts`.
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
