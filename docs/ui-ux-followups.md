# UI/UX follow-ups

Two items from the branding + interaction overhaul are intentionally deferred because
they need work outside the renderer's verifiable surface (interactive visual iteration
or new backend/RPC contracts). Everything else in that overhaul shipped and is covered
by `bun run check`.

## WS-F — Review as a side panel (needs an interactive visual pass)

**Goal:** stop the review from replacing the whole dashboard so the plan stays visible
and packages can be reviewed without a full context switch.

**Why deferred:** `DispatchReviewView` is dense (wide toolbar, 2-column evidence grid,
per-criterion cards) and was designed for full content width. Fitting it into the
560px overlay panel — or splitting the content area — is a layout change whose quality
can only be judged visually, which this headless pass cannot do responsibly.

**Recommended approach (already scoped against the code):**

1. Fold review into `WorkspacePanelState`
   (`src/mainview/shared/workspace-panel-state.ts`) as `{ kind: "review"; dispatchId }`.
   This retires the separate `selectedReviewDispatchId` mutual-exclusion state in
   `use-dispatch-actions.ts` and gives automatic mutual exclusion with the other panels.
2. In `App.tsx`, always render the dashboard `<section className="bs-dashboard">`; render
   `DispatchReviewView` as a right-side overlay panel (reuse the proven
   `.bs-workspace-panel` positioning at a new wider `data-size`, e.g. `min(760px)`), not
   as a replacement for the dashboard (`App.tsx` L484-573 today).
3. Move `PackagePatchComposer` from the main-level dock into the review panel column.
4. Add responsive rules so `.bs-review__evidence-grid` and `.bs-review__status` collapse
   to a single column inside the narrower panel width.
5. Keep the review's own toolbar "Plan" back button as the panel close (`onBack`).

The renderer already exposes everything this needs; no backend work is involved. The
open question is purely visual: how the plan and the dense review coexist at the app's
720px minimum width vs. wide windows.

## WS-J (editing) — Editable Inbox entries

The **read side shipped**: `HistorySidebar` now shows, per raw submission, which
package(s) it compiled into (`TaskPlacement`, derived from `WorkPackage.sourceTaskIds`).

**Editing needs new RPCs.** Today the only task mutation is `createTask(content)`
(`src/mainview/rpc/desktop.ts`). `TaskItem.status` (`inbox | done`) has no mutation path.
To let users correct the compiler input directly, add to the RPC surface
(`src/shared/rpc/index.ts` + the Bun handlers):

- `updateTask(taskId: string, content: string): ApplicationSnapshot`
- `deleteTask(taskId: string): ApplicationSnapshot`
- `setTaskStatus(taskId: string, status: TaskStatus): ApplicationSnapshot`

Each mutation should trigger the same replan path `createTask` uses today.

## WS-K — Incremental / scoped replan (no board lock) and replan preview

> Fully designed in [rfc-scoped-replan.md](rfc-scoped-replan.md) — a phased plan
> (per-scope state → preview → scoped replan → optional concurrency) grounded in the
> current engine, with the storage/concurrency blocker and the live-Codex
> verification requirement spelled out. The summary below is the contract sketch.


Today `replan()` takes `Record<string, never>` and applies immediately, and
`PlanningState.status` is a single global flag, so any replan makes the whole board
`inert` until it finishes (`PlanView.tsx` L202-207).

The data model already supports incremental plans (`PlanGenerationMode` includes
`incremental`, plus `parentPlanId` / `incrementalDepth` on `PlanRecord`), so the gap is
in the RPC + planning state, not the schema. Needed:

- `replan(params: { taskIds?: string[]; packageLogicalIds?: string[] })` to scope a
  recompile to affected work instead of the entire inbox.
- Per-scope planning state (replace the single global `PlanningState.status`) so
  dispatch-ready packages stay actionable while an unrelated subset recompiles.
- `previewReplan(): PlanningResult` (dry-run) so the "what will change" diff can be shown
  before applying. `PlanningResult` / `PlanningChange` already describe a completed
  replan; a dry-run variant would let the UI turn a surprise recompile into a reviewable
  proposal.
