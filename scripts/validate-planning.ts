import { AppStore } from "../src/bun/infrastructure/database";
import { CodexAppServerClient } from "../src/bun/infrastructure/agents/codex";
import { CodexPlanner } from "../src/bun/infrastructure/agents/codex";
import { PlanningService } from "../src/bun/modules/planning";
import { ProjectRegistryService } from "../src/bun/modules/projects";
import {
  collectRepositoryContext,
  collectRepositoryContextFingerprint,
  compactRepositoryContext,
  fingerprintRepositoryContext,
  inspectRepository,
} from "../src/bun/infrastructure/repository";
import type { TaskItem } from "../src/shared/contracts";

const projectPath = process.argv[2];
if (!projectPath) {
  throw new Error("Usage: bun run validate:planning /absolute/path/to/repository");
}

const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const planner = new CodexPlanner(client);
const service = new PlanningService(store, planner, {
  collectContext: collectRepositoryContext,
  collectContextFingerprint: collectRepositoryContextFingerprint,
  compactContext: compactRepositoryContext,
  debounceMs: 0,
  fingerprintContext: fingerprintRepositoryContext,
});
const registered = await new ProjectRegistryService(store, {
  inspect: inspectRepository,
}).register(projectPath);
const now = new Date().toISOString();
const tasks: TaskItem[] = [
  {
    id: crypto.randomUUID(),
    repositoryId: registered.project.repository.id,
    content:
      "Expose saved plan history in the desktop interface. Let the user inspect older immutable plans without changing or deleting the raw Inbox inputs.",
    status: "inbox",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: crypto.randomUUID(),
    repositoryId: registered.project.repository.id,
    content:
      "Add explicit user-controlled Codex dispatch. Let the user choose generated work packages and send them to new worktrees only after confirmation.",
    status: "inbox",
    createdAt: now,
    updatedAt: now,
  },
];

for (const task of tasks) {
  store.createTask(task, registered.selected.root);
}

async function waitForPlanCount(count: number) {
  return await new Promise<ReturnType<AppStore["listPlans"]>[number]>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Planning timed out")), 5 * 60_000);
    service.setListener(() => {
      const state = service.getState(registered.selected.worktreeId);
      const plans = store.listPlans(registered.selected.worktreeId);
      if (state.status === "failed") {
        clearTimeout(timeout);
        reject(new Error(state.error ?? "Planning failed"));
      } else if (state.status === "idle" && plans.length >= count && plans[0]) {
        clearTimeout(timeout);
        resolve(plans[0]);
      }
    });
    service.request(registered);
  });
}

try {
  const initialPlan = await waitForPlanCount(1);
  const incrementalTask: TaskItem = {
    id: crypto.randomUUID(),
    repositoryId: registered.project.repository.id,
    content:
      "Small supplement to the saved plan history work: show each saved plan's creation time in the same history detail surface.",
    status: "inbox",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.createTask(incrementalTask, registered.selected.root);
  const plan = await waitForPlanCount(2);
  if (plan.generationMode !== "incremental") {
    throw new Error("The bounded follow-up did not produce an incremental plan revision");
  }
  console.log(JSON.stringify({
    repository: registered.selected.name,
    head: plan.repositoryHead,
    dirty: plan.repositoryDirty,
    model: plan.model,
    title: plan.title,
    initialPlanId: initialPlan.id,
    parentPlanId: plan.parentPlanId,
    generationMode: plan.generationMode,
    incrementalDepth: plan.incrementalDepth,
    requirementCount: plan.requirements.length,
    packages: plan.packages.map((item) => ({
      title: item.title,
      sourceInputCount: item.sourceTaskIds.length,
      plannedTaskCount: item.tasks.length,
      executionMode: item.executionMode,
    })),
    contextFiles: plan.contextFiles,
  }, null, 2));
} finally {
  await client.stop();
  store.close();
}
