// Whether a stored run is one a resume can continue.
//
// One rule for everything that says "resumable": the move of the previous release's runs
// (`move/handlers.ts`) and the run store of the app on the ports (`apps/app/src/storage/runs.ts`),
// which writes the `resumable` flag of `runs.save` and so decides what `runs.listInterrupted` lists.
// It is the rule the core applies when a resume starts (`resolveResume`, `agent-web/src/agent/
// persistence.ts`): the run is not complete, it has a plan, a list of steps left and a trace, it has
// steps left - or is a run of the Orchestrator mode (`orchestrator` set), whose graph carries on with
// none left - and its attempt is a whole number from 1 (or none yet). A run that is listed as
// resumable and refused when it is resumed is the one thing a person must never be offered
// (`tests/move-resumable.test.ts` asks the real `resolveResume` the same cases).
export const canResume = (snapshot: object): boolean => {
  const s = snapshot as Record<string, unknown>
  return (
    s.status !== 'complete' &&
    Boolean(s.plan) &&
    Array.isArray(s.remaining) &&
    Array.isArray(s.trace) &&
    (s.remaining.length > 0 || Boolean(s.orchestrator)) &&
    (s.attempt === undefined ||
      (typeof s.attempt === 'number' && Number.isSafeInteger(s.attempt) && s.attempt >= 1))
  )
}
