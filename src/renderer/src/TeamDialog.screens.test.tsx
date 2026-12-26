// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { TeamSummary, TeamsView } from '../../shared/types'
import { stubApi } from './test/dom'
import { TeamDialog } from './TeamDialog'

const personal = { id: 'personal', name: 'Personal', backend: 'local', user: 'Amit', ok: true, pending: 0 } as TeamSummary
const acme = { id: 't1', name: 'Acme', backend: 'selfhosted', user: 'Amit', ok: true, pending: 0 } as TeamSummary
const view = { user: 'Amit', teams: [personal, acme] } as TeamsView
const pre = { docker: true, dockerRunning: true, terraform: false, gcloud: false, aws: false, railway: false, node: true }

const open = (api: Record<string, unknown> = {}, initial?: Parameters<typeof TeamDialog>[0]['initial']) => {
  const calls = stubApi({
    teams: vi.fn(() => Promise.resolve(view)),
    prerequisites: vi.fn(() => Promise.resolve(pre)),
    projectDir: vi.fn(() => Promise.resolve('/kit')),
    onSetupProgress: vi.fn(() => () => {}),
    ...api
  })
  const onClose = vi.fn()
  render(<TeamDialog onClose={onClose} initial={initial} />)
  return { calls, onClose }
}
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))

describe('Team dialog: adding a team', () => {
  it('walks Your teams → Add a team → Join, and closes', async () => {
    const { onClose } = open()
    await screen.findByText('Your teams')
    await click('+ Add a team')
    expect(screen.getByRole('heading', { name: 'Add a team' })).toBeTruthy()
    await click(/Join a team/)
    expect(screen.getByRole('heading', { name: 'Join a team' })).toBeTruthy()
    await click('← Back')
    expect(screen.getByRole('heading', { name: 'Add a team' })).toBeTruthy()
    await click('← Back')
    expect(screen.getByText('Your teams')).toBeTruthy()
    await click('Close')
    expect(onClose).toHaveBeenCalled()
  })

  it('Personal cannot be opened; a team opens its screen', async () => {
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'member', owner: false, name: 'Amit', team: 'Acme' })), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)) })
    await screen.findByText('Your teams')
    await userEvent.click(screen.getByText('Acme').closest('button')!)
    expect(await screen.findByText(/Ask your team admin/)).toBeTruthy()
  })

  describe('join with an invite code', () => {
    it('needs a code and a name, then joins and returns to the list', async () => {
      const { calls } = open({ joinTeam: vi.fn(() => Promise.resolve()) }, { name: 'join' })
      const join = (await screen.findByRole('button', { name: 'Join' })) as HTMLButtonElement
      expect(join.disabled).toBe(true)
      await userEvent.type(screen.getByPlaceholderText('adk1_…'), 'adk1_abc')
      expect(join.disabled).toBe(false)
      await userEvent.clear(screen.getByDisplayValue('Amit'))
      expect(join.disabled).toBe(true)
      await userEvent.type(screen.getAllByRole('textbox')[1], 'Dana')
      await userEvent.click(join)
      expect(calls.joinTeam).toHaveBeenCalledWith('adk1_abc', 'Dana')
      expect(await screen.findByText('Your teams')).toBeTruthy()
    })

    it('shows why a code was refused (a damaged one, a wrong token) and lets the person retry', async () => {
      open({ joinTeam: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'team:join': Error: This invite code is damaged: copy it again in one piece"))) }, { name: 'join' })
      await userEvent.type(await screen.findByPlaceholderText('adk1_…'), 'adk1_x')
      await click('Join')
      expect((await screen.findByText(/invite code is damaged/)).textContent).not.toMatch(/Error invoking/)
      expect((screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement).disabled).toBe(false)
    })
  })

  describe('connect with a URL and a token', () => {
    it('needs all three, picks the kind, and saves', async () => {
      const { calls } = open({ addTeam: vi.fn(() => Promise.resolve()) }, { name: 'manual' })
      const connect = (await screen.findByRole('button', { name: 'Connect' })) as HTMLButtonElement
      expect(connect.disabled).toBe(true)
      await click('Railway')
      await userEvent.type(screen.getByPlaceholderText('https://…'), '  https://t.example.com ')
      await userEvent.type(document.querySelector('input[type=password]')!, ' tok ')
      expect(connect.disabled).toBe(false)
      await userEvent.click(connect)
      expect(calls.addTeam).toHaveBeenCalledWith({ backend: 'railway', user: 'Amit', url: 'https://t.example.com', token: 'tok' })
    })

    it('shows the server’s refusal', async () => {
      open({ addTeam: vi.fn(() => Promise.reject(new Error('127.0.0.1:1 answered 401: the token was rejected'))) }, { name: 'manual' })
      await userEvent.type(await screen.findByPlaceholderText('https://…'), 'http://x')
      await userEvent.type(document.querySelector('input[type=password]')!, 'bad')
      await click('Connect')
      expect(await screen.findByText(/the token was rejected/)).toBeTruthy()
    })
  })
})

