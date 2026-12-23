import { useEffect, useState } from 'react'
import { AGENTS, MODEL_NAME, type AgentId } from '../../shared/types'

/** The agent's models as a list, with "Other…" for any name. '' is the agent's own default. */
export function ModelPicker({ agent, value, fallback, onChange }: { agent: AgentId; value: string; fallback?: string; onChange: (model: string) => void }) {
  const [models, setModels] = useState<string[]>([])
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    setTyping(false)
    let stale = false
    void window.api.models(agent).then((m) => !stale && setModels(m ?? []))
    return () => void (stale = true)
  }, [agent])
  const known = [...new Set([...models, ...(fallback ? [fallback] : [])])]
  const other = typing || (!!value && !known.includes(value))
  return (
    <>
      <select aria-label="Model" value={other ? '\n' : value} onChange={(e) => (setTyping(e.target.value === '\n'), onChange(e.target.value === '\n' ? '' : e.target.value))}>
        <option value="">{fallback ? `Default (${fallback})` : agent === 'ollama' && models[0] ? `Newest (${models[0]})` : `${AGENTS[agent].label}'s default`}</option>
        {known.map((m) => <option key={m} value={m}>{m}</option>)}
        <option value={'\n'}>Other…</option>
      </select>
      {other && (
        <input aria-label="Model name" autoFocus value={value} placeholder="Model name" spellCheck={false} aria-invalid={!!value && !MODEL_NAME.test(value)} onChange={(e) => onChange(e.target.value.trim())} />
      )}
    </>
  )
}
