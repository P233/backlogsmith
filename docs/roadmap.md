# BacklogSmith V1 roadmap

Updated: 2026-07-16

## Product boundary

BacklogSmith V1 is a local-first requirement compiler and execution planner for one local Git repository at a time. A raw Inbox entry is an unstructured requirement block and may contain multiple tasks. Entries belong to the repository; every change automatically recompiles the complete active Inbox into a plan bound to one base worktree and repository state.

V1 uses Codex through ChatGPT-backed authentication. Additional coding agents are deliberately scheduled after the repository/worktree and dispatch contracts are stable.

The current implementation owns a persisted repository/worktree catalog, uses Codex task history only as a discovery candidate source, and offers a native folder chooser as fallback. Plans contain commit-sized work packages with dependencies. Every approved package receives a new app-managed worktree; independent packages can run concurrently and are merged only through an explicit user action.

## Ownership model

| Entity | Owner | Reason |
|---|---|---|
| Repository | Persisted local ID, resolved by canonical Git common directory | Connects worktrees without relying on a remote URL |
| Worktree | Persisted local ID, resolved by canonical Git directory and root | Owns branch, HEAD, dirty state, planning context, and execution directory |
| Inbox input | Repository | Raw user intent is the canonical source and may contain several tasks |
| Plan | Base worktree | Decomposition, package boundaries, prompts, and dependencies depend on one code state |
| Work package | Immutable plan | One package is one review/revert boundary, managed worktree, and requested commit |
| Dispatch | Managed worktree and work package | Authorization and results remain tied to the isolated directory Codex may modify |

The application assigns stable local IDs. Canonical paths are lookup keys, not user-facing identity. A moved worktree may retain its identity only when its Git metadata proves the match; removing or recreating a path must never silently reattach old plans or dispatches to a different worktree.

## Milestone 1 — Repository and worktree foundation — implemented

This milestone precedes cancellation, provider adapters, and additional automation.

- Probe the worktree root, Git directory, Git common directory, branch, HEAD, dirty state, and available worktrees through bounded Git commands.
- Introduce persisted `Repository` and `Worktree` identities while preserving existing task, plan, and dispatch records.
- Scope tasks to `repositoryId`; scope plans and dispatches to `worktreeId`.
- Replace client-supplied path ownership checks with resolved repository/worktree IDs at the Bun boundary.
- Add a repository header and worktree selector. Keep the shared Inbox stable while changing worktrees; filter plans and dispatch history by worktree.
- Keep one active dispatch per work package. Independent packages may run concurrently in separate managed worktrees.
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

## Milestone 3 — Requirement compiler and managed worktrees — implemented foundation

- Store one raw `content` value per Inbox submission; do not force the user to split title and notes.
- Automatically debounce and coalesce task changes, discard obsolete model results, and recompile the complete Inbox.
- Represent the current Plan as dependency-aware work packages containing one proposed commit and one or more coding tasks.
- Create a new branch and managed worktree for every approved package.
- Let BacklogSmith finalize exactly one clean package commit after Codex succeeds, expose merge readiness, and merge only after explicit user confirmation.
- Mark an Inbox input complete only after every package that covers it has been merged.

## Milestone 4 — Real-agent reliability and product UX

- Expand the existing real-account planning and disposable-repository dispatch validators across representative failure scenarios.
- Cover crash, App Server failure, sleep/wake, force quit, login-required, long-path, inaccessible-directory, and repository-change scenarios.
- Add repository/worktree history, plan history selection, empty/error states, and an application-level activity view.
- Add packaged UI automation for the critical capture → plan → approve → dispatch → result flow.

Acceptance criteria:

- Real dispatch edits only the approved disposable worktree and creates no commit.
- Recovery produces one durable terminal state per dispatch.
- The user can always identify which repository and worktree an agent may modify before approval.

## Milestone 5 — Coding-agent adapter

- Extract a narrow adapter around authentication capability, planning, dispatch, cancellation, thread identity, completion events, and usage disclosure.
- Keep BacklogSmith's repository context, authorization, persistence, and lifecycle state provider-independent.
- Add Claude Code only after the adapter is exercised by the existing Codex implementation; do not build speculative provider abstractions first.

Acceptance criteria:

- Provider differences do not leak into task, plan, repository, or worktree ownership.
- Every provider states whether execution uses a subscription, API billing, or an unsupported authentication mode before dispatch.
- Unsupported cancellation or thread handoff is represented as capability state, not emulated UI.

## Milestone 6 — Cross-platform release

- Validate supported standalone coding-agent installation and clean-account authentication.
- Run headless, packaged, process-cleanup, worktree, and update checks on macOS, Windows, and Linux.
- Complete signing, notarization, updater hosting, privacy disclosure, data export/removal, and recovery documentation.

## Revised functional assessment

These are maturity estimates, not percentage-of-lines-complete measurements.

| Capability | Current maturity | Work remaining |
|---|---:|---|
| Raw requirement capture and persistence | 90% | Editing, export/removal, and larger migration fixtures |
| Bounded repository context | 80% | Expand detached, moved, inaccessible, and long-path cases |
| Full-Inbox decomposition and work-package planning | 65% | Real-account evals, larger Inbox handling, and plan history selection |
| User-approved Codex package dispatch | 75% | Crash/sleep failure validation and packaged automation |
| Managed worktree creation, concurrency, and merge | 65% | Conflict UX, cleanup, relocation, and retry recovery |
| Visual task and agent management | 60% | Plan history, dependency visualization, and richer recovery UX |
| ChatGPT subscription-only Codex integration | 65% | Clean-login and supported standalone CLI validation |
| Additional coding agents | 5% | Stable adapter plus one real second-provider implementation |
| Cross-platform release readiness | 30% | OS matrix, signing, updater, packaging, and failure-path evidence |

Including worktrees as a V1 requirement, the current implementation is approximately:

- 60–70% of the intended local Codex-only functional V1.
- 45–50% of a cross-platform Codex public beta.
- 25–30% of the intended multi-agent product.

For one experienced developer, a realistic remaining range is two to three weeks for the worktree-aware local V1, four to seven weeks for a cross-platform Codex beta, and eight to fourteen weeks for a hardened multi-agent release. Signing accounts, framework defects, and provider protocol gaps can extend the release ranges.
