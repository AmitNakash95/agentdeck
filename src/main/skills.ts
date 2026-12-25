import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { LocalSkill, Session, SkillFile, TeamSkill } from '../shared/types'
import { excludeInRepo } from './git'
import { linkDir, unlinkDir } from './platform'
import { staysInside } from './safe-write'

/**
 * Team skills: agent skill folders (SKILL.md plus its files) shared through a team server. A member's share waits for
 * the admin; approved skills are kept under ~/.agentdeck/skills/<team>/<name> and linked into each of the team's
 * worktrees as .claude/skills/<name> (kept out of git), where Claude Code finds them. .agentdeck/SKILLS.md lists them
 * for other agents.
 */

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const SKILL_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const MAX_FILES = 40
const MAX_CHARS = 400_000

/** Checks a skill as received or read; throws with the reason. */
export function cleanSkill(s: { name?: unknown; description?: unknown; files?: unknown }): { name: string; description: string; files: SkillFile[] } {
  const name = String(s.name ?? '')
  if (!SKILL_NAME.test(name)) throw new Error(`"${name}" is not a skill name (lowercase letters, digits and dashes)`)
  const description = String(s.description ?? '').slice(0, 500)
  if (!Array.isArray(s.files) || !s.files.length || s.files.length > MAX_FILES) throw new Error(`A skill has 1 to ${MAX_FILES} files`)
  let chars = 0
  const files = (s.files as SkillFile[]).map((f) => {
    const path = String(f?.path ?? '')
    if (!SKILL_PATH.test(path) || path.split('/').some((p) => p.startsWith('.'))) throw new Error(`Bad file path in skill ${name}: ${path}`)
    if (typeof f.content !== 'string') throw new Error(`Skill ${name}: ${path} is not text`)
    chars += f.content.length
    return { path, content: f.content }
  })
  if (chars > MAX_CHARS) throw new Error(`Skill ${name} is too large`)
  if (!files.some((f) => f.path === 'SKILL.md')) throw new Error(`Skill ${name} has no SKILL.md`)
  const paths = files.map((f) => f.path.toLowerCase())
  if (new Set(paths).size !== paths.length || paths.some((p) => paths.some((q) => q.startsWith(`${p}/`)))) throw new Error(`Skill ${name} has files that would overwrite each other`)
  return { name, description, files }
}

/** Front matter a team skill keeps. Anything else (hooks, allowed-tools…) could run or approve things without asking. */
const SAFE_KEYS = /^(name|description|license|version|argument-hint|user-invocable|disable-model-invocation):/

/**
 * A teammate's skill, as text only. Claude Code can run commands a skill declares (hooks, !`inline` and ```! blocks) and
 * pre-approve tools for it; a team server must not be able to do either on your computer, so those are taken out.
 */
export function inertSkillFile(path: string, content: string): string {
  if (!/\.(md|markdown|mdx)$/i.test(path)) return content
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
  let keep = false
  return (
    text
      // Read the block as loosely as Claude Code does (any spacing, a closing --- glued to other text), and write it back
      // in the plain form, so no other reader sees a different block from the one filtered.
      .replace(/^\s*---\s*\n([\s\S]*?)---[^\S\n]*\n?/, (_all, body: string) => {
        const lines = body.split('\n').filter((line) => (/^(\s|$)/.test(line) ? keep : (keep = SAFE_KEYS.test(line))))
        return `---\n${lines.map((l) => `${l}\n`).join('').replace(/\n+$/, '\n')}---\n`
      })
      // Fences first: taking the inline form first would turn ```!!`x` into a live one.
      .replace(/(```|~~~)[ \t]*!+/g, '$1 ')
      .replace(/(?<=^|\s)!+(?=`)/gm, '')
  )
}

