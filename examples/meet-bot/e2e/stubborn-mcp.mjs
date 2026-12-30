// An MCP server on stdio that does not go when it is asked to: neither its input's end nor SIGTERM
// ends it, so closing it takes the client seconds.
process.on('SIGTERM', () => {})
setInterval(() => {}, 1000)
let rest = ''
process.stdin.on('data', (data) => {
  const lines = (rest + data).split('\n')
  rest = lines.pop()
  for (const line of lines.filter(Boolean)) {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) continue
    const result =
      method === 'initialize'
        ? {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'stubborn', version: '1' },
          }
        : { tools: [{ name: 'x', inputSchema: { type: 'object' } }] }
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)
  }
})
