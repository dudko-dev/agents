// The person's skills as the Studio keeps them (localStorage, \`agent-studio:skills\`) and what a node
// can name: the built-in skills (\`builtin-skills.ts\`), each replaced only by the person's own copy
// of it - made on purpose with "Duplicate to edit" (\`copyOf\`) - then the person's own skills.
import { defineSkill, type Skill } from '@dudko.dev/agent-web'
import { BUILTIN_SKILLS, isBuiltinSkill } from './builtin-skills.ts'

export const SKILLS_KEY = 'agent-studio:skills'

/**
 * A skill as the Studio stores it: the person's own, or their edited copy of a built-in one -
 * `copyOf` names that built-in, and only such a copy (made with "Duplicate to edit") replaces it.
 */
export interface StoredSkill extends Skill {
  copyOf?: string
}

/**
 * The stored skills, each checked by the core (`defineSkill`); a broken one is dropped. So is one
 * that bears a built-in's name without being its copy: a built-in is replaced only on purpose.
 */
export const checkedSkills = (list: unknown): StoredSkill[] => {
  if (!Array.isArray(list)) return []
  const out: StoredSkill[] = []
  for (const s of list) {
    try {
      const { name, description, content } = defineSkill(s as Skill)
      const copyOf = (s as StoredSkill).copyOf
      if (isBuiltinSkill(name) && copyOf !== name) continue
      if (out.some((o) => o.name === name)) continue
      out.push(
        isBuiltinSkill(name)
          ? { name, description, content, copyOf }
          : { name, description, content },
      )
    } catch {
      // not a skill
    }
  }
  return out
}

/** The stored skills as localStorage held them: a JSON list. */
export const parseSkills = (raw: string | null | undefined): StoredSkill[] => {
  try {
    return checkedSkills(JSON.parse(raw ?? '[]'))
  } catch {
    return []
  }
}

/**
 * The skills a node can name: every built-in (or the person's copy of it, when they made one),
 * then the person's own. A stored skill with a built-in's name that is not its copy is ignored.
 */
export const effectiveSkills = (stored: readonly StoredSkill[]): Skill[] => {
  const strip = ({ name, description, content }: Skill): Skill => ({ name, description, content })
  const builtins = BUILTIN_SKILLS.map((b) => {
    const copy = stored.find((s) => s.name === b.name && s.copyOf === b.name)
    return copy ? strip(copy) : b
  })
  const own = stored.filter((s) => !isBuiltinSkill(s.name)).map(strip)
  return [...builtins, ...own]
}

export const readSkills = (): StoredSkill[] => {
  try {
    return parseSkills(localStorage.getItem(SKILLS_KEY))
  } catch {
    return []
  }
}

export const saveSkills = (skills: StoredSkill[]): void => {
  try {
    localStorage.setItem(SKILLS_KEY, JSON.stringify(skills))
  } catch {
    // private mode: kept for this visit
  }
}
