# BacklogSmith

A local-first, repository-aware task planner and coding-agent dispatcher built with Electrobun.

BacklogSmith keeps rough product and engineering tasks attached to the repository they affect. The current milestone turns selected Inbox tasks into a repository-aware, persisted execution plan while retaining the original Electrobun, SQLite, Git, and Codex App Server diagnostics.

## Current milestone

- Open an absolute Git repository path and resolve it to its canonical Git root.
- Read only bounded Git metadata: branch, HEAD, and working-tree status.
- Capture raw tasks and notes in the Bun-owned SQLite database.
- Complete, reopen, and delete tasks through an allowlisted typed RPC boundary.
- Select Inbox tasks and ask Codex to merge and order them against a bounded repository snapshot.
- Persist immutable plans with source-task links, coding-agent prompts, acceptance criteria, risks, model, and repository revision.
- Return a complete authoritative workspace snapshot after every mutation or planning run.

The next milestone will let the user choose plan items and explicitly dispatch their generated prompts to Codex. Dispatch remains user-controlled.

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

For a real, non-mutating planning check using two temporary in-memory tasks:

```bash
bun run validate:planning /absolute/path/to/a/git/repository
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
- Planning context is limited to Git metadata, the root tree, and a small allowlist of root architecture/configuration files. Arbitrary source scanning is intentionally excluded.
- Planning turns are ephemeral and run in a fresh empty temporary directory with a read-only sandbox; the planning instructions prohibit tool use.
- Planning is enabled only for ChatGPT-backed Codex authentication, so BacklogSmith will not silently fall back to API-billed credentials.
- App Server owns Codex authentication. BacklogSmith does not read or persist OAuth tokens.
- The macOS ChatGPT-bundled Codex binary is a development fallback only. Production should use a supported user-installed CLI or an approved distribution strategy.

See [docs/validation.md](docs/validation.md) for current evidence and remaining release gates.

See [docs/mcp-workflow.md](docs/mcp-workflow.md) for the project MCP configuration, runtime prerequisites, and Bun-specific Wallaby fallback.
