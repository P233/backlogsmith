import type { PlanRecord, TaskItem, WorktreeContext } from "../../../shared/contracts";

export function isPlanCurrent(
  plan: PlanRecord,
  tasks: TaskItem[],
  project: WorktreeContext,
): boolean {
  if (
    plan.repositoryId !== project.repositoryId ||
    plan.worktreeId !== project.worktreeId ||
    plan.repositoryHead !== project.head ||
    plan.repositoryDirty !== project.dirty
  ) {
    return false;
  }

  const inboxVersions = new Map(
    tasks
      .filter((task) => task.status === "inbox")
      .map((task) => [task.id, task.updatedAt]),
  );
  return plan.sourceTasks.length === inboxVersions.size &&
    plan.sourceTasks.every((task) => inboxVersions.get(task.id) === task.updatedAt);
}
