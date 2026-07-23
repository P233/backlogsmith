import { Database } from "bun:sqlite";
import type {
  ConsultationRecord,
  DispatchRecord,
  PlanRecord,
  ProjectRecord,
  RepositoryRecord,
  TaskItem,
  TaskStatus,
  ValidationSnapshot,
  WorktreeRecord,
  WorktreeState,
} from "../../../shared/contracts";
import { settleDispatchActivity } from "../../../shared/contracts";
import {
  parseStoredConsultation,
  parseStoredDispatch,
  parseStoredPlan,
  parseStoredRepositoryContext,
} from "./persisted-records";
import type { ApplicationStore } from "../../app";
import type { ConsultationStore } from "../../modules/consultation";
import type { DiagnosticsStore } from "../../modules/diagnostics";
import type { DispatchStore } from "../../modules/dispatch";
import type { InboxStore } from "../../modules/inbox";
import type { PlanningStore, StoredPlan } from "../../modules/planning";
import type {
  ProjectRegistryStore,
  ProjectSelectionStore,
} from "../../modules/projects";
import type { WorkspaceStore } from "../../modules/workspace";

interface ValidationRunRow {
  snapshot_json: string;
}

interface RepositoryRow {
  id: string;
  name: string;
  common_directory: string;
  origin_url: string | null;
  created_at: string;
  updated_at: string;
}

interface WorktreeRow {
  id: string;
  repository_id: string;
  root_path: string;
  git_directory: string;
  branch: string;
  head: string;
  dirty: number;
  state: WorktreeState;
  is_main: number;
  last_seen_at: string;
}

interface TaskRow {
  id: string;
  repository_id: string;
  content: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
}

interface PlanRow {
  repository_id: string;
  worktree_id: string;
  project_path: string;
  plan_json: string;
}

interface StoredPlanRow extends PlanRow {
  context_json: string;
  thread_id: string;
}

interface DispatchRow {
  id: string;
  repository_id: string | null;
  worktree_id: string | null;
  project_path: string;
  dispatch_json: string;
}

interface ConsultationRow {
  repository_id: string;
  worktree_id: string;
  project_path: string;
  consultation_json: string;
}

interface ColumnRow {
  name: string;
}

