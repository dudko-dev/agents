// run_js's Web Worker (`config.sandbox.worker`): the core's entry serves by itself inside a
// worker. One worker per run_js call; the agent terminates it at the deadline.
import '@dudko.dev/agent-web/sandbox-worker'
