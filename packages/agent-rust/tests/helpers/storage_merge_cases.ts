// The chat-merge fixtures of the storage contract (fixtures/merge/cases.json) as scenarios, run
// against a harness: each case stores a chat, saves a view with `messages.saveChat` and expects
// what the fixture answers (`mergeCaseScenarios`, the list the contract's own tests run).
//
//   node --experimental-strip-types tests/helpers/storage_merge_cases.ts <harness>
import { mergeCaseScenarios } from '../../../agent-protocol/storage/src/merge-cases.ts'
import { createProcessBackend } from '../../../agent-protocol/storage/src/process-backend.ts'
import { runStorageScenarios } from '../../../agent-protocol/storage/src/runner.ts'

const harness = process.argv[2]
if (!harness) throw new Error('usage: storage_merge_cases.ts <harness>')
const reports = await runStorageScenarios(
  () => createProcessBackend(harness, []),
  mergeCaseScenarios(),
)
for (const r of reports) {
  if (r.ok) continue
  console.log(`FAIL ${r.scenario}`)
  for (const f of r.failures) console.log(`       ${f}`)
}
const failed = reports.filter((r) => !r.ok).length
console.log(`${reports.length - failed}/${reports.length} merge cases passed`)
process.exit(failed === 0 && reports.length > 0 ? 0 : 1)
