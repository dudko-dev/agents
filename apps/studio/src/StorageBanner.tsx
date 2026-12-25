// Why the Studio works on the old data, what to do about it, and a copy of the pipelines to keep.
import { useState } from 'react'
import { saveBytes } from './file-source.ts'
import type { StudioStore } from './port-store.ts'
import { moveNow, type StudioData } from './studio-data.ts'

/** Every pipeline with every version of it, as one JSON file. */
export const pipelinesJson = async (store: StudioStore): Promise<string> => {
  const pipelines = []
  for (const p of await store.pipelines()) {
    const versions = []
    for (const { version } of (await store.versions(p.name)).reverse()) {
      versions.push(await store.version(p.name, version))
    }
    pipelines.push({ ...p, versions })
  }
  return JSON.stringify({ pipelines }, null, 2)
}

export const StorageBanner = ({ data }: { data: StudioData }) => {
  const [failed, setFailed] = useState<string>()
  const problem = data.problem!
  const download = async () => {
    try {
      const json = await pipelinesJson(data.store)
      saveBytes('pipelines.json', new TextEncoder().encode(json), 'application/json')
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <section className="st-banner" aria-label="Storage" data-problem={problem.kind}>
      <p role="status">{problem.message}</p>
      <div className="st-banner__actions">
        {problem.kind === 'run-unsure' ? (
          <button type="button" className="st-btn st-btn--small" onClick={moveNow}>
            The other tabs are closed: move now
          </button>
        ) : problem.kind === 'no-locks' ? null : (
          <button
            type="button"
            className="st-btn st-btn--small"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        )}
        <button type="button" className="st-btn st-btn--small" onClick={() => void download()}>
          Download my pipelines
        </button>
      </div>
      {failed ? <p className="st-error">{failed}</p> : null}
    </section>
  )
}
