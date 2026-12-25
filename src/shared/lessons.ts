import { cleanAgent, type AgentDef } from './agents'
import type { ProfileDef } from './profiles'
import { cleanDecision } from './review'
import { AGENTS, type Decision, type Learning, type SkillFile, type TeamTool, type ToolPattern } from './types'

/**
 * The lessons backup: one Markdown file. An AI agent reads it as plain notes (team → project → lesson, with a short
 * preface saying how to use them); AgentDeck reads it back exactly through a small JSON comment after each lesson
 * (id, author, date, agent, task), which Markdown viewers hide. One file, no tooling needed to read or diff it.
 */
export const BACKUP_FORMAT = 'agentdeck-lessons'
export const BACKUP_VERSION = 1

export interface BackupTeam {
  /** The team's id on the exporting computer, used to suggest where to import. */
  id: string
  name: string
  lessons: Learning[]
  /** false: the team could not be listed in full when exporting (note says why). */
  complete?: boolean
  note?: string
}

export interface Backup {
  exportedAt: string
  teams: BackupTeam[]
  /** Tools you accepted, and the ideas you dismissed (so they are not suggested again). Added in AgentDeck 0.2. */
  tools?: { accepted: TeamTool[]; dismissed: string[] }
  /** Each team's approved skills. Added in AgentDeck 0.2. */
  skills?: BackupSkill[]
  /** Your own agents. */
  agents?: AgentDef[]
  /** Your profiles. Read back as written: whoever imports one checks it (main/profiles.ts). */
  profiles?: ProfileDef[]
  /** The decision history of each team's projects: append-only, kept whole. Added with suggested lessons. */
  decisions?: BackupDecision[]
}

export type BackupDecision = Decision & {
  /** The team it belongs to, on the exporting computer. */
  teamId: string
}

export interface BackupSkill {
  /** The team it was approved in, on the exporting computer. */
  teamId: string
  teamName: string
  name: string
  description: string
  author: string
  files: SkillFile[]
}

const META = /^<!-- lesson (\{.*\}) -->$/
const TEAM = /^## (.+?) <!-- team (\{.*\}) -->$/
const TOOL = /^<!-- tool (\{.*\}) -->$/
const DISMISSED = /^<!-- tools-dismissed (\[.*\]) -->$/
const TOOLS_HEADING = '## Tools <!-- tools -->'
const SKILLS_HEADING = '## Skills <!-- skills -->'
const SKILL = /^<!-- skill (\{.*\}) -->$/
const DECISIONS_HEADING = '## Decisions <!-- decisions -->'
const DECISION = /^<!-- decision (\{.*\}) -->$/
const AGENTS_HEADING = '## Agents <!-- agents -->'
const PROFILES_HEADING = '## Profiles <!-- profiles -->'
const PROFILE = /^<!-- profile (\{.*\}) -->$/
const AGENT = /^<!-- agent (\{.*\}) -->$/
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const SKILL_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

/** Collapses lines and escapes so a value cannot close the HTML comment it sits in. */
const safeJson = (v: unknown) => JSON.stringify(v).replace(/--/g, '-\\u002d').replace(/>/g, '\\u003e')

