// Between a connected provider and an agent there is a time when the controller still says "idle":
// the models' listings and the assistant's notes are being read, then a model of each role is made
// (its key decrypted, its provider's code loaded). A send in "idle" is refused; the app is on its
// way to an agent, so it says "initializing" there, and the composer remembers the send.
import type { UseAgentReturn } from '@dudko.dev/agent-web-react'

export const shownStatus = (
  status: UseAgentReturn['status'],
  o: {
    /** A run is going (this tab's or another's): nothing is said over it. */
    running: boolean
    /** What the models are picked from is still being read. */
    reading: boolean
    /** The models to build ('' : none picked). */
    key: string
    /** The key whose build failed. */
    failed: string | undefined
  },
): UseAgentReturn['status'] =>
  status === 'idle' && !o.running && (o.reading || (o.key !== '' && o.key !== o.failed))
    ? 'initializing'
    : status