function mapRepository(row: RepositoryRow): RepositoryRecord {
  return {
    id: row.id,
    name: row.name,
    commonDirectory: row.common_directory,
    originUrl: row.origin_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorktree(row: WorktreeRow): WorktreeRecord {
  return {
    id: row.id,
    repositoryId: row.repository_id,
    root: row.root_path,
    gitDirectory: row.git_directory,
    branch: row.branch,
    head: row.head,
    dirty: row.dirty === 1,
    state: row.state,
    isMain: row.is_main === 1,
    lastSeenAt: row.last_seen_at,
  };
}

function mapTask(row: TaskRow): TaskItem {
  return {
    id: row.id,
    repositoryId: row.repository_id,
    content: row.content,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPlan(row: PlanRow): PlanRecord {
  const plan = parseStoredPlan(row.plan_json);
  return {
    ...plan,
    repositoryId: row.repository_id,
    worktreeId: row.worktree_id,
    worktreePath: row.project_path,
  };
}

function mapDispatch(row: DispatchRow): DispatchRecord | null {
  if (!row.repository_id || !row.worktree_id) {
    return null;
  }
  const dispatch = parseStoredDispatch(row.dispatch_json);
  return {
    ...dispatch,
    repositoryId: row.repository_id,
    worktreeId: row.worktree_id,
    worktreePath: row.project_path,
  };
}

function mapConsultation(row: ConsultationRow): ConsultationRecord {
  const consultation = parseStoredConsultation(row.consultation_json);
  return {
    ...consultation,
    repositoryId: row.repository_id,
    worktreeId: row.worktree_id,
    worktreePath: row.project_path,
  };
}

export class AppStore implements
  ApplicationStore,
  ConsultationStore,
  DiagnosticsStore,
  DispatchStore,
  InboxStore,
  PlanningStore,
  ProjectRegistryStore,
  ProjectSelectionStore,
  WorkspaceStore {
  private readonly database: Database;

  constructor(path: string) {
    this.database = new Database(path, { create: true, strict: true });
    this.database.exec("PRAGMA foreign_keys = ON;");
    if (path !== ":memory:") {
      this.database.exec("PRAGMA journal_mode = WAL;");
    }
    this.migrate();
  }

  healthCheck(): void {
    const row = this.database.query<{ value: number }, []>("SELECT 1 AS value").get();
    if (row?.value !== 1) {
      throw new Error("SQLite health check returned an unexpected result");
    }
  }

  recordValidation(snapshot: ValidationSnapshot): number {
    const result = this.database
      .query(
        "INSERT INTO validation_runs (checked_at, overall, snapshot_json) VALUES ($checkedAt, $overall, $snapshotJson)",
      )
      .run({
        checkedAt: snapshot.checkedAt ?? new Date().toISOString(),
        overall: snapshot.overall,
        snapshotJson: JSON.stringify(snapshot),
      });
    return Number(result.lastInsertRowid);
  }

  latestValidation(): ValidationSnapshot | null {
    const row = this.database
      .query<ValidationRunRow, []>(
        "SELECT snapshot_json FROM validation_runs ORDER BY id DESC LIMIT 1",
      )
      .get();
    return row ? (JSON.parse(row.snapshot_json) as ValidationSnapshot) : null;
  }

  listProjects(): ProjectRecord[] {
    const repositories = this.database
      .query<RepositoryRow, []>(
        `SELECT id, name, common_directory, origin_url, created_at, updated_at
         FROM repositories
         ORDER BY updated_at DESC, name ASC`,
      )
      .all();
    const worktrees = this.database
      .query<WorktreeRow, []>(
        `SELECT id, repository_id, root_path, git_directory, branch, head, dirty,
                state, is_main, last_seen_at
         FROM worktrees
         ORDER BY is_main DESC, root_path ASC`,
      )
      .all()
      .map(mapWorktree);
    const worktreesByRepository = new Map<string, WorktreeRecord[]>();
    for (const worktree of worktrees) {
      const grouped = worktreesByRepository.get(worktree.repositoryId) ?? [];
      grouped.push(worktree);
      worktreesByRepository.set(worktree.repositoryId, grouped);
    }
    return repositories.map((row) => ({
      repository: mapRepository(row),
      worktrees: worktreesByRepository.get(row.id) ?? [],
    }));
  }

  getSelectedWorktreeId(): string | null {
    return this.database
      .query<{ selected_worktree_id: string | null }, []>(
        "SELECT selected_worktree_id FROM application_state WHERE id = 1",
      )
      .get()?.selected_worktree_id ?? null;
  }

  saveSelectedWorktreeId(worktreeId: string | null): void {
    this.database
      .query(
        `UPDATE application_state
         SET selected_worktree_id = $worktreeId
         WHERE id = 1`,
      )
      .run({ worktreeId });
  }

  findRepositoryByCommonDirectory(commonDirectory: string): ProjectRecord | null {
    const repository = this.database
      .query<RepositoryRow, [string]>(
        `SELECT id, name, common_directory, origin_url, created_at, updated_at
         FROM repositories
         WHERE common_directory = ?`,
      )
      .get(commonDirectory);
    return repository ? this.getProject(repository.id) : null;
  }

  getProject(repositoryId: string): ProjectRecord | null {
    const repository = this.database
      .query<RepositoryRow, [string]>(
        `SELECT id, name, common_directory, origin_url, created_at, updated_at
         FROM repositories
         WHERE id = ?`,
      )
      .get(repositoryId);
    if (!repository) {
      return null;
    }
    return {
      repository: mapRepository(repository),
      worktrees: this.listWorktrees(repositoryId),
    };
  }

  getWorktree(worktreeId: string): WorktreeRecord | null {
    const row = this.database
      .query<WorktreeRow, [string]>(
        `SELECT id, repository_id, root_path, git_directory, branch, head, dirty,
                state, is_main, last_seen_at
         FROM worktrees
         WHERE id = ?`,
      )
      .get(worktreeId);
    return row ? mapWorktree(row) : null;
  }

  deleteWorktreeByRoot(repositoryId: string, root: string): boolean {
    return this.database
      .query("DELETE FROM worktrees WHERE repository_id = ? AND root_path = ?")
      .run(repositoryId, root).changes > 0;
  }

  markWorktreeMissingByRoot(repositoryId: string, root: string): boolean {
    return this.database
      .query(
        `UPDATE worktrees
         SET state = 'missing'
         WHERE repository_id = ? AND root_path = ?`,
      )
      .run(repositoryId, root).changes > 0;
  }

  saveProject(project: ProjectRecord): void {
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      const { repository } = project;
      this.database
        .query(
          `INSERT INTO repositories (
             id, name, common_directory, origin_url, created_at, updated_at
           ) VALUES (
             $id, $name, $commonDirectory, $originUrl, $createdAt, $updatedAt
           )
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             common_directory = excluded.common_directory,
             origin_url = excluded.origin_url,
             updated_at = excluded.updated_at`,
        )
        .run({
          id: repository.id,
          name: repository.name,
          commonDirectory: repository.commonDirectory,
          originUrl: repository.originUrl,
          createdAt: repository.createdAt,
          updatedAt: repository.updatedAt,
        });
      for (const worktree of project.worktrees) {
        this.database
          .query(
            `INSERT INTO worktrees (
               id, repository_id, root_path, git_directory, branch, head, dirty,
               state, is_main, last_seen_at
             ) VALUES (
               $id, $repositoryId, $root, $gitDirectory, $branch, $head, $dirty,
               $state, $isMain, $lastSeenAt
             )
             ON CONFLICT(id) DO UPDATE SET
               repository_id = excluded.repository_id,
               root_path = excluded.root_path,
               git_directory = excluded.git_directory,
               branch = excluded.branch,
               head = excluded.head,
               dirty = excluded.dirty,
               state = excluded.state,
               is_main = excluded.is_main,
               last_seen_at = excluded.last_seen_at`,
          )
          .run({
            ...worktree,
            dirty: worktree.dirty ? 1 : 0,
            isMain: worktree.isMain ? 1 : 0,
          });
        this.migrateLegacyOwnership(worktree);
      }
      this.database.exec("COMMIT;");
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  createTask(task: TaskItem, sourceWorktreePath: string): void {
    this.database
      .query(
        `INSERT INTO tasks (
          id, project_path, repository_id, content, status, created_at, updated_at
        ) VALUES (
          $id, $sourceWorktreePath, $repositoryId, $content, $status, $createdAt,
          $updatedAt
        )`,
      )
      .run({ ...task, sourceWorktreePath });
  }

  listTasks(repositoryId: string): TaskItem[] {
    return this.database
      .query<TaskRow, [string]>(
        `SELECT id, repository_id, content, status, created_at, updated_at
         FROM tasks
         WHERE repository_id = ?
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(repositoryId)
      .map(mapTask);
  }

  completeTask(
    id: string,
    repositoryId: string,
    updatedAt: string,
  ): boolean {
    return this.setTaskStatus(id, repositoryId, "done", updatedAt);
  }

  updateTask(
    id: string,
    repositoryId: string,
    content: string,
    updatedAt: string,
  ): boolean {
    const result = this.database
      .query(
        `UPDATE tasks
         SET content = $content, updated_at = $updatedAt
         WHERE id = $id AND repository_id = $repositoryId`,
      )
      .run({ id, repositoryId, content, updatedAt });
    return result.changes === 1;
  }

  setTaskStatus(
    id: string,
    repositoryId: string,
    status: TaskStatus,
    updatedAt: string,
  ): boolean {
    const result = this.database
      .query(
        `UPDATE tasks
         SET status = $status, updated_at = $updatedAt
         WHERE id = $id AND repository_id = $repositoryId`,
      )
      .run({ id, repositoryId, status, updatedAt });
    return result.changes === 1;
  }

  deleteTask(id: string, repositoryId: string): boolean {
    const result = this.database
      .query(
        `DELETE FROM tasks WHERE id = $id AND repository_id = $repositoryId`,
      )
      .run({ id, repositoryId });
    return result.changes === 1;
  }

  recordPlan(plan: PlanRecord, context: unknown, threadId: string): void {
    this.database
      .query(
        `INSERT INTO plans (
          id, project_path, repository_id, worktree_id, created_at, thread_id,
          context_json, plan_json
        ) VALUES (
          $id, $worktreePath, $repositoryId, $worktreeId, $createdAt, $threadId,
          $contextJson, $planJson
        )`,
      )
      .run({
        id: plan.id,
        worktreePath: plan.worktreePath,
        repositoryId: plan.repositoryId,
        worktreeId: plan.worktreeId,
        createdAt: plan.createdAt,
        threadId,
        contextJson: JSON.stringify(context),
        planJson: JSON.stringify(plan),
      });
  }

  listPlans(worktreeId: string): PlanRecord[] {
    return this.database
      .query<PlanRow, [string]>(
        `SELECT repository_id, worktree_id, project_path, plan_json
         FROM plans
         WHERE worktree_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 20`,
      )
      .all(worktreeId)
      .map(mapPlan);
  }

  getPlan(id: string, worktreeId: string): StoredPlan | null {
    const row = this.database
      .query<StoredPlanRow, [string, string]>(
        `SELECT repository_id, worktree_id, project_path, plan_json, context_json, thread_id
         FROM plans
         WHERE id = ? AND worktree_id = ?`,
      )
      .get(id, worktreeId);
    return row
      ? {
          plan: mapPlan(row),
          context: parseStoredRepositoryContext(row.context_json),
          threadId: row.thread_id,
        }
      : null;
  }

  recordDispatch(dispatch: DispatchRecord): void {
    this.database
      .query(
        `INSERT INTO dispatches (
          id, project_path, repository_id, worktree_id, status, created_at, updated_at,
          dispatch_json
        ) VALUES (
          $id, $worktreePath, $repositoryId, $worktreeId, $status, $createdAt, $updatedAt,
          $dispatchJson
        )`,
      )
      .run({
        id: dispatch.id,
        worktreePath: dispatch.worktreePath,
        repositoryId: dispatch.repositoryId,
        worktreeId: dispatch.worktreeId,
        status: dispatch.status,
        createdAt: dispatch.createdAt,
        updatedAt: dispatch.updatedAt,
        dispatchJson: JSON.stringify(dispatch),
      });
  }

  updateDispatch(dispatch: DispatchRecord): boolean {
    const result = this.database
      .query(
        `UPDATE dispatches
         SET status = $status, updated_at = $updatedAt, dispatch_json = $dispatchJson
         WHERE id = $id`,
      )
      .run({
        id: dispatch.id,
        status: dispatch.status,
        updatedAt: dispatch.updatedAt,
        dispatchJson: JSON.stringify(dispatch),
      });
    return result.changes === 1;
  }

  recordConsultation(consultation: ConsultationRecord): void {
    this.database
      .query(
        `INSERT INTO consultations (
          id, repository_id, worktree_id, project_path, scope, dispatch_id, status,
          created_at, updated_at, consultation_json
        ) VALUES (
          $id, $repositoryId, $worktreeId, $worktreePath, $scope, $dispatchId, $status,
          $createdAt, $updatedAt, $consultationJson
        )`,
      )
      .run({
        id: consultation.id,
        repositoryId: consultation.repositoryId,
        worktreeId: consultation.worktreeId,
        worktreePath: consultation.worktreePath,
        scope: consultation.scope.kind,
        dispatchId: consultation.scope.kind === "package"
          ? consultation.scope.dispatchId
          : null,
        status: consultation.status,
        createdAt: consultation.createdAt,
        updatedAt: consultation.updatedAt,
        consultationJson: JSON.stringify(consultation),
      });
  }

  updateConsultation(consultation: ConsultationRecord): boolean {
    const result = this.database
      .query(
        `UPDATE consultations
         SET project_path = $worktreePath, status = $status, updated_at = $updatedAt,
             consultation_json = $consultationJson
         WHERE id = $id`,
      )
      .run({
        id: consultation.id,
        worktreePath: consultation.worktreePath,
        status: consultation.status,
        updatedAt: consultation.updatedAt,
        consultationJson: JSON.stringify(consultation),
      });
    return result.changes === 1;
  }

  getConsultation(id: string): ConsultationRecord | null {
    const row = this.database
      .query<ConsultationRow, [string]>(
        `SELECT repository_id, worktree_id, project_path, consultation_json
         FROM consultations
         WHERE id = ?`,
      )
      .get(id);
    return row ? mapConsultation(row) : null;
  }

  getPackageConsultation(dispatchId: string): ConsultationRecord | null {
    const row = this.database
      .query<ConsultationRow, [string]>(
        `SELECT repository_id, worktree_id, project_path, consultation_json
         FROM consultations
         WHERE dispatch_id = ?`,
      )
      .get(dispatchId);
    return row ? mapConsultation(row) : null;
  }

  countActiveConsultations(): number {
    const row = this.database
      .query<{ count: number }, []>(
        `SELECT COUNT(*) AS count
         FROM consultations
         WHERE status IN ('starting', 'running')`,
      )
      .get();
    return row?.count ?? 0;
  }

  listRepositoryConsultations(repositoryId: string): ConsultationRecord[] {
    return this.database
      .query<ConsultationRow, [string]>(
        `SELECT repository_id, worktree_id, project_path, consultation_json
         FROM consultations
         WHERE repository_id = ?
         ORDER BY updated_at DESC, rowid DESC
         LIMIT 50`,
      )
      .all(repositoryId)
      .map(mapConsultation);
  }

  interruptActiveConsultations(updatedAt: string, error: string): number {
    const active = this.database
      .query<ConsultationRow, []>(
        `SELECT repository_id, worktree_id, project_path, consultation_json
         FROM consultations
         WHERE status IN ('starting', 'running')`,
      )
      .all()
      .map(mapConsultation);
    let interrupted = 0;
    for (const consultation of active) {
      const turns = consultation.turns.map((turn) =>
        turn.status === "starting" || turn.status === "running"
          ? {
              ...turn,
              status: "interrupted" as const,
              error,
              completedAt: updatedAt,
            }
          : turn
      );
      interrupted += this.updateConsultation({
        ...consultation,
        status: "interrupted",
        turns,
        updatedAt,
      })
        ? 1
        : 0;
    }
    return interrupted;
  }

  listDispatches(worktreeId: string): DispatchRecord[] {
    return this.database
      .query<DispatchRow, [string]>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE worktree_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 50`,
      )
      .all(worktreeId)
      .map(mapDispatch)
      .filter((dispatch): dispatch is DispatchRecord => dispatch !== null);
  }

  listRepositoryDispatches(repositoryId: string): DispatchRecord[] {
    return this.database
      .query<DispatchRow, [string]>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE repository_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 100`,
      )
      .all(repositoryId)
      .map(mapDispatch)
      .filter((dispatch): dispatch is DispatchRecord => dispatch !== null);
  }

  listRepositoryDispatchLifecycle(repositoryId: string): DispatchRecord[] {
    return this.database
      .query<DispatchRow, [string]>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE repository_id = ?
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(repositoryId)
      .map(mapDispatch)
      .filter((dispatch): dispatch is DispatchRecord => dispatch !== null);
  }

  getDispatch(dispatchId: string): DispatchRecord | null {
    const row = this.database
      .query<DispatchRow, [string]>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE id = ?`,
      )
      .get(dispatchId);
    return row ? mapDispatch(row) : null;
  }

  getActiveDispatch(): DispatchRecord | null {
    const row = this.database
      .query<DispatchRow, []>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE status IN ('starting', 'running', 'cancelling')
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get();
    return row ? mapDispatch(row) : null;
  }

  listActiveDispatches(): DispatchRecord[] {
    return this.database
      .query<DispatchRow, []>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE status IN ('starting', 'running', 'cancelling')
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all()
      .map(mapDispatch)
      .filter((dispatch): dispatch is DispatchRecord => dispatch !== null);
  }

  listStartupCleanupDispatches(): DispatchRecord[] {
    return this.database
      .query<DispatchRow, []>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE status IN ('interrupted', 'failed')
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all()
      .map(mapDispatch)
      .filter((dispatch): dispatch is DispatchRecord => dispatch !== null);
  }

  interruptActiveDispatches(updatedAt: string, message: string): number {
    const rows = this.database
      .query<DispatchRow, []>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE status IN ('starting', 'running', 'cancelling')`,
      )
      .all();
    for (const row of rows) {
      const dispatch = mapDispatch(row);
      if (!dispatch) {
        continue;
      }
      const pendingFeedback = dispatch.revisionNumber > 1
        ? [...new Map(
            [...dispatch.revisionFeedback, ...dispatch.pendingFeedback]
              .map((feedback) => [feedback.id, feedback]),
          ).values()]
        : dispatch.pendingFeedback;
      const updated: DispatchRecord = {
        ...dispatch,
        status: "interrupted",
        activity: settleDispatchActivity(
          dispatch.activity,
          dispatch.revisionNumber,
          "failed",
          updatedAt,
        ),
        error: message,
        pendingFeedback,
        updatedAt,
        transitions: [
          ...dispatch.transitions,
          {
            status: "interrupted",
            at: updatedAt,
            initiator: "recovery",
            detail: message,
          },
        ],
      };
      this.database
        .query(
          `UPDATE dispatches
           SET status = 'interrupted', updated_at = $updatedAt, dispatch_json = $dispatchJson
           WHERE id = $id`,
        )
        .run({ id: row.id, updatedAt, dispatchJson: JSON.stringify(updated) });
    }
    return rows.length;
  }

  interruptRunningReviews(updatedAt: string, message: string): number {
    const rows = this.database
      .query<DispatchRow, []>(
        `SELECT id, repository_id, worktree_id, project_path, dispatch_json
         FROM dispatches
         WHERE status = 'completed'`,
      )
      .all();
    let interrupted = 0;
    for (const row of rows) {
      const dispatch = mapDispatch(row);
      if (!dispatch || dispatch.review?.status !== "running") {
        continue;
      }
      this.updateDispatch({
        ...dispatch,
        review: {
          ...dispatch.review,
          status: "failed",
          completedAt: null,
          acceptedAt: null,
          summary: null,
          recommendation: null,
          criteria: [],
          changedFiles: [],
          validation: [],
          gaps: [],
          risks: [],
          error: message,
        },
        mergeStatus: "unavailable",
        mergeDetail: "Independent review was interrupted; run it again",
        updatedAt,
      });
      interrupted += 1;
    }
    return interrupted;
  }

  close(): void {
    this.database.close(false);
  }

  private listWorktrees(repositoryId: string): WorktreeRecord[] {
    return this.database
      .query<WorktreeRow, [string]>(
        `SELECT id, repository_id, root_path, git_directory, branch, head, dirty,
                state, is_main, last_seen_at
         FROM worktrees
         WHERE repository_id = ?
         ORDER BY is_main DESC, root_path ASC`,
      )
      .all(repositoryId)
      .map(mapWorktree);
  }

  private migrateLegacyOwnership(worktree: WorktreeRecord): void {
    const params = {
      repositoryId: worktree.repositoryId,
      worktreeId: worktree.id,
      root: worktree.root,
    };
    this.database
      .query(
        `UPDATE tasks
         SET repository_id = $repositoryId
         WHERE repository_id IS NULL AND project_path = $root`,
      )
      .run(params);
    for (const table of ["plans", "dispatches"] as const) {
      this.database
        .query(
          `UPDATE ${table}
           SET repository_id = $repositoryId, worktree_id = $worktreeId
           WHERE repository_id IS NULL AND project_path = $root`,
        )
        .run(params);
    }
  }

  private addColumnIfMissing(table: string, column: string, definition: string): void {
    const columns = this.database
      .query<ColumnRow, []>(`PRAGMA table_info(${table})`)
      .all();
    if (!columns.some((item) => item.name === column)) {
      this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private hasMigration(version: number): boolean {
    return this.database
      .query<{ value: number }, [number]>(
        "SELECT 1 AS value FROM schema_migrations WHERE version = ?",
      )
      .get(version)?.value === 1;
  }

  private migrateDispatchStatuses(): void {
    if (this.hasMigration(6)) {
      return;
    }
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      this.database.exec(`
        CREATE TABLE dispatches_v6 (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          status TEXT NOT NULL CHECK (
            status IN (
              'starting', 'running', 'cancelling', 'cancelled', 'completed', 'failed',
              'interrupted'
            )
          ),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          dispatch_json TEXT NOT NULL,
          repository_id TEXT REFERENCES repositories(id),
          worktree_id TEXT REFERENCES worktrees(id)
        );
        INSERT INTO dispatches_v6 (
          id, project_path, status, created_at, updated_at, dispatch_json,
          repository_id, worktree_id
        )
        SELECT id, project_path, status, created_at, updated_at, dispatch_json,
               repository_id, worktree_id
        FROM dispatches;
        DROP TABLE dispatches;
        ALTER TABLE dispatches_v6 RENAME TO dispatches;
        CREATE INDEX dispatches_project_created_idx
        ON dispatches (project_path, created_at DESC);
        CREATE INDEX dispatches_worktree_created_idx
        ON dispatches (worktree_id, created_at DESC);
        INSERT INTO schema_migrations (version, applied_at)
        VALUES (6, CURRENT_TIMESTAMP);
        COMMIT;
      `);
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  private migrateTaskContentAndResetDerivedData(): void {
    if (this.hasMigration(7)) {
      return;
    }
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      this.database.exec(`
        DELETE FROM dispatches;
        DELETE FROM plans;
        CREATE TABLE tasks_v7 (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          repository_id TEXT REFERENCES repositories(id),
          content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 20000),
          status TEXT NOT NULL CHECK (status IN ('inbox', 'done')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO tasks_v7 (
          id, project_path, repository_id, content, status, created_at, updated_at
        )
        SELECT id, project_path, repository_id,
               CASE WHEN details = '' THEN title ELSE title || char(10) || char(10) || details END,
               status, created_at, updated_at
        FROM tasks;
        DROP TABLE tasks;
        ALTER TABLE tasks_v7 RENAME TO tasks;
        CREATE INDEX tasks_project_created_idx
        ON tasks (project_path, created_at DESC);
        CREATE INDEX tasks_repository_created_idx
        ON tasks (repository_id, created_at DESC);
        INSERT INTO schema_migrations (version, applied_at)
        VALUES (7, CURRENT_TIMESTAMP);
        COMMIT;
      `);
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  private migrateBlockedDispatchStatus(): void {
    if (this.hasMigration(8)) {
      return;
    }
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      this.database.exec(`
        CREATE TABLE dispatches_v8 (
          id TEXT PRIMARY KEY,
          project_path TEXT NOT NULL,
          status TEXT NOT NULL CHECK (
            status IN (
              'starting', 'running', 'cancelling', 'cancelled', 'completed', 'blocked',
              'failed', 'interrupted'
            )
          ),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          dispatch_json TEXT NOT NULL,
          repository_id TEXT REFERENCES repositories(id),
          worktree_id TEXT REFERENCES worktrees(id)
        );
        INSERT INTO dispatches_v8 (
          id, project_path, status, created_at, updated_at, dispatch_json,
          repository_id, worktree_id
        )
        SELECT id, project_path, status, created_at, updated_at, dispatch_json,
               repository_id, worktree_id
        FROM dispatches;
        DROP TABLE dispatches;
        ALTER TABLE dispatches_v8 RENAME TO dispatches;
        CREATE INDEX dispatches_project_created_idx
        ON dispatches (project_path, created_at DESC);
        CREATE INDEX dispatches_worktree_created_idx
        ON dispatches (worktree_id, created_at DESC);
        INSERT INTO schema_migrations (version, applied_at)
        VALUES (8, CURRENT_TIMESTAMP);
        COMMIT;
      `);
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  private migrate(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS validation_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        checked_at TEXT NOT NULL,
        overall TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (1, CURRENT_TIMESTAMP);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_path TEXT NOT NULL,
        title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('inbox', 'done')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tasks_project_created_idx
      ON tasks (project_path, created_at DESC);
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (2, CURRENT_TIMESTAMP);

      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        project_path TEXT NOT NULL,
        created_at TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        context_json TEXT NOT NULL,
        plan_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS plans_project_created_idx
      ON plans (project_path, created_at DESC);
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (3, CURRENT_TIMESTAMP);

      CREATE TABLE IF NOT EXISTS dispatches (
        id TEXT PRIMARY KEY,
        project_path TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('starting', 'running', 'completed', 'failed', 'interrupted')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        dispatch_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS dispatches_project_created_idx
      ON dispatches (project_path, created_at DESC);
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (4, CURRENT_TIMESTAMP);

      CREATE TABLE IF NOT EXISTS repositories (
        id TEXT PRIMARY KEY,
        common_directory TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        origin_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS worktrees (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        root_path TEXT NOT NULL,
        git_directory TEXT NOT NULL,
        branch TEXT NOT NULL,
        head TEXT NOT NULL,
        dirty INTEGER NOT NULL CHECK (dirty IN (0, 1)),
        state TEXT NOT NULL CHECK (state IN ('available', 'locked', 'prunable', 'missing')),
        is_main INTEGER NOT NULL CHECK (is_main IN (0, 1)),
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS worktrees_repository_idx
      ON worktrees (repository_id, is_main DESC, root_path ASC);
    `);
    this.addColumnIfMissing(
      "tasks",
      "repository_id",
      "TEXT REFERENCES repositories(id)",
    );
    this.addColumnIfMissing(
      "plans",
      "repository_id",
      "TEXT REFERENCES repositories(id)",
    );
    this.addColumnIfMissing(
      "plans",
      "worktree_id",
      "TEXT REFERENCES worktrees(id)",
    );
    this.addColumnIfMissing(
      "dispatches",
      "repository_id",
      "TEXT REFERENCES repositories(id)",
    );
    this.addColumnIfMissing(
      "dispatches",
      "worktree_id",
      "TEXT REFERENCES worktrees(id)",
    );
    this.database.exec(`
      CREATE INDEX IF NOT EXISTS tasks_repository_created_idx
      ON tasks (repository_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS plans_worktree_created_idx
      ON plans (worktree_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS dispatches_worktree_created_idx
      ON dispatches (worktree_id, created_at DESC);
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (5, CURRENT_TIMESTAMP);
    `);
    this.migrateDispatchStatuses();
    this.migrateTaskContentAndResetDerivedData();
    this.migrateBlockedDispatchStatus();
    this.database.exec(`
      CREATE INDEX IF NOT EXISTS dispatches_repository_created_idx
      ON dispatches (repository_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS consultations (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        worktree_id TEXT NOT NULL REFERENCES worktrees(id) ON DELETE CASCADE,
        project_path TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('project', 'package')),
        dispatch_id TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('starting', 'running', 'completed', 'failed', 'interrupted')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        consultation_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS consultations_repository_updated_idx
      ON consultations (repository_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS consultations_status_idx
      ON consultations (status);
      CREATE UNIQUE INDEX IF NOT EXISTS consultations_package_idx
      ON consultations (dispatch_id)
      WHERE dispatch_id IS NOT NULL;
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (9, CURRENT_TIMESTAMP);

      CREATE TABLE IF NOT EXISTS application_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        selected_worktree_id TEXT REFERENCES worktrees(id) ON DELETE SET NULL
      );
      INSERT OR IGNORE INTO application_state (id, selected_worktree_id)
      VALUES (1, NULL);
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (10, CURRENT_TIMESTAMP);
    `);
  }
}
