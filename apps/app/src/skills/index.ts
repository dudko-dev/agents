import { parseSkillMarkdown, type Skill } from '@dudko.dev/agent-web'
import files from './files/SKILL.md?raw'
import runJs from './run-js/SKILL.md?raw'
import sql from './sql/SKILL.md?raw'

/**
 * The app's built-in skills (SKILL.md): the planner sees their one-line descriptions and loads a
 * skill's text only for a task it fits.
 */
export const BUILTIN_SKILLS: Skill[] = [
  parseSkillMarkdown(runJs),
  parseSkillMarkdown(sql),
  parseSkillMarkdown(files),
]
