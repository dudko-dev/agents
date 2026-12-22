// `@dudko.dev/agent-web` as the chat history's lazy import (`agent-web-ui/src/core-later.ts`) sees
// it in the test bundles: only the change notices it posts, from the core's own source - not the
// whole package (the AI SDK, zod, the providers), which no test of the move needs.
export {
  onStorageChange,
  postStorageChange,
  postStorageChangeFrom,
} from '../../../agent-web/src/sync/notices.ts'
