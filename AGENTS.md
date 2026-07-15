# BacklogSmith Working Agreement

## Architecture

- Keep SQLite, filesystem access, Git, and coding-agent processes in `src/bun`.
- Treat the Bun main process as the single owner of mutable desktop and agent lifecycle state.
- Keep the webview RPC surface allowlisted and validate untrusted parameters at the Bun boundary.
- Keep shared RPC types in `src/shared`; do not import Electrobun main-process APIs into React code.
- Use system webviews by default. Do not enable CEF without a reproduced rendering requirement.

## Validation

- Project MCP server definitions live in `.codex/config.toml`; do not add MCP-calling shell hooks or Claude settings as Codex configuration.
- After meaningful JavaScript or TypeScript changes, lint the changed absolute file paths with ESLint MCP, then query related files with Wallaby MCP.
- The current core tests use `bun:test` and Bun-only APIs. Treat Wallaby `<No data available>` as inconclusive and use the narrowest related `bun test` command; do not add duplicate Vitest tests only to satisfy Wallaby.
- For runtime investigation, start the instrumented development flow with `bun run dev:ninja` and query Console Ninja errors and logs before adding temporary logging.
- Use Chrome DevTools MCP for the standalone Vite page, accessibility tree, network, Lighthouse, and measured performance work. It does not inspect Electrobun's native system WebView.
- Consult React Aria MCP before adding or changing React Aria components.
- Run TypeScript and the related Bun tests after TypeScript changes.
- Use fake stdio processes for protocol unit tests; keep real Codex account checks in the headless validation command.
- Run `bun run build:canary` before treating a desktop-runtime change as complete.
- Never include account email, tokens, environment secrets, or full Codex stderr logs in persisted validation results.