describe('Team dialog: creating a team', () => {
  it('offers six homes and copies the setup prompt for an AI assistant', async () => {
    const { calls } = open({}, { name: 'create' })
    for (const t of ['This computer', 'Your remote computer', 'Google Cloud', 'AWS', 'Railway', 'Supabase']) expect(await screen.findByText(t)).toBeTruthy()
    await click('Copy prompt')
    expect(calls.copy).toHaveBeenCalledWith(expect.stringContaining('/kit'))
    expect(await screen.findByText('Copied ✓')).toBeTruthy()
  })

  it('this computer: shows what is missing and starts the server only when Docker runs', async () => {
    open({ prerequisites: vi.fn(() => Promise.resolve({ ...pre, dockerRunning: false })) }, { name: 'create', where: 'local' })
    const start = (await screen.findByRole('button', { name: 'Start team server' })) as HTMLButtonElement
    await waitFor(() => expect(screen.getByText(/Open Docker Desktop and wait/)).toBeTruthy())
    expect(start.disabled).toBe(true)
  })

  it('this computer: starts the server, passing the LAN choice', async () => {
    const { calls } = open({ setupLocalServer: vi.fn(() => Promise.resolve()) }, { name: 'create', where: 'local' })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Start team server' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(screen.getByRole('checkbox'))
    await click('Start team server')
    expect(calls.setupLocalServer).toHaveBeenCalledWith('My team', 'Amit', true)
    expect(await screen.findByText('Your teams')).toBeTruthy()
    await click('Close')
  })

  it('this computer: reports why Docker could not start it, and Check again asks again', async () => {
    const { calls } = open({ setupLocalServer: vi.fn(() => Promise.reject(new Error('Docker could not start the server: port is already allocated'))) }, { name: 'create', where: 'local' })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Start team server' }) as HTMLButtonElement).disabled).toBe(false))
    await click('Start team server')
    expect(await screen.findByText(/port is already allocated/)).toBeTruthy()
    const before = calls.prerequisites.mock.calls.length
    await click('Check again')
    expect(calls.prerequisites.mock.calls.length).toBe(before + 1)
  })

  it('remote computer: needs a host, keeps only digits in the port, and shows progress and errors', async () => {
    const setupRemoteServer = vi.fn(() => Promise.reject(new Error('SSH refused the login')))
    open({ setupRemoteServer, onSetupProgress: vi.fn((cb: (s: string) => void) => (cb('Copying the server'), () => {})) }, { name: 'create', where: 'remote' })
    const go = (await screen.findByRole('button', { name: 'Set up on that computer' })) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    await userEvent.type(screen.getByPlaceholderText(/studio.local/), 'me@box')
    await userEvent.type(screen.getByPlaceholderText('22'), '2a2b')
    expect((screen.getByPlaceholderText('22') as HTMLInputElement).value).toBe('22')
    await userEvent.click(go)
    expect(setupRemoteServer).toHaveBeenCalledWith({ host: 'me@box', port: 22 }, 'My team', 'Amit')
    expect(await screen.findByText(/SSH refused the login/)).toBeTruthy()
  })

  it('remote computer: leaves the port out when blank', async () => {
    const setupRemoteServer = vi.fn(() => Promise.resolve())
    open({ setupRemoteServer }, { name: 'create', where: 'remote' })
    await userEvent.type(await screen.findByPlaceholderText(/studio.local/), 'box')
    await click('Set up on that computer')
    expect(setupRemoteServer).toHaveBeenCalledWith({ host: 'box', port: undefined }, 'My team', 'Amit')
  })

  it.each([
    ['gcp', 'deploy/gcp/deploy.sh', /Google Cloud CLI/],
    ['aws', 'deploy/aws/deploy.sh', /AWS CLI/],
    ['railway', 'deploy/railway/deploy.sh', /Railway CLI/]
  ] as const)('%s: shows the tools to install and the command to run', async (where, script, tool) => {
    open({}, { name: 'create', where })
    expect(await screen.findByText(tool)).toBeTruthy()
    expect(await screen.findByText((text) => text.includes('/kit/' + script))).toBeTruthy()
    expect(screen.getByText('3. Paste the invite code it prints at the end')).toBeTruthy()
  })

  it('gcp: puts the project id into the command', async () => {
    open({}, { name: 'create', where: 'gcp' })
    await userEvent.type(await screen.findByPlaceholderText('my-project-123'), ' my-proj ')
    expect(await screen.findByText(/deploy\.sh" my-proj/)).toBeTruthy()
  })

  it('supabase: shows the schema file to run and the connection form', async () => {
    open({}, { name: 'create', where: 'cloud' })
    expect(await screen.findByText('/kit/supabase/schema.sql')).toBeTruthy()
    expect(screen.getByText('Project URL')).toBeTruthy()
    expect(screen.getByText('anon key')).toBeTruthy()
  })

  it('copies a command and says so', async () => {
    const { calls } = open({}, { name: 'create', where: 'railway' })
    await screen.findByText(/Railway CLI/)
    await click('Copy')
    expect(calls.copy).toHaveBeenCalled()
    expect(await screen.findByText('Copied')).toBeTruthy()
  })
})

describe('Team screen: repositories and remote agents', () => {
  const team = (api: Record<string, unknown>) =>
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'admin', owner: true, name: 'Amit', team: 'Acme' })), members: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)), ...api }, { name: 'team', id: 't1' })

  it('an admin adds a repository rule and the list updates', async () => {
    const addRepoRule = vi.fn(() => Promise.resolve(['github.com/acme/*']))
    team({ repoRules: vi.fn(() => Promise.resolve([])), addRepoRule })
    expect(await screen.findByText(/accepts any repository. List the ones/)).toBeTruthy()
    const accept = screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement
    expect(accept.disabled).toBe(true)
    await userEvent.type(screen.getByLabelText('Repository to accept'), ' github.com/acme/* ')
    await userEvent.click(accept)
    expect(addRepoRule).toHaveBeenCalledWith('t1', 'github.com/acme/*')
    expect(await screen.findByText('every repository of this owner')).toBeTruthy()
    expect(screen.getByText(/accepts only these repositories/)).toBeTruthy()
  })

  it('the creator asks for a second person on lessons, and sees why it could not be changed', async () => {
    const setSecondPerson = vi.fn<(t: string, on: boolean) => Promise<void>>(() => Promise.resolve())
    team({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'admin', owner: true, name: 'Amit', team: 'Acme', secondPerson: false })), repoRules: vi.fn(() => Promise.resolve([])), setSecondPerson })
    const box = (await screen.findByRole('checkbox', { name: /somebody else approves it/ })) as HTMLInputElement
    await userEvent.click(box)
    expect(setSecondPerson).toHaveBeenCalledWith('t1', true)
    await waitFor(() => expect(box.checked).toBe(true))
    setSecondPerson.mockRejectedValueOnce(new Error('403: only the creator'))
    await userEvent.click(box)
    expect(await screen.findByText(/only the creator/)).toBeTruthy()
    expect(box.checked).toBe(true)
  })

  it('shows why a rule was refused', async () => {
    team({ repoRules: vi.fn(() => Promise.resolve([])), addRepoRule: vi.fn(() => Promise.reject(new Error('400: use host/owner/name'))) })
    await userEvent.type(await screen.findByLabelText('Repository to accept'), 'github.com')
    await click('Accept')
    expect(await screen.findByText(/use host\/owner\/name/)).toBeTruthy()
  })

  it('removing one of several rules is immediate; the last one asks first', async () => {
    const removeRepoRule = vi.fn((_t: string, r: string) => Promise.resolve(r === 'a/b/c' ? ['d/e/f'] : []))
    team({ repoRules: vi.fn(() => Promise.resolve(['a/b/c', 'd/e/f'])), removeRepoRule })
    await screen.findByText('a/b/c')
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    expect(removeRepoRule).toHaveBeenCalledWith('t1', 'a/b/c')
    await waitFor(() => expect(screen.queryByText('a/b/c')).toBeNull())
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', ask)
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(ask).toHaveBeenCalled()
    expect(removeRepoRule).toHaveBeenCalledTimes(1) // said no
    ask.mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeRepoRule).toHaveBeenCalledTimes(2)
    expect(await screen.findByText(/accepts any repository/)).toBeTruthy()
  })

  it('a member sees the rules but cannot change them', async () => {
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'member', owner: false, name: 'Amit', team: 'Acme' })), repoRules: vi.fn(() => Promise.resolve(['a/b/c'])), mcpEndpoint: vi.fn(() => Promise.resolve(null)) }, { name: 'team', id: 't1' })
    await screen.findByText('a/b/c')
    expect(screen.queryByLabelText('Repository to accept')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(screen.getByText(/accepts only these repositories/)).toBeTruthy()
  })

  it('a member of an open team is told the admin can limit it', async () => {
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'member', owner: false, name: 'Amit', team: 'Acme' })), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)) }, { name: 'team', id: 't1' })
    expect(await screen.findByText(/Your admin can limit it/)).toBeTruthy()
  })

  it('shows the commands for connecting a remote agent only when asked', async () => {
    team({ repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve({ url: 'https://t.example.com/mcp', token: 'tok' })) })
    expect(screen.queryByText(/claude mcp add/)).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Show connection commands' }))
    expect(screen.getByText(/claude mcp add --transport http agentdeck https:\/\/t.example.com\/mcp/)).toBeTruthy()
    expect(screen.getByText(/"mcpServers"/)).toBeTruthy()
  })

  it('a Supabase team shows its shared invite code on request', async () => {
    const sup = { ...acme, backend: 'cloud' } as TeamSummary
    open({ teams: vi.fn(() => Promise.resolve({ ...view, teams: [personal, sup] })), teamInfo: vi.fn(() => Promise.resolve(null)), shareCode: vi.fn(() => Promise.resolve('adk1_shared')), mcpEndpoint: vi.fn(() => Promise.resolve(null)) }, { name: 'team', id: 't1' })
    await userEvent.click(await screen.findByRole('button', { name: 'Show invite code' }))
    expect(await screen.findByText('adk1_shared')).toBeTruthy()
    expect(screen.getByText(/rotate the key in Supabase/)).toBeTruthy()
  })

  it('says a team is offline and how many lessons wait to upload', async () => {
    const off = { ...acme, ok: false, error: 'Cannot reach t.example.com', pending: 2 } as TeamSummary
    open({ teams: vi.fn(() => Promise.resolve({ ...view, teams: [personal, off] })), teamInfo: vi.fn(() => Promise.resolve(null)), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)) }, { name: 'team', id: 't1' })
    expect(await screen.findByText(/offline: Cannot reach t.example.com/)).toBeTruthy()
    expect(screen.getByText(/2 lesson\(s\) waiting to upload/)).toBeTruthy()
  })
})

