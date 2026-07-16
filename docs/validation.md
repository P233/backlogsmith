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
| Ownership migration | Pass | SQLite v5/v6 fixtures preserve legacy path-owned tasks, plans, and dispatches while assigning repository/worktree IDs and cancellation-capable status constraints |
| JSONL transport | Pass | Partial lines, multiple messages, malformed input, size limits, timeout/error context, and a fake App Server handshake are covered |
| Codex App Server | Pass | Codex CLI 0.144.2 completed `initialize`, `initialized`, `account/read`, and `account/rateLimits/read` over stdio |
| Existing subscription | Pass | App Server reported ChatGPT-backed authentication with a Plus plan; no API key was supplied |
| Planning contract | Pass | Fake App Server coverage proves structured output, notification ordering, read-only sandboxing, no approvals, ephemeral threads, subscription-only authentication, exact task coverage, and immutable plan persistence |
| Repository context budget | Pass | Tests prove that planning reads only bounded Git metadata, the root tree, and allowlisted root configuration or architecture files |
| Real subscription planning | Pass | A ChatGPT-backed Codex turn organized two temporary tasks against the bounded BacklogSmith context using `gpt-5.6-sol`; the repository was not modified |
| Dispatch authorization | Pass | Tests prove explicit item selection reaches a serialized workspace-write turn only when the stored bounded context still matches the repository; API-billed authentication is rejected |
| Dispatch lifecycle | Pass | SQLite and service tests cover starting, running, completed, failed, interrupted, concurrent-request rejection, startup recovery, and background workspace updates |
| Dispatch cancellation and handoff | Pass | Fake App Server coverage proves `turn/interrupt`; service tests prove cancelling/cancelled races, failed-interrupt recovery to running, lifecycle initiators, Codex deep-link handoff, and copied task identity |
| Application synchronization | Pass | One Bun-owned application snapshot contains discovery candidates, persisted projects, selected repository/worktree, shared tasks, scoped plans/dispatches, and the global active dispatch |
| Real subscription dispatch | Pass | In a disposable Git repository, `gpt-5.6-sol` modified only the approved file, returned a final response, reached `completed`, and created no commit |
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
