// Run the storage scenarios against a backend.
//
//   node --experimental-strip-types storage/src/cli.ts                    # the reference, in process
//   node --experimental-strip-types storage/src/cli.ts -- <harness...>    # a harness (README)
//   node --experimental-strip-types storage/src/cli.ts --scenario NAME -- <harness...>
//   node --experimental-strip-types storage/src/cli.ts --require-all -- <harness...>
//
// Exit code 0 when every scenario that ran passes, 1 when one does not. A scenario of an optional
// operation the backend does not have is skipped and named; with `--require-all` a skip fails.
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
  options: {
    scenario: { type: 'string', multiple: true },
    'require-all': { type: 'boolean' },
  },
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
  if (r.skipped) console.log(`skip ${r.scenario} (${r.skipped} is not implemented)`)
  else console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.scenario}`)
  for (const f of r.failures) console.log(`       ${f}`)
}
const skipped = reports.filter((r) => r.skipped).map((r) => r.scenario)
const ran = reports.length - skipped.length
const failed = reports.filter((r) => !r.ok).length
const rest = skipped.length > 0 ? `, ${skipped.length} skipped: ${skipped.join(', ')}` : ''
console.log(`${ran - failed}/${ran} scenarios passed${rest}`)
process.exit(failed === 0 && !(values['require-all'] && skipped.length > 0) ? 0 : 1)
