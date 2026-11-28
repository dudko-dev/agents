// `cloudflare:workers` in Node, for the unit tests: the base classes, as plain classes that keep
// what workerd gives them (ctx, env). Nothing of the platform runs here.
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }
}

export class WorkflowEntrypoint {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }
}
