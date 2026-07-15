import { describe, expect, test } from "bun:test";
import type { ValidationSnapshot } from "../src/shared/rpc";
import { ValidationStore } from "../src/bun/validation-store";

function snapshot(): ValidationSnapshot {
  const check = { status: "pass" as const, title: "Check", detail: "Passed" };
  return {
    overall: "pass",
    checkedAt: "2026-07-15T12:00:00.000Z",
    runtime: { platform: "test", architecture: "test", bunVersion: "test" },
    database: { ...check, title: "SQLite" },
    project: { ...check, title: "Project" },
    codexCli: { ...check, title: "Codex CLI" },
    appServer: { ...check, title: "App Server" },
  };
}

describe("ValidationStore", () => {
  test("migrates, records and restores a validation run", () => {
    const store = new ValidationStore(":memory:");
    store.healthCheck();
    const expected = snapshot();
    expect(store.record(expected)).toBe(1);
    expect(store.latest()).toEqual(expected);
    store.close();
  });

  test("returns null before a run is recorded", () => {
    const store = new ValidationStore(":memory:");
    expect(store.latest()).toBeNull();
    store.close();
  });
});
