/**
 * `@dudko.dev/agent-web-element/device-models` - importing it defines `<dd-device-models>` (unless
 * the page already has that tag: it is never redefined). The class and `defineDeviceModels`
 * (another tag name) are exported too. The list only: the page runs the downloads.
 */
import { defineDeviceModels } from './device-models-element.js'

export * from './device-models-element.js'

defineDeviceModels()
