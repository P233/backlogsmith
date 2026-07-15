import { AppStore } from "../src/bun/app-store";
import { CodexAppServerClient } from "../src/bun/codex";
import { CodexPlanner } from "../src/bun/codex-planner";
import { PlanningService } from "../src/bun/planning-service";
import { resolveProjectContext } from "../src/bun/workspace-context";
import type { TaskItem } from "../src/shared/rpc";

const projectPath = process.argv[2];
if (!projectPath) {
  throw new Error("Usage: bun run validate:planning /absolute/path/to/repository");
}

const project = await resolveProjectContext(projectPath);
const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const planner = new CodexPlanner(client);
const service = new PlanningService(store, planner);
const now = new Date().toISOString();
const tasks: TaskItem[] = [
  {
    id: crypto.randomUUID(),
    projectPath: project.root,
    title: "Expose saved plan history in the desktop interface",
    details:
      "Let the user inspect older immutable plans without changing or deleting the raw Inbox tasks.",
    status: "inbox",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: crypto.randomUUID(),
    projectPath: project.root,
    title: "Add explicit user-controlled Codex dispatch",
    details:
      "Let the user choose generated plan items and send their prompts to Codex only after confirmation.",
    status: "inbox",
    createdAt: now,
    updatedAt: now,
  },
];

for (const task of tasks) {
  store.createTask(task);
}

try {
  const snapshot = await service.create({
    projectPath: project.root,
    taskIds: tasks.map((task) => task.id),
  });
  const plan = snapshot.plans[0];
  if (!plan) {
    throw new Error("Planning completed without a persisted plan");
  }
  console.log(JSON.stringify({
    repository: snapshot.project.name,
    head: plan.repositoryHead,
    dirty: plan.repositoryDirty,
    model: plan.model,
    title: plan.title,
    items: plan.items.map((item) => ({
      title: item.title,
      sourceTaskCount: item.sourceTaskIds.length,
      acceptanceCriteriaCount: item.acceptanceCriteria.length,
    })),
    contextFiles: plan.contextFiles,
  }, null, 2));
} finally {
  await client.stop();
  store.close();
}
