import { Database } from "bun:sqlite";
import type { ValidationSnapshot } from "../shared/rpc";

interface ValidationRunRow {
  snapshot_json: string;
}

export class ValidationStore {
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

  record(snapshot: ValidationSnapshot): number {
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

  latest(): ValidationSnapshot | null {
    const row = this.database
      .query<ValidationRunRow, []>(
        "SELECT snapshot_json FROM validation_runs ORDER BY id DESC LIMIT 1",
      )
      .get();
    return row ? (JSON.parse(row.snapshot_json) as ValidationSnapshot) : null;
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
    `);
  }
}
