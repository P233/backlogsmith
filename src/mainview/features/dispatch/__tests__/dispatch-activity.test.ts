import { describe, expect, test } from "bun:test";
import {
  currentDispatchActivity,
  currentRevisionActivity,
} from "../../../../../src/mainview/features/dispatch/dispatch-activity";
import type { DispatchActivityEvent } from "../../../../../src/shared/contracts";

function activity(
  id: string,
  revisionNumber: number,
  status: DispatchActivityEvent["status"],
  startedAt: string,
): DispatchActivityEvent {
  return {
    id,
    revisionNumber,
    kind: "command",
    status,
    title: id,
    detail: null,
    startedAt,
    completedAt: status === "running" ? null : startedAt,
  };
}

describe("dispatch activity view model", () => {
  test("shows only the current revision newest first", () => {
    const dispatch = {
      revisionNumber: 2,
      activity: [
        activity("previous", 1, "completed", "2026-07-15T12:00:00.000Z"),
        activity("older", 2, "completed", "2026-07-15T12:01:00.000Z"),
        activity("newer", 2, "completed", "2026-07-15T12:02:00.000Z"),
      ],
    };

    expect(currentRevisionActivity(dispatch).map((event) => event.id)).toEqual([
      "newer",
      "older",
    ]);
  });

  test("keeps the active operation visible over a later completed event", () => {
    const dispatch = {
      revisionNumber: 2,
      activity: [
        activity("active", 2, "running", "2026-07-15T12:01:00.000Z"),
        activity("completed", 2, "completed", "2026-07-15T12:02:00.000Z"),
      ],
    };

    expect(currentDispatchActivity(dispatch)?.id).toBe("active");
  });
});
