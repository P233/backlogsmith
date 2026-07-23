import { Activity01Icon, StopCircleIcon } from "@hugeicons/core-free-icons";
import type { DispatchRecord } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";
import { currentDispatchActivity } from "./dispatch-activity";

interface InFlightTrayProps {
  busy: boolean;
  dispatches: DispatchRecord[];
  onCancel: (dispatch: DispatchRecord) => void;
  onInspect: (dispatch: DispatchRecord) => void;
}

export function InFlightTray({
  busy,
  dispatches,
  onCancel,
  onInspect,
}: InFlightTrayProps) {
  if (dispatches.length === 0) {
    return null;
  }
  return (
    <section className="bs-inflight" aria-label="Active agent runs">
      <span className="bs-inflight__label">
        <span className="bs-spinner" aria-hidden="true" />
        {dispatches.length} running
      </span>
      <ul>
        {dispatches.map((dispatch) => {
          const activity = currentDispatchActivity(dispatch);
          return (
            <li className="bs-inflight__row" key={dispatch.id}>
              <button
                className="bs-inflight__item"
                type="button"
                title="Open live activity"
                onClick={() => onInspect(dispatch)}
              >
                <AppIcon icon={Activity01Icon} size={13} />
                <strong>{dispatch.packageTitle}</strong>
                <span>{activity?.title ?? dispatch.mergeDetail}</span>
              </button>
              <button
                className="bs-inflight__cancel"
                type="button"
                disabled={busy}
                title="Cancel run"
                aria-label={`Cancel ${dispatch.packageTitle}`}
                onClick={() => onCancel(dispatch)}
              >
                <AppIcon icon={StopCircleIcon} size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
