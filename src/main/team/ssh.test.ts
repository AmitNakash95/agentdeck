import { describe, expect, it } from 'vitest'
import { decodeInvite, encodeInvite } from './invite'
import { checkTarget, explain, remoteEnv, sshArgs } from './ssh'

describe('ssh targets', () => {
  it('accepts user@host, host and ~/.ssh/config aliases', () => {
    for (const host of ['me@studio.local', 'devbox', 'build-01.example.com', 'a.b_c@10.0.0.5']) expect(checkTarget({ host }).host).toBe(host)
  })

  it('refuses anything ssh could read as an option or a second argument', () => {
    for (const host of ['-oProxyCommand=touch /tmp/x', 'me@-oProxyCommand=x', 'a b', 'host;id', 'host\nother', '', '$(id)@h', 'h:22'])
      expect(() => checkTarget({ host }), host).toThrow()
    expect(() => checkTarget({ host: 'h', port: 70000 })).toThrow()
  })

  it('never prompts, pins the host key after first use, and ends options before the host', () => {
    const args = sshArgs({ host: 'me@studio', port: 2222 }, ['-N'])
    expect(args).toEqual(expect.arrayContaining(['BatchMode=yes', 'StrictHostKeyChecking=accept-new', '-p', '2222', '-N']))
    expect(args.slice(-2)).toEqual(['--', 'me@studio'])
  })

  it('explains the usual failures in plain words', () => {
    expect(explain('me@h: Permission denied (publickey).', 255)).toMatch(/SSH keys/)
    expect(explain('ssh: Could not resolve hostname nope', 255)).toMatch(/could not be found/)
    expect(explain('connect to host h port 22: Connection refused', 255)).toMatch(/Remote Login/)
  })

  it('a new remote server listens only on that computer', () => {
    const env = remoteEnv('Ops\nTEAM_TOKEN=x')
    expect(env).toMatch(/^BIND=127\.0\.0\.1$/m)
    expect(env.match(/^TEAM_TOKEN=/gm)).toHaveLength(1)
  })
})

describe('invites to a server behind SSH', () => {
  it('carry the host without anyone’s user name, and round-trip', () => {
    const code = encodeInvite({ url: 'http://127.0.0.1:8787', token: 't', kind: 'selfhosted', team: 'Ops', ssh: { host: 'studio.local', port: 2222, remotePort: 8787 } })
    expect(decodeInvite(code)).toEqual({ url: 'http://127.0.0.1:8787', token: 't', kind: 'selfhosted', team: 'Ops', ssh: { host: 'studio.local', port: 2222, remotePort: 8787 } })
    expect(decodeInvite(encodeInvite({ url: 'https://x', token: 't', kind: 'gcp', team: 'A' })).ssh).toBeUndefined()
  })
})
