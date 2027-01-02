// @vitest-environment node
// The server's own scripts, with a stand-in for Docker: what they write, refuse and say.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A copy of the folders the scripts need, and a `docker` that writes down what it was asked and answers a version. */
function folder({ openssl = '', docker = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agentdeck-scripts-'))
  for (const dir of ['server', 'deploy']) mkdirSync(join(root, dir))
  for (const f of ['setup.sh', 'upgrade.sh', 'backup.sh', 'restore.sh', 'docker-compose.yml', 'package.json']) cpSync(resolve('server', f), join(root, 'server', f))
  for (const f of ['preflight.sh', 'invite.mjs', 'previous.mjs']) if (existsSync(resolve('deploy', f))) cpSync(resolve('deploy', f), join(root, 'deploy', f))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const tool = (name: string, text: string) => (writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`), chmodSync(join(bin, name), 0o755))
  // The version of these files; the server that runs is 1.0.0.
  const files = (version: string) => writeFileSync(join(root, 'server', 'package.json'), `{\n  "name": "x",\n  "version": "${version}",\n  "private": true\n}\n`)
  tool(
    'docker',
    `echo "PORT=$PORT TEAM_NAME=$TEAM_NAME TEAM_TOKEN=$TEAM_TOKEN POSTGRES_PASSWORD=$POSTGRES_PASSWORD BIND=$BIND $*" >> "${root}/asked"
case "$*" in
${docker}
  *"node -p"*) echo 1.0.0 ;;
  *"ps -q server"*) echo abc ;;
  inspect*) echo sha256:abc ;;
  *pg_dump*) echo "CREATE TABLE public.members ("; echo "-- PostgreSQL database dump complete" ;;
  *"psql -q"*) cat > "${root}/restored" ;;
