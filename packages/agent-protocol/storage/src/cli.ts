// Run the storage scenarios against a backend.
//
//   node --experimental-strip-types storage/src/cli.ts                    # the reference, in process
//   node --experimental-strip-types storage/src/cli.ts -- <harness...>    # a harness (README)
//   node --experimental-strip-types storage/src/cli.ts --scenario NAME -- <harness...>
//   node --experimental-strip-types storage/src/cli.ts --require-all -- <harness...>
//
// Exit code 0 when every scenario that ran passes, 1 when one does not. A scenario of an optional
// operation the backend does not have is skipped and named; with `--require-all` a skip fails.
import { commandExit, storageCommand } from '../../src/commands.ts'

commandExit(storageCommand(process.argv.slice(2)))
