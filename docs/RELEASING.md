# Releasing

1. Set the version in `package.json` and add a section to `CHANGELOG.md`. Commit.
2. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The **Release** workflow builds macOS, Linux and Windows. It signs each platform it has a certificate for and
   attests the build provenance with Sigstore. Then it opens a **draft** release with the files and `SHA256SUMS.txt`.
4. Read the draft, then publish it.

## Signing (optional, set once as repository secrets)

| Platform | Secrets | What you need |
|---|---|---|
| macOS signing | `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD` | A *Developer ID Application* certificate exported as .p12, then `base64 -i cert.p12` |
| macOS notarization | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | An app-specific password from appleid.apple.com |
| Windows | `WIN_CERT_PFX_BASE64`, `WIN_CERT_PASSWORD` | A code-signing certificate (.pfx), base64 |

Without them, the apps are built unsigned. The checksums and provenance attestation are made either way.

## Verifying a download

```bash
gh attestation verify AgentDeck-0.2.0-arm64.dmg --repo AmitNakash95/agentdeck
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```
