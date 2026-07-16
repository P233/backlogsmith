# Electrobun validation record

Date: 2026-07-15  
Host: macOS arm64

## Proven locally

| Boundary | Result | Evidence |
|---|---|---|
| Bun runtime | Pass | Bun 1.3.14 executed the main-process modules and tests |
| SQLite | Pass | `bun:sqlite` strict query, migration, insert, and restore tests passed |
| Repository probe | Pass | Branch, HEAD, root, and dirty state read from the local Electrobun repository without scanning source files |
| Project discovery | Pass | App Server `thread/list` pagination provides recent project candidates; unreadable, missing, non-Git, and duplicate roots are excluded, with a native directory chooser fallback |
| Repository/worktree identity | Pass | Temporary Git tests prove one common-directory repository identity, stable main/linked worktree IDs, dirty state, missing-state retention, and canonical roots |
| Ownership migration | Pass | SQLite v7 fixtures combine legacy title/notes into one raw content block and deliberately reset incompatible pre-package plans and dispatches during development |
| JSONL transport | Pass | Partial lines, multiple messages, malformed input, size limits, timeout/error context, and a fake App Server handshake are covered |
| Codex App Server | Pass | Codex CLI 0.144.2 completed `initialize`, `initialized`, `account/read`, and `account/rateLimits/read` over stdio |
| Existing subscription | Pass | App Server reported ChatGPT-backed authentication with a Plus plan; no API key was supplied |
| Planning contract | Pass | Fake App Server coverage proves structured output, notification ordering, read-only sandboxing, no approvals, ephemeral threads, subscription-only authentication, exact task coverage, and immutable plan persistence |
| Repository context budget | Pass | Tests prove that planning reads only bounded Git metadata, the root tree, and allowlisted root configuration or architecture files |
| Real subscription planning | Pass | `gpt-5.3-codex-spark` recompiled two raw Inbox inputs against the current bounded repository context into three dependency-aware packages: two parallel and one sequential |
| Dispatch authorization | Pass | Tests prove explicit package selection reaches a serialized workspace-write turn only when the stored bounded context still matches the repository; API-billed authentication is rejected |
| Dispatch lifecycle | Pass | SQLite and service tests cover starting, running, completed, failed, interrupted, concurrent-request rejection, startup recovery, and background workspace updates |
| Dispatch cancellation and handoff | Pass | Fake App Server coverage proves `turn/interrupt`; service tests prove cancelling/cancelled races, failed-interrupt recovery to running, lifecycle initiators, Codex deep-link handoff, and copied task identity |
| Application synchronization | Pass | One Bun-owned application snapshot contains discovery candidates, planning state, persisted projects, selected repository/worktree, the current Inbox-bound plan, and all active dispatches |
| Managed worktree and merge | Pass | Temporary Git tests create two parallel package worktrees from one base, let BacklogSmith finalize one commit per package, merge both after the base advances, and leave the base worktree clean |
| Real subscription dispatch | Pass | `gpt-5.3-codex-spark` edited and validated a disposable managed worktree without committing; BacklogSmith then created the single package commit and explicit merge commit, with clean package and base worktrees |
| Electrobun web build | Pass | Vite production assets built successfully |
| Electrobun macOS package | Pass | Electrobun 1.18.1 produced an unsigned canary DMG and update metadata with system WebView/CEF disabled |
| Packaged desktop launch | Pass | macOS Launch Services started the packaged launcher and Bun main process, which remained alive until the validation run closed it |

## Observed issue

The `codex` command currently found on `PATH` is broken because its npm wrapper cannot find the platform binary. The spike continued with `/Applications/ChatGPT.app/Contents/Resources/codex` and reports a warning. That fallback proves protocol compatibility but is not an acceptable production installation contract.

## Remaining release gates

- Expand temporary Git coverage for detached, locked, prunable, moved, inaccessible, and long-path worktrees.
- Repair or install a supported standalone Codex CLI and remove reliance on the ChatGPT application bundle.
- Run the same headless and packaged checks on Windows 11 x64 and Ubuntu 22.04 x64.
- Verify process-tree cleanup after force quit, operating-system logout, sleep, and App Server crash.
- Verify ChatGPT browser login from a clean account state without exposing tokens to the webview.
- Configure and validate macOS signing/notarization, Windows signing, Linux packaging, and updater hosting.
- Exercise the packaged React UI with long paths, inaccessible directories, missing Git, and missing Codex.

## Commands

```bash
bun run lint
bun run typecheck
bun test
bun run build:canary
bun run validate:headless /absolute/path/to/repository
bun run validate:planning /absolute/path/to/repository
bun run validate:dispatch
```
