// The chat-merge fixtures of the contract (fixtures/merge/cases.json) as scenarios, run against the
// browser harness: each case stores a chat, saves a view with `messages.saveChat` and expects what
// the fixture answers (`mergeCaseScenarios`, the same list the contract's own tests run).
//
//   node --experimental-strip-types tool/merge-cases.ts
import { mergeCaseScenarios } from '../../agent-protocol/storage/src/merge-cases.ts'
import { createProcessBackend } from '../../agent-protocol/storage/src/process-backend.ts'
import { runStorageScenarios } from '../../agent-protocol/storage/src/runner.ts'

const here = new URL('.', import.meta.url).pathname
const scenarios = mergeCaseScenarios()
const reports = await runStorageScenarios(
  () =>
    createProcessBackend('node', [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      `${here}browser-harness.ts`,
    ]),
  scenarios,
)
for (const r of reports) {
  if (!r.ok) {
    console.log(`FAIL ${r.scenario}`)
    for (const f of r.failures) console.log(`       ${f}`)
  }
}
const failed = reports.filter((r) => !r.ok).length
console.log(`${reports.length - failed}/${reports.length} merge cases passed`)
process.exit(failed === 0 ? 0 : 1)
