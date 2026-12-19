// Run the storage scenarios against a backend.
//
//   node --experimental-strip-types storage/src/cli.ts                    # the reference, in process
//   node --experimental-strip-types storage/src/cli.ts -- <harness...>    # a harness (README)
//   node --experimental-strip-types storage/src/cli.ts --scenario NAME -- <harness...>
//
// Exit code 0 when every scenario passes, 1 when one does not.
import { parseArgs } from 'node:util'
import { createMemoryBackend } from '../reference/memory.ts'
import { loadStorageScenarios } from './paths.ts'
import { createProcessBackend } from './process-backend.ts'
import { runStorageScenarios } from './runner.ts'

const dash = process.argv.indexOf('--')
const own = dash === -1 ? process.argv.slice(2) : process.argv.slice(2, dash)
const harness = dash === -1 ? [] : process.argv.slice(dash + 1)
const { values } = parseArgs({
  args: own,
  options: { scenario: { type: 'string', multiple: true } },
})

const all = loadStorageScenarios()
const only = values.scenario ?? []
const scenarios = only.length > 0 ? all.filter((s) => only.includes(s.name)) : all
if (scenarios.length === 0) {
  console.error(`no such scenario; there are: ${all.map((s) => s.name).join(', ')}`)
  process.exit(2)
}

const make =
  harness.length > 0
    ? () => createProcessBackend(harness[0]!, harness.slice(1))
    : () => createMemoryBackend()
const reports = await runStorageScenarios(make, scenarios)
for (const r of reports) {
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.scenario}`)
  for (const f of r.failures) console.log(`       ${f}`)
}
const failed = reports.filter((r) => !r.ok).length
console.log(`${reports.length - failed}/${reports.length} scenarios passed`)
process.exit(failed === 0 ? 0 : 1)
