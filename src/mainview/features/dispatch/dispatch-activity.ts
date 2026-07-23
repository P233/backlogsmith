import type { DispatchActivityEvent, DispatchRecord } from "../../../shared/contracts";

function eventTime(event: DispatchActivityEvent): number {
  return Date.parse(event.completedAt ?? event.startedAt);
}

export function currentRevisionActivity(
  dispatch: Pick<DispatchRecord, "activity" | "revisionNumber">,
): DispatchActivityEvent[] {
  return dispatch.activity
    .filter((event) => event.revisionNumber === dispatch.revisionNumber)
    .sort((left, right) => eventTime(right) - eventTime(left));
}

export function currentDispatchActivity(
  dispatch: Pick<DispatchRecord, "activity" | "revisionNumber">,
): DispatchActivityEvent | null {
  const events = currentRevisionActivity(dispatch);
  return events.find((event) => event.status === "running") ?? events[0] ?? null;
}