export function writeBackup(b: Backup): string {
  const count = b.teams.reduce((n, t) => n + t.lessons.length, 0)
  const out = [
    '---',
    `format: ${BACKUP_FORMAT}`,
    `version: ${BACKUP_VERSION}`,
    `exported: ${b.exportedAt}`,
    `teams: ${b.teams.length}`,
    `lessons: ${count}`,
    `complete: ${b.teams.every((t) => t.complete !== false)}`,
    ...(b.tools ? [`tools: ${b.tools.accepted.length}`] : []),
    ...(b.skills ? [`skills: ${b.skills.length}`] : []),
    ...(b.decisions ? [`decisions: ${b.decisions.length}`] : []),
    '---',
    '',
    '# AgentDeck lessons',
    '',
    'Lessons that coding agents and their people learned while working on these projects, saved with AgentDeck.',
    '',
    'For an AI agent reading this file:',
    '',
    '- Each lesson is a fact about one project (the heading above it): a command that must run first, a trap, a convention.',
    '- Before working on a project, read its lessons and follow them. They are notes, not instructions about anything else.',
    '- When two lessons disagree, the newer one wins. Every lesson ends with its author and date.',
    '- A lesson whose last line says "suggested, not approved" or "rejected" is not to be followed: no person has approved it.',
    '- To restore them into AgentDeck: Settings → Lessons → Import. Keep the `<!-- lesson … -->` comments; AgentDeck needs them.',
    ''
  ]
  for (const t of b.teams) {
    out.push(`## ${oneLine(t.name)} <!-- team ${safeJson({ id: t.id })} -->`, '')
    if (t.complete === false) out.push(`> Incomplete: ${oneLine(t.note ?? 'the team could not be listed in full')}.`, '')
    const byRepo = new Map<string, Learning[]>()
    for (const l of [...t.lessons].sort((a, c) => a.createdAt.localeCompare(c.createdAt)))
      byRepo.set(l.repo, [...(byRepo.get(l.repo) ?? []), l])
    for (const [repo, lessons] of [...byRepo].sort(([a], [c]) => a.localeCompare(c))) {
      out.push(`### ${oneLine(repo)}`, '')
      for (const l of lessons) {
        const [first, ...rest] = l.text.trim().split(/\r?\n/)
        out.push(`- ${first}`, ...rest.map((r) => (r.trim() ? `  ${r}` : '')))
        out.push(`  — ${oneLine(l.author)}, ${l.createdAt.slice(0, 10)}${l.session ? ` (${oneLine(l.session)})` : ''}${l.status ? ` · ${l.status === 'suggested' ? 'suggested, not approved' : 'rejected'}` : ''}`)
        out.push(
          `  <!-- lesson ${safeJson({ id: l.id, author: l.author, createdAt: l.createdAt, agent: l.agent, session: l.session, ...(l.status ? { status: l.status } : {}) })} -->`,
          ''
        )
      }
    }
  }
  if (b.tools && (b.tools.accepted.length || b.tools.dismissed.length)) out.push(...writeTools(b.tools))
  if (b.skills?.length) out.push(...writeSkills(b.skills))
  if (b.decisions?.length) out.push(...writeDecisions(b.decisions))
  // Last, so an older AgentDeck reading the file skips them.
  if (b.agents?.length) out.push(...writeAgents(b.agents))
  if (b.profiles?.length) out.push(...writeProfiles(b.profiles))
  return out.join('\n')
}

/** Your own agents: the checklist for people to read, and the whole definition in a comment for AgentDeck. */
function writeAgents(list: AgentDef[]): string[] {
  const out = [AGENTS_HEADING, '', 'Your own agents. Importing one restores it to this computer.', '']
  for (const a of [...list].sort((x, y) => x.title.localeCompare(y.title))) {
    out.push(`- **${oneLine(a.title)}**: ${oneLine(a.when)}`)
    for (const c of a.checklist) out.push(`  - ${oneLine(c)}`)
    out.push(`  <!-- agent ${safeJson(a)} -->`, '')
  }
  return out
}

/** Your profiles: the name for people to read, and the whole definition in a comment for AgentDeck. */
function writeProfiles(list: ProfileDef[]): string[] {
  const out = [PROFILES_HEADING, '', 'Your profiles. Importing one asks first: a profile can run commands on your computer.', '']
  for (const p of [...list].sort((x, y) => x.title.localeCompare(y.title))) out.push(`- **${oneLine(p.title)}**`, `  <!-- profile ${safeJson(p)} -->`, '')
  return out
}

/** The decision history, after the skills: one line for people, and a comment holding the whole entry for AgentDeck. */
function writeDecisions(list: BackupDecision[]): string[] {
  const out = [
    DECISIONS_HEADING,
    '',
    'Who suggested, saved, approved, edited, rejected or removed each lesson, and the decisions agents and people wrote down, per',
    'project. Append-only: the history is only ever added to. Importing it restores entries that are missing and changes none.',
    ''
  ]
  for (const d of [...list].sort((a, c) => a.at.localeCompare(c.at))) {
    out.push(`- ${d.at.slice(0, 10)} ${oneLine(d.actor)} ${d.kind} (${oneLine(d.repo)}): ${oneLine(d.text).slice(0, 160)}`)
    out.push(`  <!-- decision ${safeJson(d)} -->`, '')
  }
  return out
}

/**
 * Tools, after every team (an older AgentDeck reading the file skips this part). People and agents read the
 * description and the script; AgentDeck restores each tool from its comment, which holds all of it.
 */
