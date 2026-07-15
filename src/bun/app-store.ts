import { Database } from "bun:sqlite";
import type {
  PlanRecord,
  TaskItem,
  TaskStatus,
  ValidationSnapshot,
} from "../shared/rpc";

interface ValidationRunRow {
  snapshot_json: string;
}

interface TaskRow {
  id: string;
  project_path: string;
  title: string;
  details: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
}

interface PlanRow {
  plan_json: string;
}

function mapTask(row: TaskRow): TaskItem {
  return {
    id: row.id,
    projectPath: row.project_path,
    title: row.title,
    details: row.details,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AppStore {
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

  createTask(task: TaskItem): void {
    this.database
      .query(
        `INSERT INTO tasks (
          id, project_path, title, details, status, created_at, updated_at
        ) VALUES (
          $id, $projectPath, $title, $details, $status, $createdAt, $updatedAt
        )`,
      )
      .run({
        id: task.id,
        projectPath: task.projectPath,
        title: task.title,
        details: task.details,
        status: task.status,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      });
  }

  listTasks(projectPath: string): TaskItem[] {
    return this.database
      .query<TaskRow, [string]>(
        `SELECT id, project_path, title, details, status, created_at, updated_at
         FROM tasks
         WHERE project_path = ?
         ORDER BY CASE status WHEN 'inbox' THEN 0 ELSE 1 END,
                  created_at DESC,
                  id DESC`,
      )
      .all(projectPath)
      .map(mapTask);
  }

  setTaskStatus(
    id: string,
    projectPath: string,
    status: TaskStatus,
    updatedAt: string,
  ): boolean {
    const result = this.database
      .query(
        `UPDATE tasks
         SET status = $status, updated_at = $updatedAt
         WHERE id = $id AND project_path = $projectPath`,
      )
      .run({ id, projectPath, status, updatedAt });
    return result.changes === 1;
  }

  deleteTask(id: string, projectPath: string): boolean {
    const result = this.database
      .query("DELETE FROM tasks WHERE id = $id AND project_path = $projectPath")
      .run({ id, projectPath });
    return result.changes === 1;
  }

  recordPlan(plan: PlanRecord, context: unknown, threadId: string): void {
    this.database
      .query(
        `INSERT INTO plans (
          id, project_path, created_at, thread_id, context_json, plan_json
        ) VALUES (
          $id, $projectPath, $createdAt, $threadId, $contextJson, $planJson
        )`,
      )
      .run({
        id: plan.id,
        projectPath: plan.projectPath,
        createdAt: plan.createdAt,
        threadId,
        contextJson: JSON.stringify(context),
        planJson: JSON.stringify(plan),
      });
  }

  listPlans(projectPath: string): PlanRecord[] {
    return this.database
      .query<PlanRow, [string]>(
        `SELECT plan_json
         FROM plans
         WHERE project_path = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 20`,
      )
      .all(projectPath)
      .map((row) => JSON.parse(row.plan_json) as PlanRecord);
  }

  close(): void {
    this.database.close(false);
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
    `);
  }
}