esac
exit 0`
  )
  if (openssl) tool('openssl', openssl)
  const run = (script: string, args: string[] = [], env: object = {}) => {
    const r = spawnSync('bash', [join(root, 'server', script), ...args], { encoding: 'utf8', input: '', cwd: root, env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, ...env } as never })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  const env = () => readFileSync(join(root, 'server', '.env'), 'utf8')
  const code = (out: string) => JSON.parse(Buffer.from(/adk1_([\w-]+)/.exec(out)![1], 'base64url').toString()) as { u: string; t: string; n: string }
  return { root, files, run, env, code, asked: () => readFileSync(join(root, 'asked'), 'utf8') }
}

// bash, POSIX file modes and `:` in PATH: not on Windows, where the scripts run in WSL or Git Bash.
const posix = process.platform !== 'win32'

describe.runIf(posix)('setup.sh', () => {
  it('keeps a team name as it was typed, also with # and $', () => {
    const f = folder()
    const { status, out } = f.run('setup.sh', ['First #1 "$HOME" team'])
    expect(status, out).toBe(0)
    expect(f.env()).toContain('TEAM_NAME="First #1 \\"\\$HOME\\" team"')
    expect(f.code(out).n).toBe('First #1 "$HOME" team')
    // The same after a second run, which reads it back.
    expect(f.code(f.run('setup.sh').out)).toEqual(f.code(out))
  })

  it('does not hand out one server’s code for another', () => {
    const f = folder()
    const first = f.env
    f.run('setup.sh', ['First'])
    const before = first()
    const second = f.run('setup.sh', ['Test team'], { AGENTDECK_PROJECT: 'agentdeck-test', PORT: '8790' })
    expect(second.status).toBe(1)
    expect(second.out).toContain("is the server 'agentdeck'")
    expect(second.out).not.toContain('adk1_')
    expect(first()).toBe(before)
    // In a copy of its own it works, and keeps its port when run without one.
    const own = folder()
    const made = own.run('setup.sh', ['Test team'], { AGENTDECK_PROJECT: 'agentdeck-test', PORT: '8790' })
    expect(own.code(made.out)).toMatchObject({ u: 'http://127.0.0.1:8790', n: 'Test team' })
    expect(own.code(own.run('setup.sh', [], { AGENTDECK_PROJECT: 'agentdeck-test' }).out).u).toBe('http://127.0.0.1:8790')
  })

  it('lets .env decide, not a variable of the same name in the shell', () => {
    const f = folder()
    f.run('setup.sh', ['First'], { TEAM_NAME: 'Other' })
    expect(f.asked()).toContain('PORT= TEAM_NAME= TEAM_TOKEN= POSTGRES_PASSWORD= BIND= compose -p agentdeck up')
  })

  it('takes over a .env from before the project was written in it', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), 'TEAM_TOKEN=tok\nPOSTGRES_PASSWORD=p\nPORT=8787\nTEAM_NAME=Old team\nBIND=127.0.0.1\n')
    const { status, out } = f.run('setup.sh')
    expect(status, out).toBe(0)
    expect(f.code(out)).toMatchObject({ n: 'Old team', t: 'tok' })
    expect(f.env()).toContain('AGENTDECK_PROJECT=agentdeck\n')
  })

  it('asks Docker whose .env from before that is, and does not guess', () => {
    const old = 'TEAM_TOKEN=tok\nPOSTGRES_PASSWORD=p\nPORT=8790\nTEAM_NAME=T\nBIND=127.0.0.1\n'
    const other = { AGENTDECK_PROJECT: 'agentdeck-test' }
    const mine = folder({ docker: '*working_dir=*) echo agentdeck-test ;;' })
    writeFileSync(join(mine.root, 'server', '.env'), old)
    const plain = mine.run('setup.sh')
    expect(plain.status).toBe(1)
    expect(plain.out).toContain("is the server 'agentdeck-test'")
    expect(mine.run('setup.sh', [], other).status).toBe(0)
    expect(mine.env()).toContain('AGENTDECK_PROJECT=agentdeck-test\n')
    // Its containers are gone: it says how to go on, and names no other server.
    const gone = folder()
    writeFileSync(join(gone.root, 'server', '.env'), old)
    const { status, out } = gone.run('setup.sh', [], other)
    expect(status).toBe(1)
    expect(out).toContain('add the line AGENTDECK_PROJECT=agentdeck-test')
    expect(out).not.toContain("'agentdeck'")
    expect(gone.env()).toBe(old)
  })

  it('repairs a team name an older version wrote without quotes', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), 'TEAM_TOKEN=tok\nPOSTGRES_PASSWORD=p\nPORT=8787\nTEAM_NAME=Acme #1 $team\nBIND=127.0.0.1\n')
    expect(f.code(f.run('setup.sh').out).n).toBe('Acme #1 $team')
    expect(f.env()).toContain('TEAM_NAME="Acme #1 \\$team"\n')
  })

  it('writes nothing when it cannot make a token', () => {
    const f = folder({ openssl: 'exit 0' })
    expect(f.run('setup.sh').status).toBe(1)
    expect(existsSync(join(f.root, 'server', '.env'))).toBe(false)
  })
})

describe.runIf(posix)('upgrade.sh', () => {
  const env = 'TEAM_TOKEN=t\nAGENTDECK_PROJECT=agentdeck-test\n'
  it('says when nothing newer was there to install, and picks this folder’s server', () => {
    const f = folder()
    f.files('1.0.0')
    writeFileSync(join(f.root, 'server', '.env'), env)
    const { out } = f.run('upgrade.sh')
    expect(out).toContain('not a clone of AgentDeck')
    expect(out).toContain('Still on version 1.0.0')
    expect(out).not.toContain('Updated to')
    expect(f.asked()).toContain('-p agentdeck-test ')
  })

  it('says what it updated to', () => {
    const f = folder()
    f.files('2.0.0')
    writeFileSync(join(f.root, 'server', '.env'), env)
    const { out } = f.run('upgrade.sh', ['--no-pull'])
    expect(out).toContain('Updated to 2.0.0')
    expect(out).not.toContain('not a clone')
  })

  it('does not pull a repository that merely holds a copy of this folder', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), env)
    execFileSync('git', ['init', '-q', f.root])
    expect(f.run('upgrade.sh').out).toContain('not a clone of AgentDeck')
  })

  it('lets .env decide, not a variable of the same name in the shell', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), env)
    const shell = { PORT: '9999', TEAM_NAME: 'Other', TEAM_TOKEN: 'other', POSTGRES_PASSWORD: 'other', BIND: '0.0.0.0' }
    const file = join(f.root, 'b.sql')
    expect(f.run('upgrade.sh', ['--no-pull'], shell).status).toBe(0)
    expect(f.run('backup.sh', [file], shell).status).toBe(0)
    expect(f.run('restore.sh', [file], shell).status).toBe(0)
    expect(f.asked()).toContain('up -d --build --wait')
    expect(f.asked()).not.toMatch(/9999|[Oo]ther|0\.0\.0\.0/)
  })

  it('finds the server of a .env that does not name it, writes it down, and asks when there are several', () => {
    const f = folder({ docker: '*working_dir=*) echo agentdeck-test ;;' })
    writeFileSync(join(f.root, 'server', '.env'), 'TEAM_TOKEN=t')
    expect(f.run('upgrade.sh', ['--no-pull']).status).toBe(0)
    expect(f.asked()).not.toContain('-p agentdeck ')
    expect(f.env()).toBe('TEAM_TOKEN=t\nAGENTDECK_PROJECT=agentdeck-test\n')
    const two = folder({ docker: '*working_dir=*) printf "a\\nb\\n" ;;' })
    writeFileSync(join(two.root, 'server', '.env'), 'TEAM_TOKEN=t\n')
    const { status, out } = two.run('upgrade.sh', ['--no-pull'])
    expect(status).toBe(1)
    expect(out).toContain('with one of: a b')
    expect(two.asked()).not.toContain(' compose -p')
  })

  it('names the image itself in the way back, as Compose lists the database’s too', () => {
    const f = folder({ docker: '*"up -d --build"*) exit 1 ;;' })
    writeFileSync(join(f.root, 'server', '.env'), env)
    const { status, out } = f.run('upgrade.sh', ['--no-pull'])
    expect(status).toBe(1)
    expect(out).toContain('docker tag agentdeck-test-server:before-upgrade agentdeck-test-server && docker compose -p agentdeck-test up -d --no-build server')
  })

  it('keeps the image of the last server that worked when an upgrade is tried again', () => {
    for (const [health, kept, tags] of [['healthy', 0, true], ['unhealthy', 0, false], ['unhealthy', 1, true]] as const) {
      const f = folder({ docker: `inspect*Health*) echo ${health} ;;\n"image inspect"*) exit ${kept} ;;` })
      writeFileSync(join(f.root, 'server', '.env'), env)
      expect(f.run('upgrade.sh', ['--no-pull']).status).toBe(0)
      expect(f.asked().includes(' tag sha256:abc agentdeck-test-server:before-upgrade'), `${health} ${kept}`).toBe(tags)
    }
  })
})

it.runIf(posix)('restore.sh clears the tables of now first, and only the further teams that are in the file', () => {
  const f = folder()
  const file = join(f.root, 'b.sql')
  writeFileSync(file, 'CREATE TABLE public.members (\nCREATE SCHEMA team_a;\nselect 1;\n-- PostgreSQL database dump complete\n')
  const { status, out } = f.run('restore.sh', [file])
  expect(status, out).toBe(0)
  const sql = readFileSync(join(f.root, 'restored'), 'utf8')
  expect(sql.indexOf('drop table if exists')).toBeGreaterThan(-1)
  expect(sql.match(/drop schema.*/g)).toEqual(['drop schema if exists team_a cascade;'])
  expect(sql.indexOf('drop schema')).toBeLessThan(sql.indexOf('CREATE SCHEMA'))
  // Every dropped table would be a notice that looks like an error.
  expect(sql.startsWith('set client_min_messages = warning;')).toBe(true)
})

it.runIf(posix)('restore.sh names the further teams that the file does not have', () => {
  const f = folder({ docker: '*nspname*) printf "team_a\\nteam_late_one\\n" ;;' })
  const file = join(f.root, 'b.sql')
  writeFileSync(file, 'CREATE TABLE public.members (\nCREATE SCHEMA team_a;\n-- PostgreSQL database dump complete\n')
  const { status, out } = f.run('restore.sh', [file])
  expect(status, out).toBe(0)
  expect(out).toContain('the team late-one is not in this file')
  expect(out).not.toContain('the team a is')
})

describe.runIf(posix)('what the scripts refuse and clean up', () => {
  it('setup.sh writes no new secrets over a database that is already there', () => {
    const f = folder({ docker: '"volume ls"*|*" volume ls"*) echo agentdeck_db ;;' })
    const { status, out } = f.run('setup.sh')
    expect(status, out).toBe(1)
    expect(out).toContain('Copy the .env')
    expect(existsSync(join(f.root, 'server', '.env'))).toBe(false)
    expect(f.asked()).not.toContain('up -d')
    // Another project's volume is not this one's.
    expect(f.run('setup.sh', [], { AGENTDECK_PROJECT: 'agentdeck-test' }).status).toBe(0)
  })

  it('setup.sh says what to do when the port is taken', () => {
    const f = folder({ docker: '*"up -d --build"*) exit 1 ;;' })
    const { status, out } = f.run('setup.sh')
    expect(status).toBe(1)
    expect(out).toContain('PORT=8790 ./setup.sh')
    expect(out).not.toContain('adk1_')
  })

  it('upgrade.sh says how to run the server from before', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), 'AGENTDECK_PROJECT=agentdeck-test\n')
    expect(f.run('upgrade.sh', ['--no-pull']).out).toContain('docker tag agentdeck-test-server:before-upgrade agentdeck-test-server')
  })

  it('backup.sh leaves nothing behind when the dump fails', () => {
    const f = folder({ docker: '*pg_dump*) exit 1 ;;' })
    const file = join(f.root, 'b.sql')
    expect(f.run('backup.sh', [file]).status).not.toBe(0)
    expect([existsSync(file), existsSync(`${file}.part`)]).toEqual([false, false])
  })

  it('restore.sh starts the database of a stopped server first', () => {
    const f = folder()
    const file = join(f.root, 'b.sql')
    writeFileSync(file, 'CREATE TABLE public.members (\n-- PostgreSQL database dump complete\n')
    expect(f.run('restore.sh', [file]).status).toBe(0)
    const asked = f.asked()
    expect(asked.indexOf('up -d --no-recreate --wait db')).toBeGreaterThan(-1)
    expect(asked.indexOf('up -d --no-recreate --wait db')).toBeLessThan(asked.indexOf('exec -T db'))
    expect(asked).toContain('up -d --no-recreate --no-build server')
  })

  it('restore.sh refuses another database’s dump before it touches anything', () => {
    const f = folder()
    const file = join(f.root, 'b.sql')
    writeFileSync(file, 'CREATE TABLE public.orders (\n-- PostgreSQL database dump complete\n')
    const { status, out } = f.run('restore.sh', [file])
    expect(status).toBe(1)
    expect(out).toContain('no members table')
    expect(existsSync(join(f.root, 'asked'))).toBe(false)
  })
})