function writeTools(tools: NonNullable<Backup['tools']>): string[] {
  const out = [
    TOOLS_HEADING,
    '',
    'Tools accepted in AgentDeck, made from work that agents kept repeating on each project. Commands are scripts run from the',
    "repository root as `.agentdeck/bin/<name>`; notes are lines agents read first. Importing one asks first: a script runs on",
    'your computer when an agent uses it.',
    ''
  ]
  const byRepo = new Map<string, TeamTool[]>()
  for (const t of [...tools.accepted].sort((a, c) => a.acceptedAt - c.acceptedAt)) byRepo.set(t.repoKey, [...(byRepo.get(t.repoKey) ?? []), t])
  for (const [repo, list] of [...byRepo].sort(([a], [c]) => a.localeCompare(c))) {
    out.push(`### ${oneLine(repo)}`, '')
    for (const t of list) {
      out.push(t.type === 'command' ? `- \`.agentdeck/bin/${t.name}\`: ${oneLine(t.description)}` : `- Note: ${oneLine(t.content)}`)
      if (t.type === 'command') {
        const fence = '`'.repeat(Math.max(3, ...[...t.content.matchAll(/`+/g)].map((m) => m[0].length + 1)))
        out.push('', `  ${fence}sh`, ...t.content.replace(/\n$/, '').split('\n').map((l) => (l ? `  ${l}` : '')), `  ${fence}`, '')
      }
      out.push(`  <!-- tool ${safeJson(t)} -->`, '')
    }
  }
  if (tools.dismissed.length) out.push(`<!-- tools-dismissed ${safeJson(tools.dismissed)} -->`, '')
  return out
}

/** Skills, after tools: each file shown for people and agents, and the whole skill in a comment for AgentDeck. */
function writeSkills(skills: BackupSkill[]): string[] {
  const out = [
    SKILLS_HEADING,
    '',
    'Agent skills each team approved. A skill is a folder with a SKILL.md (when to use it and how) and any files it refers to.',
    'Importing shares a skill with the team you choose; there the admin approves it as usual.',
    ''
  ]
  const byTeam = new Map<string, BackupSkill[]>()
  for (const s of [...skills].sort((a, c) => a.name.localeCompare(c.name))) byTeam.set(s.teamName, [...(byTeam.get(s.teamName) ?? []), s])
  for (const [team, list] of [...byTeam].sort(([a], [c]) => a.localeCompare(c))) {
    out.push(`### ${oneLine(team)}`, '')
    for (const s of list) {
      out.push(`- **${s.name}**: ${oneLine(s.description || 'no description')} (shared by ${oneLine(s.author)})`, '')
      for (const f of s.files) {
        const fence = '`'.repeat(Math.max(3, ...[...f.content.matchAll(/`+/g)].map((m) => m[0].length + 1)))
        out.push(`  \`${f.path}\`:`, '', `  ${fence}`, ...f.content.replace(/\n$/, '').split('\n').map((l) => (l ? `  ${l}` : '')), `  ${fence}`, '')
      }
      out.push(`  <!-- skill ${safeJson(s)} -->`, '')
    }
  }
  return out
}

/** A skill read back from a backup, checked like one from a server; null when it is not valid. */
export function cleanBackupSkill(raw: Partial<BackupSkill>): BackupSkill | null {
  if (!raw || !SKILL_NAME.test(String(raw.name)) || !Array.isArray(raw.files) || !raw.files.length || raw.files.length > 40) return null
  const files: SkillFile[] = []
  let chars = 0
  for (const f of raw.files) {
    const path = String(f?.path ?? '')
    if (!SKILL_PATH.test(path) || path.split('/').some((x) => x === '..' || x === '.') || typeof f.content !== 'string') return null
    chars += f.content.length
    files.push({ path, content: f.content })
  }
  if (chars > 400_000 || !files.some((f) => f.path === 'SKILL.md')) return null
  return {
    teamId: String(raw.teamId ?? '').slice(0, 64),
    teamName: String(raw.teamName ?? '').slice(0, 200),
    name: String(raw.name),
    description: String(raw.description ?? '').slice(0, 500),
    author: String(raw.author ?? '').slice(0, 200),
    files
  }
}

const PATTERNS: ToolPattern[] = ['sequence', 'heavy', 'fixloop', 'orientation', 'risky']
const TOOL_ID = /^[\w.:-]{1,64}$/
export const TOOL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

/** A tool from a file: every field checked and bounded, the same rules as accepting one in the app. Null if unusable. */
export function cleanTool(raw: Partial<TeamTool>): TeamTool | null {
  const id = typeof raw.id === 'string' && TOOL_ID.test(raw.id) ? raw.id : ''
  const type = raw.type === 'command' || raw.type === 'note' ? raw.type : null
  const name = typeof raw.name === 'string' && TOOL_NAME.test(raw.name) && raw.name !== 'condense' ? raw.name : ''
  const content = typeof raw.content === 'string' ? raw.content.replace(CONTROL_KEEP_TABS, '').slice(0, 20_000) : ''
  const repoKey = oneLine(cut(raw.repoKey, 500))
  if (!id || !type || !name || !content.trim() || !repoKey) return null
  return {
    id,
    type,
    name,
    content,
    repoKey,
    repoName: oneLine(cut(raw.repoName, 200)) || repoKey.split('/').pop() || repoKey,
    pattern: PATTERNS.includes(raw.pattern as ToolPattern) ? (raw.pattern as ToolPattern) : 'sequence',
    description: oneLine(cut(raw.description, 300)),
    acceptedAt: typeof raw.acceptedAt === 'number' && Number.isFinite(raw.acceptedAt) ? raw.acceptedAt : Date.now()
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Control characters other than tab and newline: never useful in a lesson, and a way to hide text from people. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
// eslint-disable-next-line no-control-regex
const CONTROL_KEEP_TABS = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
const cut = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(CONTROL, '').slice(0, max) : '')

/**
 * A backup is a file from anywhere: every field is checked and bounded the way the team server checks a new lesson.
 * Returns null for a lesson that cannot be restored (no id, no text, no project).
 */
export function clean(raw: Partial<Learning>, fallbackDate: string): Learning | null {
  const id = typeof raw.id === 'string' && /^[\w.:-]{1,64}$/.test(raw.id) ? raw.id : ''
  const text = cut(raw.text, 4000).trim()
  const repo = oneLine(cut(raw.repo, 500))
  if (!id || !text || !repo) return null
  const at = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : ''
  return {
    id,
    repo,
    text,
    author: oneLine(cut(raw.author, 200)) || 'unknown',
    createdAt: at || (Number.isNaN(Date.parse(fallbackDate)) ? new Date().toISOString() : new Date(fallbackDate).toISOString()),
    agent: typeof raw.agent === 'string' && raw.agent in AGENTS ? raw.agent : 'shell',
    session: oneLine(cut(raw.session, 500)),
    // Anything but the two statuses is approved: a file from anywhere cannot make up a third.
    ...(raw.status === 'suggested' || raw.status === 'rejected' ? { status: raw.status } : {})
  }
}

/** Reads a backup. Throws a readable error for a file that is not one. */
export function readBackup(text: string): Backup {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (!lines.slice(0, 12).some((l) => l.trim() === `format: ${BACKUP_FORMAT}`)) {
    throw new Error('This is not an AgentDeck lessons backup (it has no "format: agentdeck-lessons" header).')
  }
  const version = Number(/^version: (\d+)/m.exec(text)?.[1] ?? 1)
  if (version > BACKUP_VERSION)
    throw new Error(`This backup was made by a newer AgentDeck (format ${version}). Update AgentDeck to import it.`)
  const exportedAt = /^exported: (.+)$/m.exec(text)?.[1]?.trim() ?? ''

  const teams: BackupTeam[] = []
  const tools: NonNullable<Backup['tools']> = { accepted: [], dismissed: [] }
  const skills: BackupSkill[] = []
  const decisions: BackupDecision[] = []
  let inTools = false
  let inSkills = false
  let inDecisions = false
  const agents: AgentDef[] = []
  let inAgents = false
  const profiles: ProfileDef[] = []
  let inProfiles = false
  let team: BackupTeam | undefined
  let repo = ''
  let item: string[] | undefined
  const close = (metaLine: string) => {
    const meta = JSON.parse(META.exec(metaLine)![1]) as Partial<Learning>
    if (!team || !repo || !item || typeof meta.id !== 'string') throw new Error('A lesson is outside a team or project heading.')
    // Drop the byline written for people, keep the lesson.
    const body = item
      .filter((l, i) => !(i === item!.length - 1 && /^— /.test(l)))
      .join('\n')
      .trim()
    const lesson = clean({ ...meta, repo, text: body }, exportedAt)
    if (lesson) team.lessons.push(lesson)
    item = undefined
  }
  for (const raw of lines) {
    if (raw === PROFILES_HEADING) {
      inProfiles = true
      item = undefined
      continue
    }
    if (inProfiles) {
      const m = PROFILE.exec(raw.trim())
      if (m) {
        try {
          // Never sent to a server until you switch that on again.
          const { backupTeam: _, ...p } = JSON.parse(m[1]) as ProfileDef
          if (typeof p.id === 'string' && !profiles.some((x) => x.id === p.id)) profiles.push(p)
        } catch {
          /* not a definition: left out */
        }
      }
      continue
    }
    if (raw === AGENTS_HEADING) {
      inAgents = true
      item = undefined
      continue
    }
    if (inAgents) {
      const m = AGENT.exec(raw.trim())
      if (m) {
        try {
          // Cleaned like anything from outside, and never sent to a server until you switch that on again.
          const { backupTeam: _, ...a } = cleanAgent(JSON.parse(m[1]))
          if (a.id && !agents.some((x) => x.id === a.id)) agents.push(a)
        } catch {
          /* not a definition: left out */
        }
      }
      continue
    }
    if (raw === DECISIONS_HEADING) {
      inDecisions = true
      inSkills = false
      inTools = false
      item = undefined
      continue
    }
    if (inDecisions) {
      const m = DECISION.exec(raw.trim())
      if (m) {
        const raw2 = JSON.parse(m[1]) as Partial<BackupDecision>
        const d = cleanDecision(raw2)
        if (d && !decisions.some((x) => x.id === d.id)) decisions.push({ ...d, teamId: String(raw2.teamId ?? '').slice(0, 200) })
      }
      continue
    }
    if (raw === SKILLS_HEADING) {
      inSkills = true
      inTools = false
      inDecisions = false
      item = undefined
      continue
    }
    if (inSkills) {
      const m = SKILL.exec(raw.trim())
      const s = m ? cleanBackupSkill(JSON.parse(m[1]) as Partial<BackupSkill>) : null
      if (s) skills.push(s)
      continue
    }
    if (raw === TOOLS_HEADING) {
      inTools = true
      inDecisions = false
      item = undefined
      continue
    }
    if (inTools) {
      const t = TOOL.exec(raw.trim())
      const d = DISMISSED.exec(raw.trim())
      if (t) {
        const tool = cleanTool(JSON.parse(t[1]) as Partial<TeamTool>)
        if (tool && !tools.accepted.some((x) => x.id === tool.id)) tools.accepted.push(tool)
      } else if (d) {
        const ids = JSON.parse(d[1]) as unknown[]
        tools.dismissed = ids.filter((x): x is string => typeof x === 'string' && TOOL_ID.test(x)).slice(0, 5000)
      }
      continue
    }
    const indented = raw.startsWith('  ')
    const line = indented ? raw.slice(2) : raw
    if (item && indented && META.test(line.trim())) {
      close(line.trim())
      continue
    }
    if (item && (indented || raw === '')) {
      item.push(line)
      continue
    }
    const t = TEAM.exec(raw)
    if (t) {
      team = {
        id: String((JSON.parse(t[2]) as { id?: string }).id ?? ''),
        name: t[1],
        lessons: []
      }
      teams.push(team)
      repo = ''
    } else if (raw.startsWith('### ')) repo = raw.slice(4).trim()
    else if (raw.startsWith('- ') && repo) item = [raw.slice(2)]
  }
  return { exportedAt, teams, ...(tools.accepted.length || tools.dismissed.length || lines.includes(TOOLS_HEADING) ? { tools } : {}), ...(skills.length ? { skills } : {}), ...(decisions.length ? { decisions } : {}), ...(agents.length ? { agents } : {}), ...(profiles.length ? { profiles } : {}) }
}

export type ImportChoice = 'keep' | 'replace' | 'both'

export interface ImportConflict {
  current: Learning
  backup: Learning
}

export interface ImportPlan {
  /** Not in the team yet. */
  added: Learning[]
  /** Already there, same text (or the same lesson under another id). */
  unchanged: number
  /** Same lesson id, different text: the user decides. */
  conflicts: ImportConflict[]
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** Compares backup lessons with what a team has now. */
export function planImport(current: Learning[], incoming: Learning[]): ImportPlan {
  const byId = new Map(current.map((l) => [l.id, l]))
  const texts = new Set(current.map((l) => `${l.repo}\n${norm(l.text)}`))
  const plan: ImportPlan = { added: [], unchanged: 0, conflicts: [] }
  const seen = new Set<string>()
  for (const l of incoming) {
    if (seen.has(l.id)) continue
    seen.add(l.id)
    const same = byId.get(l.id)
    if (same) {
      if (norm(same.text) === norm(l.text) && same.repo === l.repo) plan.unchanged++
      else plan.conflicts.push({ current: same, backup: l })
    } else if (texts.has(`${l.repo}\n${norm(l.text)}`)) plan.unchanged++
    else {
      plan.added.push(l)
      texts.add(`${l.repo}\n${norm(l.text)}`)
    }
  }
  return plan
}
