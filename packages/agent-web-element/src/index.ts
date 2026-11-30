/**
 * `@dudko.dev/agent-web-element` - importing it defines `<dd-agent-chat>` (unless the page already
 * has that tag: it is never redefined). Everything of `./element` is exported too.
 *
 * A page that needs another tag name imports `@dudko.dev/agent-web-element/element` (which defines
 * nothing) and calls `defineAgentChat('my-chat')`.
 */
import { defineAgentChat } from './element.js'

export * from './element.js'

defineAgentChat()
