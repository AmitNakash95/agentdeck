import { Icon, type IconName } from './Icon'

/** A Tools tab that needs a team, before there is one: what it would do, and the way to get one. */
export function NoTeam({ icon, title, children, onAddTeam }: { icon: IconName; title: string; children: React.ReactNode; onAddTeam?: () => void }) {
  return (
    <div className="panel tools-empty">
      <Icon name={icon} size={22} className="accent" />
      <strong>{title}</strong>
      <p className="muted">{children}</p>
      {onAddTeam && (
        <button className="primary" onClick={onAddTeam}>
          <Icon name="plus" size={14} />
          Add a team
        </button>
      )}
    </div>
  )
}
