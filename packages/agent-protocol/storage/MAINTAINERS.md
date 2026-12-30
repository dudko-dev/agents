# The storage contract - maintainer notes

The guide for people who use the contract is `README.md` beside this file, which is published with
the package. This file is not.

## Commands

From the repository:

```bash
pnpm --filter @dudko.dev/agent-protocol storage:conformance      # the reference, in process
pnpm --filter @dudko.dev/agent-protocol storage:merge            # write fixtures/merge/cases.json
pnpm --filter @dudko.dev/agent-protocol storage:merge:check      # fail when it is stale
pnpm --filter @dudko.dev/agent-protocol storage:search           # write fixtures/search/*.json
pnpm --filter @dudko.dev/agent-protocol storage:search:check     # fail when it is stale
pnpm --filter @dudko.dev/agent-protocol storage:backup           # write fixtures/backup (the old copies only once)
pnpm --filter @dudko.dev/agent-protocol storage:backup:check     # fail when it is stale
```

## The Flutter app's `sembast_web` database

The Flutter app opens IndexedDB `dudko-agent-demo.db` (`runAgentApp(databaseName: ...)` in
`apps/app-flutter/lib/main.dart`; the package's own default is `dudko-agent.db`,
`openAgentDatabase` in `packages/agent-flutter/lib/src/store/chat_store.dart`), through
`databaseFactoryWeb.openDatabase` (`database_web.dart`). A store on these ports gets a database of
its own, `dudko-agent-store`, which collides with none of the names in use (`agent-app*`,
`dudko-agent-vault`, ...); a one-time move reads the sembast database, writes the new one, and
leaves the old until a check passes.
