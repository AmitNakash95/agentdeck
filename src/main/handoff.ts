import type { AgentId, SessionStatus } from '../shared/types'

/**
 * A safe handoff: the agent is asked to stop (finish the step it is on, leave the work in a state a fresh session can
 * pick up, say where things stand), it is given time to answer, it is told to exit, and only then the process ends.
 * The new conversation starts after the old one is gone, so two agents never write to the same worktree. Each wait
 * has a limit; past it, AgentDeck moves on. "Stop it right away" skips straight to ending the process.
 */

export type HandoffPhase = 'finishing' | 'wrapping-up' | 'exiting' | 'stopping' | 'starting'

export const HANDOFF_PHASE: Record<HandoffPhase, string> = {
  finishing: 'Letting the agent finish its current step',
  'wrapping-up': 'Asking the agent to stop and write where things stand',
  exiting: 'Waiting for the agent to exit',
  stopping: 'Stopping the agent',
  starting: 'Starting a fresh conversation'
}

export const WRAP_UP =
  'Please stop here: a fresh session takes over from you. Do not start anything new. If you are in the middle of an edit, ' +
  'finish it so the files are consistent (do not commit unless I asked you to). Then reply with three lines: what is ' +
  'done, what is in progress, and the very next step.'

/** The command that ends each agent's interactive session cleanly (it saves its conversation first). */
export const EXIT_COMMAND: Record<AgentId, string> = { claude: '/exit', ollama: '/exit', codex: '/quit', gemini: '/quit', shell: 'exit' }

/** A permission or choice prompt on screen: typed text would answer it, so it is dismissed (Esc) first. */
/**
 * Output that only moves the cursor and paints decoration (Claude Code's falling snow redraws an idle screen many
 * times a second) is not the agent working: it must not keep a finished session "working", or bury a question.
 */
export function onlyDecoration(data: string): boolean {
  const text = data.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b./g, '')
  return !/[^\s\u2800-\u28ff·•∙*+.✢✳✶✻✽❄❅❆]/.test(text)
}

export function awaitingChoice(screen: string): boolean {
  const tail = screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').slice(-1500)
  return /Do you want to|\[y\/n\]|\(y\/N\)|❯\s*\d\.\s|Allow (once|always)|Approve\?/i.test(tail)
}

export interface AgentIo {
  status(): SessionStatus
  live(): boolean
  /** The terminal's recent output. */
  screen(): string
  write(data: string): void
  /** Ends the process (SIGTERM, then SIGKILL) and waits for it. */
  kill(): Promise<void>
}

export interface HandoffTimes {
  /** For the agent to finish what it is doing before it is asked to stop. */
  finish: number
  /** For its wrap-up reply. */
  wrapUp: number
  /** For it to exit after the exit command. */
  exit: number
  /** Quiet this long after output means it has answered. */
  settle: number
  poll: number
}

export const HANDOFF_TIMES: HandoffTimes = { finish: 90_000, wrapUp: 120_000, exit: 15_000, settle: 3_000, poll: 250 }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function until(cond: () => boolean, ms: number, poll: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (cond()) return true
    await sleep(poll)
  }
  return cond()
}

/** Asks the agent to stop and waits for its process to end. Resolves with how it ended. */
export async function stopAgent(
  agent: AgentId,
  io: AgentIo,
  opts: { force?: boolean; times?: Partial<HandoffTimes>; onPhase?: (p: HandoffPhase) => void } = {}
): Promise<'not-running' | 'exited' | 'killed'> {
  const t = { ...HANDOFF_TIMES, ...opts.times }
  const phase = opts.onPhase ?? (() => undefined)
  if (!io.live()) return 'not-running'
  if (opts.force) {
    phase('stopping')
    await io.kill()
    return 'killed'
  }
  // 1. Let it finish the step it is on.
  if (io.status() === 'running') {
    phase('finishing')
    await until(() => io.status() !== 'running' || !io.live(), t.finish, t.poll)
  }
  if (!io.live()) return 'exited'
  // 2. Ask it to stop and say where things stand; wait for the answer to start and then settle.
  phase('wrapping-up')
  if (awaitingChoice(io.screen())) {
    io.write('\x1b') // dismiss a permission prompt rather than answer it
    await sleep(t.poll * 2)
  }
  const before = io.screen().length
  io.write(WRAP_UP)
  await sleep(t.poll)
  io.write('\r')
  const answered = await until(() => io.screen().length > before + WRAP_UP.length + 40 || !io.live(), t.wrapUp, t.poll)
  if (answered && io.live()) {
    // Quiet for `settle` after its last output: it has finished the reply.
    let last = io.screen().length
    let quietSince = Date.now()
    await until(
      () => {
        const n = io.screen().length
        if (n !== last) {
          last = n
          quietSince = Date.now()
        }
        return !io.live() || (io.status() !== 'running' && Date.now() - quietSince >= t.settle)
      },
      t.wrapUp,
      t.poll
    )
  }
  if (!io.live()) return 'exited'
  // 3. Tell it to exit, and give it a moment to save its conversation.
  phase('exiting')
  if (awaitingChoice(io.screen())) io.write('\x1b')
  io.write(EXIT_COMMAND[agent])
  await sleep(t.poll)
  io.write('\r')
  if (await until(() => !io.live(), t.exit, t.poll)) return 'exited'
  phase('stopping')
  await io.kill()
  return 'killed'
}

/**
 * After an agent goes quiet: does it need you (a permission or choice prompt on screen, or its last message asks
 * something), or did it finish its turn?
 */
export function quietReason(screen: string, lastReport?: string): 'input' | 'done' {
  if (awaitingChoice(screen)) return 'input'
  const said = (lastReport ?? '').trim()
  if (said) {
    const last = said.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? ''
    if (/\?\s*\**\s*$/.test(last) || /\b(should I|shall I|do you want|would you like|which (one|option)|let me know|confirm)\b/i.test(said.slice(-400))) return 'input'
    return 'done'
  }
  // No transcript (Gemini, a shell): the last lines on screen.
  const tail = screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').trim().split('\n').slice(-12).join('\n')
  return /\?\s*$/m.test(tail) ? 'input' : 'done'
}