describe('Team dialog: small paths', () => {
  it('Add a team → Create a team → pick a home → name and edit the fields', async () => {
    const { calls } = open({ setupLocalServer: vi.fn(() => Promise.resolve()) })
    await screen.findByText('Your teams')
    await click('+ Add a team')
    await click(/Create a team/)
    await userEvent.click(await screen.findByText('This computer'))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Start team server' }) as HTMLButtonElement).disabled).toBe(false))
    const [team, you] = screen.getAllByRole('textbox')
    await userEvent.clear(team)
    await userEvent.type(team, 'Ops')
    await userEvent.clear(you)
    await userEvent.type(you, 'Dana')
    await click('Start team server')
    expect(calls.setupLocalServer).toHaveBeenCalledWith('Ops', 'Dana', false)
  })

  it('Add a team → connect with a URL and token instead; edits the name', async () => {
    const { calls } = open({ addTeam: vi.fn(() => Promise.resolve()) })
    await screen.findByText('Your teams')
    await click('+ Add a team')
    await click('Connect with a URL and token instead')
    const name = await screen.findByDisplayValue('Amit')
    await userEvent.clear(name)
    await userEvent.type(name, 'Dana')
    await userEvent.type(screen.getByPlaceholderText('https://…'), 'http://x')
    await userEvent.type(document.querySelector('input[type=password]')!, 'tok')
    await click('Connect')
    expect(calls.addTeam).toHaveBeenCalledWith(expect.objectContaining({ user: 'Dana' }))
  })

  it('remote: edits the team and your name', async () => {
    const setupRemoteServer = vi.fn(() => Promise.resolve())
    open({ setupRemoteServer }, { name: 'create', where: 'remote' })
    await userEvent.type(await screen.findByPlaceholderText(/studio.local/), 'box')
    const [, , team, you] = screen.getAllByRole('textbox')
    await userEvent.clear(team)
    await userEvent.type(team, 'Ops')
    await userEvent.clear(you)
    await userEvent.type(you, 'Dana')
    await click('Set up on that computer')
    expect(setupRemoteServer).toHaveBeenCalledWith({ host: 'box', port: undefined }, 'Ops', 'Dana')
  })

  it('the copied marks go away by themselves', async () => {
    open({}, { name: 'create' })
    await userEvent.click(await screen.findByRole('button', { name: 'Copy prompt' }))
    expect(await screen.findByText('Copied ✓')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('Copy prompt')).toBeTruthy(), { timeout: 3000 })
  }, 8000)

  it('a command’s copied mark goes away too', async () => {
    open({}, { name: 'create', where: 'railway' })
    await screen.findByText(/Railway CLI/)
    await click('Copy')
    expect(await screen.findByText('Copied')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy(), { timeout: 3000 })
  }, 8000)

  it('does not warn about plain HTTP for a code that is not readable', async () => {
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'admin', owner: true, name: 'Amit', team: 'Acme' })), members: vi.fn(() => Promise.resolve([])), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)), inviteMember: vi.fn(() => Promise.resolve('adk1_!!!not-base64')) }, { name: 'team', id: 't1' })
    await userEvent.type(await screen.findByPlaceholderText('Their name'), 'Dana')
    await click('Create invite')
    expect(await screen.findByText('adk1_!!!not-base64')).toBeTruthy()
    expect(screen.queryByText(/plain HTTP/)).toBeNull()
  })

  it('keeps a member when removing them fails, showing why, and Cancel closes the question', async () => {
    const dana = { id: 'id-Dana', name: 'Dana', role: 'member', createdAt: '2026-12-01T10:00:00.000Z', revoked: false }
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, role: 'admin', owner: true, name: 'Amit', team: 'Acme' })), members: vi.fn(() => Promise.resolve([dana])), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)), revokeMember: vi.fn(() => Promise.reject(new Error('Cannot reach t.example.com'))) }, { name: 'team', id: 't1' })
    await screen.findByText('Dana')
    await click('Remove')
    await click('Cancel')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await click('Remove')
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/Cannot reach t.example.com/)).toBeTruthy()
    expect(screen.getByText('Dana', { selector: 'span' })).toBeTruthy()
  })
})

