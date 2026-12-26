# shellcheck shell=bash
# Sourced by the deploy scripts: checks tools up front and says exactly how to fix what is missing.
need() { # need <command> <how to install> [how to sign in check command]
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "✗ $1 is not installed. Install it with:  $2" >&2
    MISSING=1
  else
    echo "✓ $1"
  fi
}
signed_in() { # signed_in <check command> <how to sign in>
  if ! eval "$1" >/dev/null 2>&1; then
    echo "✗ Not signed in. Run:  $2" >&2
    MISSING=1
  fi
}
done_preflight() {
  if [ "${MISSING:-0}" = 1 ]; then
    echo "Fix the items above, then run this script again." >&2
    exit 1
  fi
}
print_invite() { # print_invite <url> <token> <kind> <team>
  local code
  code="$(node "$(dirname "${BASH_SOURCE[0]}")/invite.mjs" "$1" "$2" "$3" "$4")"
  echo
  echo "────────────────────────────────────────────────────────────"
  echo " Your team server is live at $1"
  echo " Team board (who is on which ticket): $1/board"
  echo
  echo " In AgentDeck: click Team (bottom left) → Join a team → paste this admin invite code:"
  echo
  echo "   $code"
  echo
  echo " Keep it private: it is your admin key. Invite teammates from"
  echo " AgentDeck afterwards (Team → Invite someone); each gets their own code."
  echo "────────────────────────────────────────────────────────────"
}
