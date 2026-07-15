# MCP-assisted development

BacklogSmith keeps Codex MCP server definitions in `.codex/config.toml` and project-specific execution rules in `AGENTS.md`. Restart Codex from this repository after changing the configuration so the project layer is reloaded.

## Capabilities

| Server | Use in this repository | Runtime prerequisite |
|---|---|---|
| ESLint | Lint changed JavaScript and TypeScript files by absolute path | Dependencies installed with `bun install` |
| Wallaby | File-scoped failures, coverage, and runtime values when a compatible Wallaby test instance owns the file | Wallaby extension or standalone process running for this repository |
| Console Ninja | Browser and Node runtime logs and errors | Start the app with `bun run dev:ninja` |
| React Aria | Current component APIs and accessibility behavior | Only required when React Aria is used |
| Chrome DevTools | Standalone Vite page state, accessibility, network, Lighthouse, heap, and performance traces | Chrome launched with remote debugging on `127.0.0.1:9222` |

## Wallaby boundary

The current test suite uses `bun:test`, `bun:sqlite`, and other Bun-only APIs. Wallaby's automatic configuration supports runners such as Vitest and `node:test`, but not the current Bun test runner. A Wallaby response of `<No data available>` is therefore inconclusive, not a passing result.

Use focused Bun tests as the fallback:

```bash
bun test tests/task-service.test.ts
bun test tests/app-store.test.ts
```

When browser-facing modules gain a real Vitest suite, Wallaby can use its automatic Vitest configuration for those tests. Keep Bun-owned main-process tests in the Bun runner rather than duplicating assertions across frameworks.

## Runtime workflow

Start the Console Ninja-instrumented development flow:

```bash
bun run dev:ninja
```

The BacklogSmith Vite renderer uses `http://127.0.0.1:5183` with strict port binding so it cannot silently attach to another project's development server.

Use Console Ninja for routine logs and runtime errors. Use Chrome DevTools for the separately hosted Vite renderer when browser inspection or measured performance evidence is needed. Native Electrobun system WebView validation still requires the packaged or development desktop app.
