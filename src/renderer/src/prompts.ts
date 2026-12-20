/**
 * Copy-ready prompts for an AI coding assistant (Claude Code, Codex, Cursor, …) that can run commands on this
 * computer. They tell it what to check, what to ask, and what it must never do (create billed resources or print
 * secrets without asking).
 */

/** Set up a team server for this AgentDeck, wherever the user wants it. */
export function teamSetupPrompt(kitDir: string, user: string, platform: string): string {
  const shell = platform === 'win32' ? 'WSL or Git Bash (the deploy scripts are bash)' : 'a terminal'
  return `Help me set up a team server for AgentDeck, the desktop app I use to run coding agents, so my teammates and I share live sessions and lessons.

AgentDeck's server and deploy scripts are in: ${kitDir}
My name in the team: ${user || '(ask me)'}

Please:
1. Ask me where the team should live, with a one-line trade-off each:
   - This computer (Docker; teammates on my network can join; free) → server/setup.sh "<team name>"
   - Railway (HTTPS, about $5/month) → deploy/railway/deploy.sh "<team name>"
   - Google Cloud (Cloud Run + Cloud SQL, a few $/month) → deploy/gcp/deploy.sh <project-id>
   - AWS (ECS + RDS + CloudFront, about $30/month) → deploy/aws/deploy.sh
   - Supabase (free tier, no server) → apply supabase/schema.sql, then use Team → Create a team → Supabase in the app
   - A computer of mine reached over SSH (free; everything stays there) → Team → Create a team → Your remote computer
     in the app. Check first that \`ssh <host>\` works without a password and that Docker runs there.
2. Read the chosen script before running it, check its prerequisites (it prints what is missing) and help me install
   or sign in to anything missing. Run it in ${shell}.
3. Before anything that creates paid cloud resources, show me what will be created and wait for my yes.
4. When it finishes it prints an admin invite code (adk1_…). Tell me to paste it into AgentDeck: Team → Add a team →
   Join a team. Do not paste the code or any token into chats, issues or files.
5. Show me how to invite teammates (Team → my team → Invite someone) and how to connect remote agents over MCP
   (Team → my team → Connect a remote agent).
6. Ask which repositories the team should accept, and offer to list them in Team → my team → Repositories
   (host/owner/name, or host/owner/* for all of an owner). Then the server refuses every other repository, so a
   private one never lands in the team by a wrong click.

If anything fails, read the error, fix the cause, and run the same script again: it is safe to re-run.`
}
