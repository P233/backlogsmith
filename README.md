# BacklogSmith

A local-first, repository-aware task planner and coding-agent dispatcher built with Electrobun.

BacklogSmith keeps rough product and engineering requirements attached to the repository they affect. One Inbox submission may contain several unrelated or overlapping tasks. Every submission automatically recompiles the complete active Inbox into commit-sized work packages that can be dispatched into isolated Git worktrees.

## Current milestone

- Discover recent readable Git projects from Codex task history, with a native folder chooser as the explicit fallback.
- Persist stable repository and worktree IDs resolved from Git common-directory and worktree metadata.
- Capture each repository-owned raw requirement as one unstructured content block so every linked worktree shares one Inbox.
- Complete, reopen, and delete tasks through an allowlisted typed RPC boundary.
- Automatically coalesce Inbox changes and ask Codex to split, merge, group, and order the complete Inbox against a bounded repository snapshot.
- Persist immutable plans containing source-input links, dependency edges, commit messages, likely files, coding-agent prompts, and acceptance criteria.
- Confirm each work package before BacklogSmith creates a managed branch and worktree from the plan HEAD.
- Run independent packages concurrently, while preventing duplicate dispatch and blocking unmet dependencies.
- Keep Codex edits uncommitted, then let BacklogSmith create and verify the package's single local commit; never push or merge from the agent turn.
- Re-check repository context before dispatch and expose a user-controlled merge action that aborts cleanly on conflicts.
- Persist dispatch status, managed worktree identity, Codex thread identity, results, merge readiness, and merge commits.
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

## Package for macOS and Windows

```bash
bun run package
```

The packaging command validates the project, builds a stable installer for the
current host, verifies required artifacts, and writes SHA-256 checksums. Use
`bun run package:canary` for a test channel. Electrobun builds host-native
artifacts, so the GitHub Actions `Build desktop artifacts` workflow runs the same
command on macOS ARM64, macOS Intel, and Windows x64 runners.

Unsigned artifacts remain test-only. Trusted testers can build from source to
avoid downloaded-binary quarantine, but public distribution still requires
Developer ID signing/notarization on macOS and trusted Authenticode signing on
Windows. See [docs/building.md](docs/building.md) for commands, CI behavior, and
the unsigned-build limitations.

## Boundaries

- The Bun main process is the only owner of SQLite, Git subprocesses, and Codex App Server.
- The webview receives a small allowlisted typed RPC surface; it cannot execute arbitrary commands.
- Planning context is limited to Git metadata, a bounded tracked-file path inventory, and a small allowlist of architecture/configuration files. Source contents are not scanned.
- Matching repository-context fingerprints reuse the context saved with the latest plan. New Inbox entries are first compiled as bounded patches against a compact plan catalog; ambiguous, cross-cutting, stale, or over-deep changes fall back to a full reconciliation.
- Plans are immutable revisions. Stable requirement, package, and planned-task identities preserve partial completion and dispatch history without mutating an approved package.
- Planning turns are ephemeral and run in a fresh empty temporary directory with a read-only sandbox; the planning instructions prohibit tool use.
- Dispatch turns are persistent, run only inside an app-managed worktree with a workspace-write sandbox, and leave validated changes uncommitted; BacklogSmith creates the single local package commit without pushing or merging.
- Planning and dispatch are enabled only for ChatGPT-backed Codex authentication, so BacklogSmith will not silently fall back to API-billed credentials.
- A persisted dispatch record is separate from its immutable source plan; BacklogSmith records cancellation, shutdown, recovery, worktree, and merge state without rewriting the approved package.
- App Server owns Codex authentication. BacklogSmith does not read or persist OAuth tokens.
- The macOS ChatGPT-bundled Codex binary is a development fallback only. Production should use a supported user-installed CLI or an approved distribution strategy.

See [docs/validation.md](docs/validation.md) for current evidence and remaining release gates.

See [docs/mcp-workflow.md](docs/mcp-workflow.md) for the project MCP configuration, runtime prerequisites, and Bun-specific Wallaby fallback.

See [docs/roadmap.md](docs/roadmap.md) for the worktree-aware V1 ownership model, milestones, acceptance criteria, and revised completion assessment.
