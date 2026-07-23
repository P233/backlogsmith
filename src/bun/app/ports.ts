import type {
  DispatchRecord,
} from "../../shared/contracts";

export interface ApplicationStore {
  getDispatch(dispatchId: string): DispatchRecord | null;
  listActiveDispatches(): DispatchRecord[];
}
