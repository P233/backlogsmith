# BacklogSmith V1 roadmap

Updated: 2026-07-16

## Product boundary

BacklogSmith V1 is a local-first backlog and execution planner for one local Git repository at a time. A repository may contain multiple Git worktrees. Raw tasks belong to the repository and are visible from every worktree; plans and coding-agent dispatches belong to the exact worktree and repository state against which they were created.

V1 uses Codex through ChatGPT-backed authentication. Additional coding agents are deliberately scheduled after the repository/worktree and dispatch contracts are stable.

The current implementation owns a persisted repository/worktree catalog, uses Codex task history only as a discovery candidate source, and offers a native folder chooser as fallback. Tasks are repository-scoped; plans and dispatches are worktree-scoped. One Bun-owned `ApplicationSnapshot` synchronizes the renderer and background dispatch lifecycle.

## Ownership model

| Entity | Owner | Reason |
|---|---|---|
| Repository | Persisted local ID, resolved by canonical Git common directory | Connects worktrees without relying on a remote URL |
| Worktree | Persisted local ID, resolved by canonical Git directory and root | Owns branch, HEAD, dirty state, planning context, and execution directory |
| Task | Repository | Backlog intent should be shared across branches and worktrees |
| Plan | Worktree | Ordering, prompts, risks, and acceptance criteria depend on one code state |
| Dispatch | Worktree and immutable source plan | Authorization and results must remain tied to the directory Codex could modify |

The application assigns stable local IDs. Canonical paths are lookup keys, not user-facing identity. A moved worktree may retain its identity only when its Git metadata proves the match; removing or recreating a path must never silently reattach old plans or dispatches to a different worktree.

## Milestone 1 — Repository and worktree foundation — implemented

This milestone precedes cancellation, provider adapters, and additional automation.

- Probe the worktree root, Git directory, Git common directory, branch, HEAD, dirty state, and available worktrees through bounded Git commands.
- Introduce persisted `Repository` and `Worktree` identities while preserving existing task, plan, and dispatch records.
- Scope tasks to `repositoryId`; scope plans and dispatches to `worktreeId`.
- Replace client-supplied path ownership checks with resolved repository/worktree IDs at the Bun boundary.
- Add a repository header and worktree selector. Keep the shared Inbox stable while changing worktrees; filter plans and dispatch history by worktree.
- Keep one global active Codex dispatch in V1. Worktree-level parallel execution is deferred until App Server concurrency and cross-worktree Git behavior have dedicated evidence.
- Publish one authoritative application snapshot so task sharing, worktree state, and background dispatch completion do not require competing synchronization paths.

Acceptance criteria:

- Opening the main worktree and a linked worktree resolves one repository ID and two worktree IDs.
- A task created in either worktree appears in both; its ID and original text remain unchanged.
- A plan created in one worktree cannot be dispatched from another worktree.
- Codex always receives the selected worktree root as `cwd`.
- Switching worktrees during a dispatch does not hide the global running state or lose the final result.
- Removed, locked, prunable, detached, moved, and dirty worktrees have explicit states and never alias another worktree.
- Migration and temporary-repository tests prove that current local records are retained.

## Milestone 2 — Dispatch control and handoff — implemented foundation

- Add protocol-backed cancellation with explicit `cancelling`, `cancelled`, and recovery behavior. Implemented through App Server `turn/interrupt`.
- Let the user open or copy the persisted Codex thread ID where the installed Codex surface supports it. Implemented through the official `codex://threads/<id>` deep link and clipboard fallback.
- Preserve the immutable approved item set and record who or what initiated every lifecycle transition. Implemented for user, Codex, BacklogSmith, and recovery transitions.
- Make stale-context failures actionable by offering re-plan, not silent dispatch against another worktree.

Acceptance criteria:

- Cancelling never reports completion and survives application restart.
- Closing BacklogSmith interrupts or detaches according to an explicit policy without losing audit history.
- The App Server cannot be stopped while any dispatch is starting, running, or cancelling.

## Milestone 3 — Real-agent reliability and product UX

- Expand the existing real-account planning and disposable-repository dispatch validators across representative failure scenarios.
- Cover crash, App Server failure, sleep/wake, force quit, login-required, long-path, inaccessible-directory, and repository-change scenarios.
- Add repository/worktree history, plan history selection, empty/error states, and an application-level activity view.
- Add packaged UI automation for the critical capture → plan → approve → dispatch → result flow.

Acceptance criteria:

- Real dispatch edits only the approved disposable worktree and creates no commit.
- Recovery produces one durable terminal state per dispatch.
- The user can always identify which repository and worktree an agent may modify before approval.

## Milestone 4 — Coding-agent adapter

- Extract a narrow adapter around authentication capability, planning, dispatch, cancellation, thread identity, completion events, and usage disclosure.
- Keep BacklogSmith's repository context, authorization, persistence, and lifecycle state provider-independent.
- Add Claude Code only after the adapter is exercised by the existing Codex implementation; do not build speculative provider abstractions first.

Acceptance criteria:

- Provider differences do not leak into task, plan, repository, or worktree ownership.
- Every provider states whether execution uses a subscription, API billing, or an unsupported authentication mode before dispatch.
- Unsupported cancellation or thread handoff is represented as capability state, not emulated UI.

## Milestone 5 — Cross-platform release

- Validate supported standalone coding-agent installation and clean-account authentication.
- Run headless, packaged, process-cleanup, worktree, and update checks on macOS, Windows, and Linux.
- Complete signing, notarization, updater hosting, privacy disclosure, data export/removal, and recovery documentation.

## Revised functional assessment

These are maturity estimates, not percentage-of-lines-complete measurements.

| Capability | Current maturity | Work remaining |
|---|---:|---|
| Local task capture and persistence | 90% | Data export/removal and larger migration fixtures |
| Bounded repository context | 80% | Expand detached, moved, inaccessible, and long-path cases |
| AI task merge, ordering, prompts, and acceptance criteria | 85% | Plan history selection and broader real-account evaluation |
| User-approved Codex dispatch | 82% | Crash/sleep failure validation and packaged automation |
| Multi-worktree behavior | 78% | Relocation edge cases and richer history UX |
| Visual task and agent management | 65% | Application activity history, re-plan actions, and recovery UX |
| ChatGPT subscription-only Codex integration | 65% | Clean-login and supported standalone CLI validation |
| Additional coding agents | 5% | Stable adapter plus one real second-provider implementation |
| Cross-platform release readiness | 30% | OS matrix, signing, updater, packaging, and failure-path evidence |

Including worktrees as a V1 requirement, the current implementation is approximately:

- 75–80% of a local Codex-only functional V1.
- 45–50% of a cross-platform Codex public beta.
- 25–30% of the intended multi-agent product.

For one experienced developer, a realistic remaining range is two to three weeks for the worktree-aware local V1, four to seven weeks for a cross-platform Codex beta, and eight to fourteen weeks for a hardened multi-agent release. Signing accounts, framework defects, and provider protocol gaps can extend the release ranges.
