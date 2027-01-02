# 0.2.1 / 2027-01-02

### :tada: Enhancements
- Updated dependencies: ajv

# Unreleased

### :tada: Enhancements
- `tool.approval-requested` describes `undoable`: the call can be undone, as its run is a task of a board that keeps undo. Absent: take it as one that cannot be

# 0.2.0 / 2026-12-31

### :tada: Enhancements
- A backup of the Flutter app (`agent.dudko.dev/flutter-demo-backup`) may carry the header values of sites with keys under the passphrase
- `context.compacted` describes `fallback: true`: no summary could be written, and the older part was shortened without one. An old client ignores it
- Storage: the backup format reads version 4 of the web app's backup, which adds the headers of its sites with keys under the passphrase (`WebKeysPlain` in `storage/spec/backup.schema.json`). The shared format has no sites
- `tool.approval-requested` describes `beyondGrant`: the call is outside the tools the run may use without the person

# 0.1.0 / 2026-12-29

### :tada: Enhancements
- First release on npm: protocol version `1` - the OpenAPI 3.1 document of the gateway's HTTP + SSE API and the event stream's JSON Schema, the gateway and core conformance scenarios, the client and reducer traces, the storage contract (model, ports, scenarios, fixtures) with its reference backend in memory, and the runners as the `agent-protocol` command (`gateway`, `storage`, `core`) and as a library
- `tool.approval-requested` describes `change`: what a call would change in the app itself (the agent's self-configuration)
