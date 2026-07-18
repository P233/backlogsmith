import { describe, expect, test } from "bun:test";
import type { DispatchRecord } from "../shared/rpc";
import { getPackageDisplayState } from "./package-view-model";

type DisplayDispatch = Pick<
  DispatchRecord,
  "mergeStatus" | "mergedAt" | "review" | "status"
>;

function dispatchWith(
  overrides: Partial<DisplayDispatch> = {},
): DisplayDispatch {
  return {
    mergeStatus: "unavailable",
    mergedAt: null,
    review: null,
    status: "completed",
    ...overrides,
  };
}

describe("getPackageDisplayState", () => {
  test("uses dependency readiness before a package is dispatched", () => {
    expect(getPackageDisplayState(undefined, false)).toEqual({
      label: "Waiting for dependencies",
      tone: "warn",
    });
    expect(getPackageDisplayState(undefined, true)).toEqual({
      label: "Package ready",
      tone: "ready",
    });
  });

  test("keeps an active dispatch visible when dependencies are not ready", () => {
    expect(
      getPackageDisplayState(dispatchWith({ status: "running" }), false),
    ).toEqual({
      label: "running",
      tone: "running",
    });
  });

  test("keeps merged state visible when dependencies are not ready", () => {
    expect(
      getPackageDisplayState(dispatchWith({ mergedAt: "2026-07-18T00:00:00.000Z" }), false),
    ).toEqual({
      label: "Merged",
      tone: "pass",
    });
  });
});
