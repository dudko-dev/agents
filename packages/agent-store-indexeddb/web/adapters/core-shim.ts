// `@dudko.dev/agent-web` as the app's stores and classes see it in the adapters' test bundle: the
// names they use, from the core's own sources - not the whole package (the providers).
export {
  VirtualFileSystem,
  bytesToBase64,
  mimeFromPath,
  normalizePath,
} from '../../../agent-web/src/files/vfs.ts'
export {
  SAVE_SKILL_TOOL,
  VfsSkillStore,
  findSecret,
  normalizeSkillName,
} from '../../../agent-web/src/learning.ts'
export { estimateTokens } from '../../../agent-web/src/memory/compress.ts'
export { defineSkill, parseSkillMarkdown } from '../../../agent-web/src/skills.ts'
export {
  onStorageChange,
  postStorageChange,
  postStorageChangeFrom,
} from '../../../agent-web/src/sync/notices.ts'