describe('Team screen: who approves suggested lessons', () => {
  const open2 = (info: Record<string, unknown>, api: Record<string, unknown> = {}) =>
    open({ teamInfo: vi.fn(() => Promise.resolve({ ok: true, name: 'Amit', team: 'Acme', ...info })), members: vi.fn(() => Promise.resolve([])), repoRules: vi.fn(() => Promise.resolve([])), mcpEndpoint: vi.fn(() => Promise.resolve(null)), ...api }, { name: 'team', id: 't1' })

  it('the creator chooses between admins only (the default) and every member', async () => {
    const setReviewBy = vi.fn(() => Promise.resolve())
    open2({ role: 'admin', owner: true }, { setReviewBy })
    const select = (await screen.findByLabelText('Who approves suggested lessons')) as HTMLSelectElement
    expect(select.value).toBe('admin')
    expect(screen.getByText(/Only the admins and the creator can approve/)).toBeTruthy()
    await userEvent.selectOptions(select, 'members')
    expect(setReviewBy).toHaveBeenCalledWith('t1', 'members')
    expect(await screen.findByText(/Every member of this team can approve/)).toBeTruthy()
  })

  it('shows why it could not be changed, and keeps the old choice', async () => {
    open2({ role: 'admin', owner: true, reviewBy: 'members' }, { setReviewBy: vi.fn(() => Promise.reject(new Error('403: only the team’s creator can change who approves lessons'))) })
    const select = (await screen.findByLabelText('Who approves suggested lessons')) as HTMLSelectElement
    expect(select.value).toBe('members')
    await userEvent.selectOptions(select, 'admin')
    expect(await screen.findByText(/only the team’s creator can change/)).toBeTruthy()
    expect(screen.getByText(/Every member of this team can approve/)).toBeTruthy()
  })

  it('an admin or a member sees the rule but cannot change it', async () => {
    open2({ role: 'admin', owner: false })
    expect(await screen.findByText('Only the team’s creator can change this.')).toBeTruthy()
    expect(screen.queryByLabelText('Who approves suggested lessons')).toBeNull()
  })
})
