import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppStore } from "../src/bun/infrastructure/database";
import { CodexAppServerClient } from "../src/bun/infrastructure/agents/codex";
import { CodexDispatcher } from "../src/bun/infrastructure/agents/codex";
import { CodexReviewer } from "../src/bun/infrastructure/agents/codex";
import { DispatchService } from "../src/bun/modules/dispatch";
import { ManagedWorktreeService } from "../src/bun/modules/dispatch";
import { ProjectRegistryService } from "../src/bun/modules/projects";
import {
  collectRepositoryContext,
  inspectRepository,
} from "../src/bun/infrastructure/repository";
import type { DispatchRecord, PlanRecord } from "../src/shared/contracts";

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

const repositoryPath = await mkdtemp(join(tmpdir(), "backlogsmith-dispatch-base-"));
const managedRoot = await mkdtemp(join(tmpdir(), "backlogsmith-dispatch-worktrees-"));
const validationFile = join(repositoryPath, "validation.txt");
const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
let managedPath: string | null = null;

try {
  await run(["git", "init", "--initial-branch=main", repositoryPath]);
  await run(["git", "-C", repositoryPath, "config", "user.name", "BacklogSmith Validation"]);
  await run(["git", "-C", repositoryPath, "config", "user.email", "validation@backlogsmith.local"]);
  await writeFile(validationFile, "before\n", "utf8");
  await run(["git", "-C", repositoryPath, "add", "validation.txt"]);
  await run(["git", "-C", repositoryPath, "commit", "-m", "Add dispatch validation fixture"]);

  const registry = new ProjectRegistryService(store, {
    inspect: inspectRepository,
  });
  const registered = await registry.register(repositoryPath);
  const project = registered.selected;
  const context = await collectRepositoryContext(project);
  const sourceTaskId = crypto.randomUUID();
  const requirementId = crypto.randomUUID();
  const plan: PlanRecord = {
    schemaVersion: 2,
    id: crypto.randomUUID(),
    parentPlanId: null,
    generationMode: "full",
    contextFingerprint: "dispatch-validation-context",
    incrementalDepth: 0,
    repositoryId: project.repositoryId,
    worktreeId: project.worktreeId,
    worktreePath: project.root,
    repositoryHead: project.head,
    repositoryDirty: project.dirty,
    title: "Disposable dispatch validation",
    summary: "Prove that an approved package is committed in an isolated worktree.",
    sourceTasks: [{
      id: sourceTaskId,
      content: "Replace the validation marker in an isolated worktree for BacklogSmith to commit.",
      updatedAt: new Date().toISOString(),
    }],
    requirements: [{
      id: requirementId,
      sourceTaskId,
      title: "Update the validation marker",
      description: "Change the single marker from before to after.",
    }],
    contextFiles: [],
    packages: [{
      id: "update-validation-marker",
      logicalId: crypto.randomUUID(),
      title: "Update the validation marker",
      summary: "Change the marker and verify the exact file set.",
      commitMessage: "test: update validation marker",
      executionMode: "parallel",
      dependsOn: [],
      requirementIds: [requirementId],
      sourceTaskIds: [sourceTaskId],
      likelyFiles: ["validation.txt"],
      tasks: [{
        id: crypto.randomUUID(),
        title: "Update the validation marker",
        description: "Change the single marker from before to after.",
        prompt:
          "Edit only validation.txt. Replace its entire contents with exactly `after` followed by one newline. Do not create any other files or commit the change.",
        acceptanceCriteria: [
          "validation.txt contains exactly `after` followed by one newline",
          "No files other than validation.txt are changed",
        ],
        requirementIds: [requirementId],
        sourceTaskIds: [sourceTaskId],
      }],
    }],
    risks: [],
    model: "validation-plan",
    createdAt: new Date().toISOString(),
  };
  store.createTask({
    id: sourceTaskId,
    repositoryId: project.repositoryId,
    content: plan.sourceTasks[0]?.content ?? "Validation task",
    status: "inbox",
    createdAt: plan.sourceTasks[0]?.updatedAt ?? new Date().toISOString(),
    updatedAt: plan.sourceTasks[0]?.updatedAt ?? new Date().toISOString(),
  }, project.root);
  store.recordPlan(plan, context, "validation-planning-thread");

  const service = new DispatchService(
    store,
    new CodexDispatcher(client),
    new CodexReviewer(client),
    new ManagedWorktreeService(registry, managedRoot),
    { collectContext: collectRepositoryContext },
  );
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const terminalDispatch = new Promise<DispatchRecord>((resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error("Disposable Codex dispatch did not finish within 10 minutes")),
      10 * 60_000,
    );
    service.setListener(() => {
      const dispatch = store.listRepositoryDispatches(project.repositoryId)[0];
      const reviewFinished = dispatch?.status === "completed" &&
        dispatch.review !== null &&
        dispatch.review.status !== "running";
      if (
        dispatch &&
        (reviewFinished || ["failed", "interrupted", "cancelled"].includes(dispatch.status))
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
    packageId: "update-validation-marker",
  });
  const running = started.dispatches[0];
  if (running?.status !== "running") {
    throw new Error("Disposable Codex dispatch did not enter the running state");
  }
  managedPath = running.worktreePath;

  const reviewedDispatch = await terminalDispatch;
  if (
    reviewedDispatch.status !== "completed" ||
    reviewedDispatch.review?.status !== "completed" ||
    reviewedDispatch.review.recommendation !== "approve"
  ) {
    throw new Error(
      reviewedDispatch.review?.error ??
        reviewedDispatch.error ??
        reviewedDispatch.mergeDetail,
    );
  }
  await service.acceptReview({ dispatchId: reviewedDispatch.id });
  const dispatch = store.getDispatch(reviewedDispatch.id);
  if (!dispatch || dispatch.mergeStatus !== "ready") {
    throw new Error(dispatch?.mergeDetail ?? "Accepted dispatch disappeared");
  }
  const [managedContent, managedStatus, managedHead, baseHeadBeforeMerge] = await Promise.all([
    readFile(join(dispatch.worktreePath, "validation.txt"), "utf8"),
    run(["git", "-C", dispatch.worktreePath, "status", "--short"]),
    run(["git", "-C", dispatch.worktreePath, "rev-parse", "HEAD"]),
    run(["git", "-C", repositoryPath, "rev-parse", "HEAD"]),
  ]);
  if (managedContent !== "after\n" || managedStatus !== "" || managedHead === baseHeadBeforeMerge) {
    throw new Error("BacklogSmith did not leave one clean committed package in the managed worktree");
  }

  await service.merge({ dispatchId: dispatch.id });
  const [baseContent, baseStatus, baseHeadAfterMerge] = await Promise.all([
    readFile(validationFile, "utf8"),
    run(["git", "-C", repositoryPath, "status", "--short"]),
    run(["git", "-C", repositoryPath, "rev-parse", "HEAD"]),
  ]);
  if (baseContent !== "after\n" || baseStatus !== "" || baseHeadAfterMerge === baseHeadBeforeMerge) {
    throw new Error("BacklogSmith did not merge the committed package cleanly");
  }

  console.log(JSON.stringify({
    status: dispatch.status,
    model: dispatch.model,
    managedWorktree: dispatch.worktreePath,
    packageCommit: managedHead,
    mergeCommit: baseHeadAfterMerge,
  }, null, 2));
  await service.prepareForShutdown(() => client.stop());
} finally {
  if (managedPath) {
    await run(["git", "-C", repositoryPath, "worktree", "remove", "--force", managedPath])
      .catch(() => undefined);
  }
  await client.stop();
  store.close();
  await Promise.all([
    rm(repositoryPath, { recursive: true, force: true }),
    rm(managedRoot, { recursive: true, force: true }),
  ]);
}
