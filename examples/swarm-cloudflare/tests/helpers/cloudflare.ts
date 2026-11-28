// Lets a unit test import the modules that import `cloudflare:*` (workflows.ts, durable.ts): the
// specifiers resolve to the stubs next to this file. Import this, then the module, dynamically.
import { registerHooks } from 'node:module'

const STUBS: Record<string, string> = {
  'cloudflare:workers': new URL('./cloudflare/workers.mjs', import.meta.url).href,
  'cloudflare:workflows': new URL('./cloudflare/workflows.mjs', import.meta.url).href,
}

registerHooks({
  resolve: (specifier, context, next) =>
    STUBS[specifier] ? { url: STUBS[specifier], shortCircuit: true } : next(specifier, context),
})
