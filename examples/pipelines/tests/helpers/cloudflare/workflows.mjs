// `cloudflare:workflows` in Node, for the unit tests.
export class NonRetryableError extends Error {
  constructor(message, name) {
    super(message)
    this.name = name ?? 'NonRetryableError'
  }
}
