#!/usr/bin/env node
// Prints an AgentDeck invite code: node deploy/invite.mjs <url> <token> <selfhosted|gcp|aws|railway|cloud> [team name]
// Same format the app reads in Team > Join a team (see src/main/team/invite.ts).
const [url, token, kind, ...team] = process.argv.slice(2)
if (!url || !token || !kind) {
  console.error('usage: invite.mjs <url> <token> <kind> [team name]')
  process.exit(1)
}
const body = { u: url.replace(/\/+$/, ''), t: token, k: kind, n: team.join(' ') || 'AgentDeck team' }
console.log('adk1_' + Buffer.from(JSON.stringify(body)).toString('base64url'))
