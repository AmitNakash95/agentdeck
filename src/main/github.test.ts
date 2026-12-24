import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Github, GITHUB_REPO } from './github'

// The default looks for the real CLI: none here.
vi.mock('./platform', () => ({ which: async () => null }))

let dir: string
let gh: string

// A stand-in for the CLI: answers from files next to it, so no test touches GitHub.
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentdeck-gh-'))
  gh = join(dir, 'gh')
  writeFileSync(gh, `#!/bin/sh
echo "$@" >> "${dir}/calls"
case "$2" in
  user) cat "${dir}/user.json" ;;
  user/repos*) cat "${dir}/repos.json" ;;
  clone) mkdir "$4" ;;
esac
`)
  chmodSync(gh, 0o755)
})
const json = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value))
const png = () => vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }))

describe.skipIf(process.platform === 'win32')('GitHub through its CLI', () => {
  it('says what is missing', async () => {
    expect(await new Github().status()).toEqual({ state: 'no-cli' })
    expect(await new Github(async () => null).status()).toEqual({ state: 'no-cli' })
    await expect(new Github(async () => null).repos()).rejects.toThrow('gh auth login')
    expect(await new Github(async () => gh).status()).toEqual({ state: 'signed-out' }) // no user.json: the call fails
    json('user.json', {})
    expect(await new Github(async () => gh).status()).toEqual({ state: 'signed-out' })
  })

  it('reads your profile once, with the avatar as data', async () => {
    json('user.json', { login: 'dana', name: 'Dana L', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' })
    const get = png()
    const github = new Github(async () => gh, get)
    const ready = { state: 'ready', login: 'dana', name: 'Dana L', avatar: 'data:image/png;base64,AQID' }
    expect(await github.status()).toEqual(ready)
    expect(await github.status()).toEqual(ready)
    expect(get).toHaveBeenCalledTimes(1)
    await github.status(true)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('fetches an avatar only from GitHub, and only a picture', async () => {
    json('user.json', { login: 'dana', name: null, avatar_url: 'https://evil.example/a.png' })
    const get = png()
    expect(await new Github(async () => gh, get).status()).toMatchObject({ name: 'dana', avatar: '' })
    expect(get).not.toHaveBeenCalled()
    json('user.json', { login: 'dana', avatar_url: 'https://avatars.githubusercontent.com/u/1' })
    const html = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
    expect(await new Github(async () => gh, html).status()).toMatchObject({ avatar: '' })
    const down = async () => Promise.reject(new Error('offline'))
    expect(await new Github(async () => gh, down).status()).toMatchObject({ avatar: '' })
  })

  it('lists repositories and clones one into a new folder', async () => {
    json('repos.json', [
      { full_name: 'acme/app', private: true, description: null },
      { full_name: '-bad/name', private: false, description: '' }
    ])
    const github = new Github(async () => gh)
    expect(await github.repos()).toEqual([{ name: 'acme/app', private: true, description: '' }])
    const parent = join(dir, 'code')
    mkdirSync(parent)
    expect(await github.clone('acme/app', parent)).toBe(join(parent, 'app'))
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toContain(`repo clone acme/app ${join(parent, 'app')}`)
    await expect(github.clone('acme/app', parent)).rejects.toThrow('already exists')
  })

  it('refuses anything that is not owner/name', async () => {
    for (const bad of ['--flag/x', 'a/..', 'a/.', 'a', 'a/b/c', 'https://github.com/a/b']) {
      expect(GITHUB_REPO.test(bad)).toBe(false)
      await expect(new Github(async () => gh).clone(bad, dir)).rejects.toThrow('owner/name')
    }
  })
})