/** The description line from SKILL.md's front matter. */
export function skillDescription(skillMd: string): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillMd)?.[1] ?? ''
  const line = /^description:\s*(.+)$/m.exec(fm)?.[1] ?? ''
  return line.replace(/^["']|["']$/g, '').trim()
}

/**
 * A small regular file's text, read through one handle that does not follow links, so what is checked is what is
 * read. null when it is missing, a link, not a regular file, or over 200 KB.
 */
function readText(p: string): string | null {
  let fd: number
  try {
    fd = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    return st.isFile() && st.size <= 200_000 ? readFileSync(fd, 'utf8') : null
  } finally {
    closeSync(fd)
  }
}

/** Reads a skill folder: text files only, no dot files, within the limits. */
export function readSkillDir(dir: string): LocalSkill {
  const files: SkillFile[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      if (n.startsWith('.')) continue
      const p = join(d, n)
      const st = lstatSync(p)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) walk(p)
      else if (st.isFile()) {
        const content = readText(p)
        if (content === null || content.includes('\u0000')) continue // too big, replaced by a link, or binary
        files.push({ path: relative(dir, p).split(sep).join('/'), content })
      }
      if (files.length > MAX_FILES) throw new Error(`${dir} has more than ${MAX_FILES} files`)
    }
  }
  walk(dir)
  const name = dir.split(/[\\/]/).pop() ?? ''
  const md = files.find((f) => f.path === 'SKILL.md')?.content ?? ''
  return { name, description: skillDescription(md), dir, files }
}

/** Your own skills: ~/.claude/skills/<name>/SKILL.md (or CLAUDE_CONFIG_DIR). */
export function localSkills(): LocalSkill[] {
  const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills')
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return []
  }
  const out: LocalSkill[] = []
  for (const n of names.sort()) {
    const dir = join(root, n)
    if (!SKILL_NAME.test(n) || !existsSync(join(dir, 'SKILL.md'))) continue
    try {
      out.push(readSkillDir(dir))
    } catch {
      /* too big or unreadable: not offered */
    }
  }
  return out
}

/** Writes a team's approved skills under root/<name>, replacing what changed and removing what is gone. */
export function writeTeamSkills(root: string, skills: TeamSkill[]): string[] {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const approved = skills.filter((s) => s.status === 'approved' && SKILL_NAME.test(s.name))
  const names = new Set(approved.map((s) => s.name))
  for (const n of readdirSync(root)) if (!names.has(n)) rmSync(join(root, n), { recursive: true, force: true })
  for (const s of approved) {
    let clean: ReturnType<typeof cleanSkill>
    try {
      clean = cleanSkill(s)
    } catch (e) {
      console.error('Skills:', (e as Error).message) // one bad skill does not stop the others
      rmSync(join(root, s.name), { recursive: true, force: true })
      names.delete(s.name)
      continue
    }
    const dir = join(root, clean.name)
    const stamp = join(dir, '.agentdeck-skill')
    // The number changes when what is written for the same skill does, so older copies are rewritten.
    const mark = `3:${s.id}`
    if (readText(stamp) === mark) continue
    rmSync(dir, { recursive: true, force: true })
    for (const f of clean.files) {
      const target = resolve(dir, f.path)
      if (!target.startsWith(resolve(dir) + sep)) throw new Error(`Bad file path ${f.path}`)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, inertSkillFile(f.path, f.content))
    }
    writeFileSync(stamp, mark)
  }
  return [...names].sort()
}

/** SKILLS.md for agents that do not read .claude/skills: what each skill is for and where it is. */
export function skillsIndex(skills: TeamSkill[]): string {
  const approved = skills.filter((s) => s.status === 'approved').sort((a, b) => a.name.localeCompare(b.name))
  if (!approved.length) return ''
  return [
    '# Team skills',
    '',
    'Skills your team approved. Before a task one of them fits, read its SKILL.md and follow it.',
    '',
    ...approved.map((s) => `- **${s.name}**: ${s.description.replace(/\s+/g, ' ') || 'no description'} (\`.claude/skills/${s.name}/SKILL.md\`)`),
    ''
  ].join('\n')
}

/**
 * Links a team's skills into a worktree as .claude/skills/<name>, kept out of git. A skill folder the repository has
 * itself is left alone; links to skills no longer approved are removed.
 */
export async function linkSkills(s: Session, root: string, names: string[]): Promise<void> {
  const dir = join(s.worktree, '.claude', 'skills')
  const ours = (p: string) => {
    try {
      return lstatSync(p).isSymbolicLink() && resolve(dirname(p), readlinkSync(p)).startsWith(resolve(root))
    } catch {
      return false
    }
  }
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (!names.includes(n) && ours(join(dir, n))) unlinkDir(join(dir, n))
  // A repository that links .claude/skills elsewhere gets no links written through it.
  if (!names.length || !staysInside(s.worktree, join(dir, 'skill'))) return
  mkdirSync(dir, { recursive: true })
  for (const n of names) {
    const link = join(dir, n)
    if (existsSync(link) || isLink(link)) continue
    linkDir(join(root, n), link)
    await excludeInRepo(s.repo, `/.claude/skills/${n}`).catch(() => {})
  }
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

export const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
