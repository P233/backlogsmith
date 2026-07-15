# BacklogSmith

Electrobun validation spike for a local-first, repository-aware task planner and coding-agent dispatcher.

This repository currently validates the desktop runtime boundary rather than implementing the product backlog UI. It proves that an Electrobun application can own SQLite state, read bounded Git metadata, start Codex App Server over stdio JSONL, and inspect the user's existing Codex authentication without storing credentials.

## Requirements

- macOS 14+, Windows 11+, or Ubuntu 22.04+
- Bun 1.3+
- A working Codex CLI installation, or `CODEX_PATH` pointing to one
- Git for repository probing

## Run

```bash
bun install
bun run start
```

For a headless protocol check:

```bash
bun run validate:headless /absolute/path/to/a/git/repository
```

## Validate

```bash
bun run check
bun run build:canary
```

`bun run build:canary` builds an unsigned local artifact. Production distribution still requires platform signing, notarization, and updater validation.

## Boundaries

- The Bun main process is the only owner of SQLite, Git subprocesses, and Codex App Server.
- The webview receives a small allowlisted typed RPC surface; it cannot execute arbitrary commands.
- Repository probing reads Git metadata only. Source scanning is intentionally outside this spike.
- App Server owns Codex authentication. BacklogSmith does not read or persist OAuth tokens.
- The macOS ChatGPT-bundled Codex binary is a development fallback only. Production should use a supported user-installed CLI or an approved distribution strategy.

See [docs/validation.md](docs/validation.md) for current evidence and remaining release gates.
