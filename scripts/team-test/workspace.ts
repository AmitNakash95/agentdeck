// Workspace checks against a real team server: several teams on one server, roles, and named expiring credentials.
// Used by run.ts (the Docker server) and runnable alone: `node scripts/team-test/workspace.mjs <url> <owner token>`.

type Check = (cond: unknown, msg: string) => void
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export async function workspaceChecks(url: string, owner: string, check: Check): Promise<void> {
  const api = async (token: string, method: string, path: string, body?: unknown, team?: string): Promise<{ status: number; data: J }> => {
    const res = await fetch(url + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(team ? { 'agentdeck-team': team } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await res.text()
    return { status: res.status, data: text ? JSON.parse(text) : {} }
  }
  const mcp = async (token: string, name: string, args: J = {}, team?: string): Promise<J> => {
    const res = await fetch(url + '/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(team ? { 'agentdeck-team': team } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    })
    return res.status === 200 ? (await res.json()).result : { status: res.status }
  }
  const run = `${Date.now().toString(36)}`
  const repo = `github.com/acme-${run}/shop`
  const lesson = (id: string, text: string) => ({ id, repo, text, author: 'x', session: 's', agent: 'claude', createdAt: new Date().toISOString() })
  const uuid = () => crypto.randomUUID()

  // Teams: only the owner creates them.
  const who = await api(owner, 'GET', '/v1/whoami')
  check(who.data.teamId === 'default' && who.data.owner === true, 'workspace: the server starts with its one team, and the admin token is the owner')
  const platform = (await api(owner, 'POST', '/v1/teams', { name: `Platform ${run}` })).data
  const payments = (await api(owner, 'POST', '/v1/teams', { name: `Payments ${run}` })).data
  check(platform.id && payments.id && platform.id !== payments.id, 'workspace: the owner creates teams')
  check((await api(owner, 'POST', '/v1/teams', { name: `platform ${run}` })).status === 409, 'workspace: a team name is unique')

  // A person in one team only.
  const dana = (await api(owner, 'POST', '/v1/members', { name: 'Dana' }, platform.id)).data
  check((await api(dana.token, 'POST', '/v1/teams', { name: 'Mine' })).status === 403, 'workspace: a member cannot create a team')
  const w = await api(dana.token, 'GET', '/v1/whoami')
  check(w.data.teamId === platform.id && w.data.role === 'member', 'workspace: a person in one team needs no header (old invite codes keep working)')
  check((await api(dana.token, 'GET', '/v1/whoami', undefined, payments.id)).status === 403, 'workspace: a person cannot act in a team they are not in')
  check((await api(dana.token, 'GET', '/v1/whoami', undefined, 'no-such-team')).status === 404, 'workspace: an unknown team is not found')
  check(JSON.stringify((await api(dana.token, 'GET', '/v1/teams')).data.map((t: J) => t.id)) === JSON.stringify([platform.id]), 'workspace: a person lists only their own teams')

  // Data stays in its team.
  await api(dana.token, 'POST', '/v1/learnings', lesson(uuid(), 'platform lesson'))
  await api(dana.token, 'PUT', '/v1/presence', [{ id: `p-${run}`, repo, user: 'Dana', machine: 'mac', title: 'task', branch: 'main', agent: 'claude', status: 'running' }])
  const seen = (token: string, team: string) => api(token, 'GET', `/v1/learnings?repo=${encodeURIComponent(repo)}`, undefined, team)
  check((await seen(owner, platform.id)).data.length === 1, 'workspace: a lesson is saved in its team')
  check((await seen(owner, payments.id)).data.length === 0 && (await seen(owner, 'default')).data.length === 0, "workspace: another team's lessons do not show the lesson")
  const live = (team: string) => api(owner, 'GET', `/v1/presence?all=1&since=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}`, undefined, team)
  check((await live(platform.id)).data.length === 1 && (await live(payments.id)).data.length === 0, 'workspace: sessions show only in their team')
  check((await mcp(dana.token, 'list_projects')).structuredContent.projects.length === 1, 'workspace: MCP lists the projects of the caller team')
  check((await mcp(owner, 'list_projects', {}, payments.id)).structuredContent.projects.length === 0, "workspace: MCP in another team sees none of them")

  // Repository lists are per team.
  await api(owner, 'POST', '/v1/repos', { pattern: `github.com/acme-${run}/*` }, platform.id)
  check((await api(owner, 'GET', '/v1/repos', undefined, payments.id)).data.rules.length === 0, 'workspace: a team lists its own repositories')
  check((await api(dana.token, 'POST', '/v1/learnings', { ...lesson(uuid(), 'x'), repo: 'github.com/other/x' })).status === 403, 'workspace: the lock of a team refuses other repositories')
  check((await api(owner, 'POST', '/v1/learnings', { ...lesson(uuid(), 'x'), repo: 'github.com/other/x' }, payments.id)).status === 200, 'workspace: another team without a list accepts them')

  // Skills are per team.
  await api(owner, 'POST', '/v1/skills', { name: 'only-platform', description: 'd', files: [{ path: 'SKILL.md', content: '# x' }] }, platform.id)
  check((await api(dana.token, 'GET', '/v1/skills')).data.length === 1 && (await api(owner, 'GET', '/v1/skills', undefined, payments.id)).data.length === 0, 'workspace: skills belong to a team')

  // Credentials: a member makes agent credentials for themself, bound to the team.
  check((await api(dana.token, 'POST', '/v1/credentials', { name: 'laptop', kind: 'device' })).status === 403, 'credentials: a member cannot make a machine credential')
  check((await api(dana.token, 'POST', '/v1/credentials', { name: 'ci', kind: 'agent', days: 400 })).status === 400, 'credentials: an agent credential lasts at most a year')
  const agent = (await api(dana.token, 'POST', '/v1/credentials', { name: 'ci', kind: 'agent', days: 30 })).data
  check(agent.token?.startsWith('ada_') && Date.parse(agent.expiresAt) > Date.now(), 'credentials: an agent credential is named, expiring, and shown once')
  check((await api(agent.token, 'GET', '/v1/whoami')).data.teamId === platform.id, 'credentials: an agent works in its team')
  check((await api(agent.token, 'GET', '/v1/whoami', undefined, payments.id)).status === 403, 'credentials: an agent cannot move to another team')
  check((await api(agent.token, 'POST', '/v1/credentials', { name: 'more', kind: 'agent' })).status === 403, 'credentials: an agent cannot make credentials')
  check((await api(agent.token, 'POST', '/v1/members', { name: 'x' })).status === 403, 'credentials: an agent cannot add people')
  const started = await mcp(agent.token, 'start_session', { repo, title: 'ci run' })
  check(!started.isError && (await live(platform.id)).data.some((p: J) => p.title === 'ci run'), 'credentials: an agent registers sessions over MCP in its team')
  const listed = (await api(dana.token, 'GET', '/v1/credentials')).data
  check(listed.length === 1 && listed[0].name === 'ci' && !listed[0].token && listed[0].lastSeen, 'credentials: a person lists their own, without tokens, with when each was last used')

  // A second team: now a header is needed, and the agent stays where it was made.
  await api(owner, 'POST', '/v1/teams/members', { member_id: dana.id }, payments.id)
  check((await api(dana.token, 'GET', '/v1/whoami')).status === 400, 'workspace: a person in several teams must say which')
  check((await api(dana.token, 'GET', '/v1/whoami', undefined, payments.id)).data.teamId === payments.id, 'workspace: and then acts in it')
  check((await api(agent.token, 'GET', '/v1/whoami')).data.teamId === platform.id, 'credentials: an agent keeps its team when its person joins another')

  // A team admin manages their team only.
  await api(owner, 'POST', '/v1/teams/members', { member_id: dana.id, role: 'admin' }, platform.id)
  check((await api(dana.token, 'GET', '/v1/whoami', undefined, platform.id)).data.role === 'admin', 'roles: the owner makes a person a team admin')
  check((await api(agent.token, 'GET', '/v1/whoami')).data.role === 'member', 'roles: an agent is never an admin, whoever it belongs to')
  const eli = (await api(dana.token, 'POST', '/v1/members', { name: 'Eli' }, platform.id)).data
  check(!!eli.token, 'roles: a team admin adds a person to their team')
  check((await api(dana.token, 'POST', '/v1/members', { name: 'No' }, payments.id)).status === 403, 'roles: and only to a team they are a member of')
  check((await api(dana.token, 'POST', '/v1/repos', { pattern: 'github.com/x/y' }, payments.id)).status === 403, 'roles: a member of another team cannot change its repositories')
  const device = (await api(dana.token, 'POST', '/v1/credentials', { name: "Eli's Mac", kind: 'device', member_id: eli.id }, platform.id)).data
  check(device.token?.startsWith('add_'), 'credentials: a team admin makes a machine credential for a person in the team')
  check((await api(dana.token, 'POST', '/v1/credentials', { name: 'x', kind: 'device', member_id: uuid() }, platform.id)).status === 404, 'credentials: not for someone outside the team')
  check((await api(device.token, 'GET', '/v1/whoami')).data.name === 'Eli', 'credentials: a machine credential acts as its person')
  check((await api(device.token, 'POST', '/v1/credentials/renew')).status === 200, 'credentials: a machine renews itself')
  check((await api(agent.token, 'POST', '/v1/credentials/renew')).status === 400, 'credentials: an agent credential is reissued, not renewed')
  check((await api(dana.token, 'GET', '/v1/credentials?all=1', undefined, platform.id)).data.some((c: J) => c.name === "Eli's Mac"), "credentials: a team admin lists the team's credentials")
  check((await api(eli.token, 'GET', '/v1/credentials?all=1')).status === 403, "credentials: a member cannot")
  await api(dana.token, 'POST', '/v1/credentials/revoke', { id: device.id }, platform.id)
  check((await api(device.token, 'GET', '/v1/whoami')).status === 401, 'credentials: one credential is revoked alone')
  check((await api(eli.token, 'GET', '/v1/whoami')).status === 200, "credentials: the person's other tokens keep working")

  // Removing someone from a team is not removing them from the workspace.
  await api(dana.token, 'POST', '/v1/members/revoke', { id: eli.id }, platform.id)
  check((await api(eli.token, 'GET', '/v1/whoami')).status === 403, 'roles: a team admin removes a person from their team, and they are out of it')
  const eliAgent = (await api(owner, 'POST', '/v1/credentials', { name: 'eli-ci', kind: 'agent', member_id: eli.id }, platform.id))
  check(eliAgent.status === 404, 'credentials: nobody makes credentials for a person who is not in the team')

  // The owner revokes a person everywhere: every credential stops.
  await api(owner, 'POST', '/v1/members/revoke', { id: dana.id })
  check((await api(dana.token, 'GET', '/v1/whoami', undefined, platform.id)).status === 401, 'roles: the owner revokes a person everywhere')
  check((await api(agent.token, 'GET', '/v1/whoami')).status === 401, "credentials: and so are the person's agents")
}
