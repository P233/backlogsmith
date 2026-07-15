# BacklogSmith Working Agreement

## Architecture

- Keep SQLite, filesystem access, Git, and coding-agent processes in `src/bun`.
- Treat the Bun main process as the single owner of mutable desktop and agent lifecycle state.
- Keep the webview RPC surface allowlisted and validate untrusted parameters at the Bun boundary.
- Keep shared RPC types in `src/shared`; do not import Electrobun main-process APIs into React code.
- Use system webviews by default. Do not enable CEF without a reproduced rendering requirement.

## Validation

- After TypeScript changes, run ESLint, TypeScript, and the related Bun tests.
- Use fake stdio processes for protocol unit tests; keep real Codex account checks in the headless validation command.
- Run `bun run build:canary` before treating a desktop-runtime change as complete.
- Never include account email, tokens, environment secrets, or full Codex stderr logs in persisted validation results.
