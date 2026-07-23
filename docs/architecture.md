# Architecture

BacklogSmith is a modular monolith. The Bun main process remains the single
owner of mutable application state, SQLite, Git, managed worktrees, and coding
agent lifecycles. Modules isolate responsibilities and dependencies; they do
not create independent stores or background state owners.

## Source layout

```text
src/
  bun/
    app/                    Application composition and cross-module workflows
    modules/
      projects/             Discovery, registration, refresh, selection
      inbox/                Repository-owned raw requirements
      planning/             Immutable plan revisions and planning jobs
      consultation/         Project and package conversations
      dispatch/             Execution, review, recovery, merge lifecycle
      diagnostics/          Runtime integration checks
      workspace/            Read-only workspace snapshot projection
    infrastructure/
      database/             One SQLite adapter implementing module store ports
      agents/codex/         Codex CLI, protocol, provider adapters
      platform/             Native confirmation and terminal integrations
      repository/           Git probing and bounded repository context
  mainview/
    app/                    Renderer composition and application lifecycle
    features/               Feature UI, actions, view models, and tests
    rpc/                    The only renderer-to-Bun transport adapter
    shared/                 Renderer-only utilities and reusable UI
  shared/
    contracts/              Runtime-neutral domain and snapshot contracts
    rpc/                    Allowlisted RPC request/message schema
```

Every public module has an `index.ts`. Code outside a module imports that entry,
while implementation files and colocated `__tests__` remain private. The
architecture test rejects runtime-layer cycles and cross-module deep imports.

## State ownership

- `ApplicationService` publishes one authoritative `ApplicationSnapshot`.
- `ProjectCatalogService` owns project refresh state, discovered candidates,
  and the selected registered worktree.
- `AppStore` owns one SQLite connection and implements narrow store ports
  declared by the consuming modules.
- `PlanningService`, `ConsultationService`, and `DispatchService` own their
  in-flight lifecycle state in the Bun process.
- React subscribes to snapshots and owns presentation state only. Feature hooks
  issue typed RPC actions; they do not maintain competing domain caches.

## Project catalog lifecycle

1. Startup restores the selected worktree ID from SQLite when it is still
   registered and available.
2. The first renderer load requests the authoritative snapshot, then refreshes
   registered repositories and recent Codex discovery concurrently.
3. Registered repositories are re-probed with bounded concurrency. A failed
   probe preserves its last known good record and is reported as a partial
   refresh issue.
4. Manual refresh follows the same path and concurrent refresh requests share
   one operation.
5. Opening a directory registers or updates the repository, selects its
   worktree, persists that selection, and schedules planning when required.
6. Switching worktrees persists the new selection and rebuilds the workspace
   snapshot from SQLite. Discovered Codex candidates remain transient.

## Dependency direction

```text
mainview features -> mainview rpc -> shared rpc/contracts <- Bun composition root
                                                       composition root -> Bun app
                                                       composition root -> modules
                                                       composition root -> infrastructure
                                                       infrastructure -> module ports
```

`src/shared` cannot depend on either runtime. Renderer code cannot import Bun
code, and Bun code cannot import renderer code. Cross-module workflows belong
in `src/bun/app`; provider- or storage-specific behavior belongs in
`src/bun/infrastructure`. Production application and domain modules cannot
import infrastructure implementations; `src/bun/index.ts` injects those
adapters through module-owned ports.

## Testing and gates

- Unit tests live in each owning module's `__tests__` directory.
- Cross-module and dependency rules live in `tests/architecture` and
  `tests/integration`.
- `bun run test:architecture` is the fast structural gate.
- `bun run check` runs lint, type checking, architecture tests, all Bun tests,
  and the production web build.
- Desktop-runtime changes additionally require `bun run build:canary`.
