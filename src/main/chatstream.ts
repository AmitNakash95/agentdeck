import type { ChatLive } from '../shared/types'
import { toolLine } from './chat'

/** Flags that make Claude Code speak JSON on its input and output, and ask AgentDeck for permissions. */
export const CHAT_FLAGS = '-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio'

type Json = Record<string, any>

/**
 * One Claude Code process driven by the chat view: turns its output into what is happening now, and what you do into its
 * input. The finished messages come from the transcript, as everything it says is written there.
 */
export class ChatStream {
  private buffer = ''
  private typed = ''
  private text = ''
  private busy = false
  private asks = new Map<string, Json>()
  private sent = 0

  constructor(
    private send: (line: string) => void,
    private onState: (state: 'working' | 'asking' | 'done') => void
  ) {}

  view(): ChatLive {
    const [id, request] = this.asks.entries().next().value ?? []
    const input: Json = request?.input ?? {}
    const questions = request?.tool_name === 'AskUserQuestion' && Array.isArray(input.questions) ? input.questions : undefined
    return {
      busy: this.busy,
      text: this.text,
      ...(id !== undefined && {
        ask: {
          id,
          title: toolLine(String(request!.tool_name), input),
          detail: JSON.stringify(input, null, 2).slice(0, 4000),
          ...(questions && { questions: questions.map((q: Json) => ({ question: String(q.question), options: (q.options ?? []).map((o: Json) => String(o.label)) })) })
        }
      })
    }
  }

  /** Text typed into the session, as into a terminal: Enter sends what came before it. */
  write(data: string): void {
    if (data !== '\r') {
      this.typed += data
      return
    }
    const content = this.typed.replace(/\x1b\[20[01]~/g, '').trim()
    this.typed = ''
    if (!content) return
    this.line({ type: 'user', message: { role: 'user', content } })
    this.busy = true
    this.onState('working')
  }

  answer(id: string, allow: boolean, answers?: Record<string, string>): void {
    const request = this.asks.get(id)
    if (!request) return
    this.asks.delete(id)
    const response = allow ? { behavior: 'allow', updatedInput: answers ? { ...request.input, answers } : request.input } : { behavior: 'deny', message: 'The user said no.' }
    this.line({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })
    this.onState(this.asks.size ? 'asking' : 'working')
  }

  interrupt(): void {
    this.line({ type: 'control_request', request_id: `agentdeck-${++this.sent}`, request: { subtype: 'interrupt' } })
  }

  /** The process's output, in whatever pieces it arrives. Lines that are not its JSON (a shell's greeting) are skipped. */
  read(chunk: string): void {
    this.buffer += chunk
    const lines = this.buffer.split('\n')
    this.buffer = lines.pop()!
    for (const line of lines) {
      let j: Json
      try {
        j = JSON.parse(line)
      } catch {
        continue
      }
      this.take(j)
    }
  }

  private take(j: Json): void {
    // A sub-agent's words are not this conversation's.
    if (!j || j.parent_tool_use_id) return
    if (j.type === 'stream_event') {
      if (j.event?.type === 'message_start') this.text = ''
      else if (j.event?.delta?.type === 'text_delta') this.text += String(j.event.delta.text)
    } else if (j.type === 'assistant') {
      // Written to the transcript now.
      if (j.message?.content?.some((c: Json) => c.type === 'text')) this.text = ''
    } else if (j.type === 'control_request' && j.request?.subtype === 'can_use_tool') {
      this.asks.set(String(j.request_id), j.request)
      this.onState('asking')
    } else if (j.type === 'control_cancel_request') {
      this.asks.delete(String(j.request_id))
    } else if (j.type === 'result') {
      this.busy = false
      this.text = ''
      this.asks.clear()
      this.onState('done')
    }
  }

  private line(value: unknown): void {
    this.send(`${JSON.stringify(value)}\n`)
  }
}
