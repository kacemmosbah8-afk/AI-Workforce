# AI Workforce — parallel development handoff

Baseline: design/workspace-visual-refresh. Coordinate through GitHub PRs; do not merge or deploy to production without owner approval.

## ChatGPT track
Branch: work/chatgpt-inbox-ux. Inbox UI and interaction quality, responsive workspace experience, and frontend polish. Initial change cancels obsolete thread fetches on conversation switch. Further work should stay in inbox UI and related scoped styles; coordinate before touching shared globals.

## Claude track (owner to forward)
Create a separate branch from the same baseline, e.g. work/claude-orchestration. Focus on multi-agent orchestration runtime and its automated tests, following PRODUCT_BLUEPRINT.md and FEATURE_ACCEPTANCE_MATRIX.md. Inspect existing implementation first; prioritize a complete, testable delegation and handoff slice rather than duplicate existing features. Keep changes confined to orchestration runtime and its tests; flag any shared-file or migration needs before editing. Do not touch inbox UI or shared global styles.

## Coordination
- Report branch, commit, changed files, tests run and remaining gaps in a draft PR.
- Do not edit the other track's files without coordination. Review the other PR before integration.
- Use preview/staging only. Never replace, migrate, reset or write to the production database. Do not commit credentials or expose environment values.
- Preserve existing functionality; do not claim tests passed without running them. Owner approves merges and releases.
- External provider setup and payment activation remain owner-controlled. Do not simulate successful integrations.
