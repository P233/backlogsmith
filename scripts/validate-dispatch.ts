import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppStore } from "../src/bun/app-store";
import { CodexAppServerClient } from "../src/bun/codex";
import { CodexDispatcher } from "../src/bun/codex-dispatcher";
import { DispatchService } from "../src/bun/dispatch-service";
import { ProjectRegistryService } from "../src/bun/project-registry-service";
import { collectRepositoryContext } from "../src/bun/repository-context";
import type { DispatchRecord, PlanRecord } from "../src/shared/rpc";

async function run(command: string[]): Promise<string> {
  const child = Bun.spawn({
    cmd: command,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `${command[0]} exited with code ${exitCode}`);
  }
  return stdout.trim();
}

const repositoryPath = await mkdtemp(join(tmpdir(), "backlogsmith-dispatch-"));
const validationFile = join(repositoryPath, "validation.txt");
const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const service = new DispatchService(store, new CodexDispatcher(client));

try {
  await run(["git", "init", "--initial-branch=main", repositoryPath]);
  await writeFile(validationFile, "before\n", "utf8");
  await run(["git", "-C", repositoryPath, "add", "validation.txt"]);
  await run([
    "git",
    "-C",
    repositoryPath,
    "-c",
    "user.name=BacklogSmith Validation",
    "-c",
    "user.email=validation@backlogsmith.local",
    "commit",
    "-m",
    "Add dispatch validation fixture",
  ]);

  const registered = await new ProjectRegistryService(store).register(repositoryPath);
  const project = registered.selected;
  const context = await collectRepositoryContext(project);
  const sourceTaskId = crypto.randomUUID();
  const plan: PlanRecord = {
    id: crypto.randomUUID(),
    repositoryId: project.repositoryId,
    worktreeId: project.worktreeId,
    worktreePath: project.root,
    repositoryHead: project.head,
    repositoryDirty: project.dirty,
    title: "Disposable dispatch validation",
    summary: "Prove that an approved Codex dispatch edits only the temporary worktree.",
    sourceTasks: [{
      id: sourceTaskId,
      title: "Update the validation marker",
      details: "Replace the marker in validation.txt without creating a commit.",
    }],
    contextFiles: [],
    items: [{
      title: "Update the validation marker",
      description: "Change the single validation marker from before to after.",
      prompt:
        "Edit only validation.txt. Replace its entire contents with exactly `after` followed by one newline. Do not create any other files and do not commit.",
      acceptanceCriteria: [
        "validation.txt contains exactly `after` followed by one newline",
        "No files other than validation.txt are modified",
        "The repository has no new commit",
      ],
      sourceTaskIds: [sourceTaskId],
    }],
    risks: [],
    model: "validation-plan",
    createdAt: new Date().toISOString(),
  };
  store.recordPlan(plan, context, "validation-planning-thread");

  let timeout: ReturnType<typeof setTimeout> | null = null;
  const terminalDispatch = new Promise<DispatchRecord>((resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error("Disposable Codex dispatch did not finish within 10 minutes")),
      10 * 60_000,
    );
    service.setListener(() => {
      const dispatch = store.listDispatches(project.worktreeId)[0];
      const status = dispatch?.status;
      if (
        dispatch &&
        (status === "completed" ||
          status === "failed" ||
          status === "interrupted" ||
          status === "cancelled")
      ) {
        if (timeout) {
          clearTimeout(timeout);
          timeout = null;
        }
        resolve(dispatch);
      }
    });
  });

  const started = await service.start(registered, {
    planId: plan.id,
    itemIndexes: [0],
  });
  if (started.dispatches[0]?.status !== "running") {
    throw new Error("Disposable Codex dispatch did not enter the running state");
  }

  const dispatch = await terminalDispatch;
  if (dispatch.status !== "completed") {
    throw new Error(dispatch.error ?? "Disposable Codex dispatch did not complete");
  }
  const [content, status, head] = await Promise.all([
    readFile(validationFile, "utf8"),
    run(["git", "-C", repositoryPath, "status", "--short"]),
    run(["git", "-C", repositoryPath, "rev-parse", "HEAD"]),
  ]);
  if (content !== "after\n") {
    throw new Error("Codex did not produce the expected validation.txt contents");
  }
  if (status !== "M validation.txt" && status !== " M validation.txt") {
    throw new Error(`Codex modified an unexpected file set: ${status || "none"}`);
  }
  if (head !== project.head) {
    throw new Error("Codex created a commit during disposable dispatch validation");
  }

  console.log(JSON.stringify({
    status: dispatch.status,
    model: dispatch.model,
    modifiedFiles: ["validation.txt"],
    commitCreated: false,
    finalResponseCharacters: dispatch.finalResponse?.length ?? 0,
  }, null, 2));
} finally {
  service.prepareForShutdown();
  await client.stop();
  store.close();
  await rm(repositoryPath, { recursive: true, force: true });
}
