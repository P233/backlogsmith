import type { PlanningState } from "../../../shared/contracts";
import type { PackageViewModel } from "../dispatch";
import type { ProjectSidebarStatus } from "./ProjectSidebar";

interface ProjectStatusInput {
  hasPlan: boolean;
  packageRows: Pick<PackageViewModel, "dispatch" | "displayState">[];
  planningStatus: PlanningState["status"];
  worktreeDirty: boolean | null;
}

export function deriveProjectSidebarStatus({
  hasPlan,
  packageRows,
  planningStatus,
  worktreeDirty,
}: ProjectStatusInput): ProjectSidebarStatus | null {
  if (worktreeDirty === null) {
    return null;
  }
  if (planningStatus === "failed") {
    return { label: "Planning failed", tone: "error" };
  }
  if (planningStatus === "scheduled" || planningStatus === "running") {
    return { label: "Planning", tone: "active" };
  }
  const activePackage = packageRows.find(
    ({ displayState }) => displayState.tone === "running",
  );
  if (activePackage) {
    return {
      label: activePackage.displayState.label === "Reviewing"
        ? "Reviewing"
        : "Implementing",
      tone: "active",
    };
  }
  if (packageRows.some(({ displayState }) => displayState.tone === "fail")) {
    return { label: "Package needs attention", tone: "error" };
  }
  if (worktreeDirty) {
    return { label: "Worktree has changes", tone: "warning" };
  }
  if (packageRows.some(({ dispatch }) => dispatch?.mergeStatus === "ready")) {
    return { label: "Ready to merge", tone: "ready" };
  }
  return hasPlan
    ? { label: "Plan ready", tone: "ready" }
    : { label: "Ready for tasks", tone: "ready" };
}
