import { AppStore } from "../src/bun/app-store";
import { CodexAppServerClient } from "../src/bun/codex";
import { CodexPlanner } from "../src/bun/codex-planner";
import { PlanningService } from "../src/bun/planning-service";
import { ProjectRegistryService } from "../src/bun/project-registry-service";
import type { TaskItem } from "../src/shared/rpc";

const projectPath = process.argv[2];
if (!projectPath) {
  throw new Error("Usage: bun run validate:planning /absolute/path/to/repository");
}

const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const planner = new CodexPlanner(client);
const service = new PlanningService(store, planner, { debounceMs: 0 });
const registered = await new ProjectRegistryService(store).register(projectPath);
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

try {
  const plan = await new Promise<ReturnType<AppStore["listPlans"]>[number]>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Planning timed out")), 5 * 60_000);
    service.setListener(() => {
      const state = service.getState(registered.selected.worktreeId);
      const latest = store.listPlans(registered.selected.worktreeId)[0];
      if (state.status === "failed") {
        clearTimeout(timeout);
        reject(new Error(state.error ?? "Planning failed"));
      } else if (state.status === "idle" && latest) {
        clearTimeout(timeout);
        resolve(latest);
      }
    });
    service.request(registered);
  });
  console.log(JSON.stringify({
    repository: registered.selected.name,
    head: plan.repositoryHead,
    dirty: plan.repositoryDirty,
    model: plan.model,
    title: plan.title,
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
