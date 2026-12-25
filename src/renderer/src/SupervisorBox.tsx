import type { SupervisorConfig } from '../../shared/sharedqueue'
import { ModelPicker } from './ModelPicker'
import { RivalModelTip } from './RivalModelTip'

/** The optional supervising agent: which one, and which model. */
export function SupervisorBox({ value, tasks, onChange }: { value?: SupervisorConfig; tasks: number; onChange: (config?: SupervisorConfig) => void }) {
  return (
    <>
      <label className="check-row">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? { agent: 'claude' } : undefined)} />
        Supervising agent <span className="optional">checks each finished task, then the whole plan: about {tasks + 1} model calls of yours</span>
      </label>
      {value && (
        <div className="row supervisor-pick">
          <select aria-label="Supervisor" value={value.agent} onChange={(e) => onChange({ agent: e.target.value as SupervisorConfig['agent'] })}>
            <option value="claude">Claude Code</option>
            <option value="ollama">Ollama (local)</option>
          </select>
          <ModelPicker agent={value.agent} value={value.model ?? ''} onChange={(model) => onChange({ agent: value.agent, ...(model && { model }) })} />
        </div>
      )}
      {value && <RivalModelTip />}
    </>
  )
}
