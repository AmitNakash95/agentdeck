/** A suggestion, never a rule, wherever one model is asked to check another’s work. */
export function RivalModelTip({ claudeOnly }: { claudeOnly?: boolean }) {
  return (
    <p className="muted small">
      Recommended: review with a different model than the one that did the work, ideally a rival one. A model and its siblings tend to share blind spots that another model finds easily.
      {claudeOnly && ' Reviewers here run on Claude models, so pick a different one from the session’s.'}
    </p>
  )
}
