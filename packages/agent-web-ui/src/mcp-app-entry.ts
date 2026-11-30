// The `./mcp-app` entry: MCP Apps on the PAGE's side - the frame's policy and shell, the
// extension's JSON-RPC bridge, the link to a sandbox page on an origin of its own, the app's
// requests (links, messages, downloads, sampling). Pure code: no framework, no DOM node created.
// A security boundary: every guard has a `guard …` test in tests/apps*.test.ts.
export * from './mcp-app.js'
export * from './mcp-app-policy.js'
