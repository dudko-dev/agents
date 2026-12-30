// The CORE conformance runner: every scenario of conformance/core/scenarios against a HARNESS - a
// command that runs one agent core on a scenario (the contract: src/core-scenario.ts; README,
// "Core conformance"). The runner serves the scripted model itself.
//
//   node --experimental-strip-types conformance/core-runner.ts \
//     --harness "node --experimental-strip-types conformance/core/harness-node.ts" \
//     [--only <name>[,<name>]] [--json] [--timeout <ms>] [--verbose]
//
// Prints pass / fail per scenario (and, with --verbose, the events of a failed one); exits 1 when
// one fails.
import { commandExit, coreCommand } from '../src/commands.ts'
import { isMainModule } from '../src/is-main.ts'
import { runCoreConformance as run, type ICoreRunAllOptions } from '../src/run-core.ts'
import { testMcp } from './core/test-mcp.ts'

export { CORE_SCENARIOS_DIR, loadCoreScenarios, type ICoreRunAllOptions } from '../src/run-core.ts'

// The repository's runner: the package's, with the test MCP servers for the scenarios that need one.
export const runCoreConformance = (o: ICoreRunAllOptions): ReturnType<typeof run> =>
  run({ mcp: testMcp, ...o })

if (isMainModule(import.meta.url)) commandExit(coreCommand(process.argv.slice(2), testMcp))
