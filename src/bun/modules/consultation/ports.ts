import type { ConsultationRecord, DispatchRecord } from "../../../shared/contracts";
import type { RegisteredProject } from "../projects";

export interface ConsultationProjectResolver {
  resolve(worktreeId: string): Promise<RegisteredProject>;
}

export interface ConsultationStore {
  countActiveConsultations(): number;
  getConsultation(id: string): ConsultationRecord | null;
  getDispatch(dispatchId: string): DispatchRecord | null;
  getPackageConsultation(dispatchId: string): ConsultationRecord | null;
  interruptActiveConsultations(updatedAt: string, error: string): number;
  recordConsultation(consultation: ConsultationRecord): void;
  updateConsultation(consultation: ConsultationRecord): boolean;
  updateDispatch(dispatch: DispatchRecord): boolean;
}
