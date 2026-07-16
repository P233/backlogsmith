# BacklogSmith

A local-first, repository-aware task planner and coding-agent dispatcher built with Electrobun.

BacklogSmith keeps rough product and engineering tasks attached to the repository they affect. The current milestone turns selected Inbox tasks into a repository-aware plan, then lets the user explicitly authorize selected plan items for Codex execution.

## Current milestone

- Discover recent readable Git projects from Codex task history, with a native folder chooser as the explicit fallback.
- Persist stable repository and worktree IDs resolved from Git common-directory and worktree metadata.
- Capture repository-owned raw tasks and notes in the Bun-owned SQLite database so every linked worktree shares one Inbox.
- Complete, reopen, and delete tasks through an allowlisted typed RPC boundary.
- Select Inbox tasks and ask Codex to merge and order them against a bounded repository snapshot.
- Persist immutable worktree-scoped plans with source-task links, coding-agent prompts, acceptance criteria, risks, model, and repository revision.
- Select individual plan items and confirm workspace-write access before any execution starts.
- Re-check the bounded repository context, serialize workspace-writing runs, and reject stale plans before dispatch.
- Persist worktree-scoped dispatch status, Codex task and turn identity, results, failures, and lifecycle initiators.
- Cancel active turns through `turn/interrupt`, open their persisted task in Codex, or copy the task ID.
- Return and publish one authoritative application snapshot after every selection, mutation, planning run, or background lifecycle transition.

The next milestone expands real-agent failure validation and packaged UI automation. Provider adapters for Claude Code and other coding agents follow after the Codex lifecycle contract is exercised against those scenarios.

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

For a read-only Codex-history discovery check (no model turn):

```bash
bun run validate:discovery /absolute/path/to/a/git/repository
```

For a real, non-mutating planning check using two temporary in-memory tasks:

```bash
bun run validate:planning /absolute/path/to/a/git/repository
```

For a real dispatch check in a disposable temporary Git repository:

```bash
bun run validate:dispatch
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
- Dispatch turns are persistent, run against the selected repository with a workspace-write sandbox, and are instructed not to commit, push, perform destructive work, or execute unselected plan items.
- Planning and dispatch are enabled only for ChatGPT-backed Codex authentication, so BacklogSmith will not silently fall back to API-billed credentials.
- A persisted dispatch record is separate from its immutable source plan; BacklogSmith records cancellation, shutdown, and recovery transitions without rewriting the approved item set.
- App Server owns Codex authentication. BacklogSmith does not read or persist OAuth tokens.
- The macOS ChatGPT-bundled Codex binary is a development fallback only. Production should use a supported user-installed CLI or an approved distribution strategy.

See [docs/validation.md](docs/validation.md) for current evidence and remaining release gates.

See [docs/mcp-workflow.md](docs/mcp-workflow.md) for the project MCP configuration, runtime prerequisites, and Bun-specific Wallaby fallback.

See [docs/roadmap.md](docs/roadmap.md) for the worktree-aware V1 ownership model, milestones, acceptance criteria, and revised completion assessment.
