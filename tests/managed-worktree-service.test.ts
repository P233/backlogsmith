import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppStore } from "../src/bun/app-store";
import { ManagedWorktreeService } from "../src/bun/managed-worktree-service";
import { ProjectRegistryService } from "../src/bun/project-registry-service";
import type { DispatchRecord, PlanRecord, WorkPackage } from "../src/shared/rpc";

async function git(cwd: string, ...args: string[]): Promise<string> {
  const process = Bun.spawn(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `git ${args[0]} failed`);
  }
  return stdout.trim();
}

describe("ManagedWorktreeService", () => {
  test("forgets a removed worktree even when deleting its branch fails", async () => {
    const store = new AppStore(":memory:");
    const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
    const baseWorktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
    const managedWorktreeId = "f7be3e36-bf0b-4ee5-99a0-a9351d11645a";
    const project = {
      repository: {
        id: repositoryId,
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        createdAt: "2026-07-16T12:00:00.000Z",
        updatedAt: "2026-07-16T12:00:00.000Z",
      },
      worktrees: [
        {
          id: baseWorktreeId,
          repositoryId,
          root: "/repo",
          gitDirectory: "/repo/.git",
          branch: "main",
          head: "abc123",
          dirty: false,
          state: "available" as const,
          isMain: true,
          lastSeenAt: "2026-07-16T12:00:00.000Z",
        },
        {
          id: managedWorktreeId,
          repositoryId,
          root: "/managed/package",
          gitDirectory: "/repo/.git/worktrees/package",
          branch: "backlogsmith/package",
          head: "def456",
          dirty: false,
          state: "available" as const,
          isMain: false,
          lastSeenAt: "2026-07-16T12:00:00.000Z",
        },
      ],
    };
    store.saveProject(project);
    const registry = new ProjectRegistryService(store);
    const manager = new ManagedWorktreeService(registry, "/unused", {
      runGit: async (_cwd, args) => {
        if (args[0] === "branch") {
          throw new Error("branch deletion failed");
        }
        return { stdout: "", stderr: "" };
      },
    });
    const base = {
      project,
      selected: {
        repositoryId,
        worktreeId: baseWorktreeId,
        root: "/repo",
        name: "repo",
        branch: "main",
        head: "abc123",
        dirty: false,
      },
    };
    const managed = {
      branch: "backlogsmith/package",
      registered: {
        project,
        selected: {
          repositoryId,
          worktreeId: managedWorktreeId,
          root: "/managed/package",
          name: "repo",
          branch: "backlogsmith/package",
          head: "def456",
          dirty: false,
        },
      },
    };

    await expect(manager.discard(base, managed)).rejects.toThrow("branch deletion failed");
    expect(registry.read(managedWorktreeId)).toBeNull();
    store.close();
  });

  test("creates parallel package worktrees and merges both clean commits", async () => {
    const baseRoot = await mkdtemp(join(tmpdir(), "backlogsmith-managed-base-"));
    const managedRoot = await mkdtemp(join(tmpdir(), "backlogsmith-managed-roots-"));
    const store = new AppStore(":memory:");
    const managedPaths: string[] = [];
    try {
      await git(baseRoot, "init", "--initial-branch=main");
      await git(baseRoot, "config", "user.name", "BacklogSmith Test");
      await git(baseRoot, "config", "user.email", "test@backlogsmith.local");
      await writeFile(join(baseRoot, "feature.txt"), "before\n", "utf8");
      await writeFile(join(baseRoot, "other.txt"), "before\n", "utf8");
      await git(baseRoot, "add", "feature.txt", "other.txt");
      await git(baseRoot, "commit", "-m", "Initial state");

      const ids = [
        "94bed121-3498-477e-bfa2-6842da2dd459",
        "ee81d076-8b94-48c1-87a7-ff1b49406799",
        "f7be3e36-bf0b-4ee5-99a0-a9351d11645a",
      ];
      const registry = new ProjectRegistryService(store, {
        createId: () => ids.shift() ?? crypto.randomUUID(),
      });
      const base = await registry.register(baseRoot);
      const requirementId = "requirement-feature";
      const workPackage: WorkPackage = {
        id: "update-feature",
        logicalId: "logical-update-feature",
        title: "Update feature",
        summary: "Change the feature marker.",
        commitMessage: "feat: update feature",
        executionMode: "parallel",
        dependsOn: [],
        requirementIds: [requirementId],
        sourceTaskIds: ["79d4df1f-8e76-43ce-86dd-0ee1526ee935"],
        likelyFiles: ["feature.txt"],
        tasks: [{
          id: "plan-item-feature",
          title: "Update marker",
          description: "Change the marker.",
          prompt: "Change feature.txt.",
          acceptanceCriteria: ["The marker changes"],
          requirementIds: [requirementId],
          sourceTaskIds: ["79d4df1f-8e76-43ce-86dd-0ee1526ee935"],
        }],
      };
      const otherPackage: WorkPackage = {
        ...workPackage,
        id: "update-other",
        logicalId: "logical-update-other",
        title: "Update other",
        summary: "Change the other marker.",
        commitMessage: "feat: update other",
        likelyFiles: ["other.txt"],
        tasks: [{
          ...workPackage.tasks[0]!,
          id: "plan-item-other",
          title: "Update other marker",
          description: "Change the other marker.",
          prompt: "Change other.txt.",
        }],
      };
      const plan: PlanRecord = {
        schemaVersion: 2,
        id: "48f60b2f-0535-49aa-805d-171e9863be27",
        parentPlanId: null,
        generationMode: "full",
        contextFingerprint: "context-1",
        incrementalDepth: 0,
        repositoryId: base.selected.repositoryId,
        worktreeId: base.selected.worktreeId,
        worktreePath: base.selected.root,
        repositoryHead: base.selected.head,
        repositoryDirty: false,
        title: "Feature plan",
        summary: "Update the feature.",
        sourceTasks: [{
          id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
          content: "Update the feature",
          updatedAt: "2026-07-16T12:00:00.000Z",
        }],
        requirements: [{
          id: requirementId,
          sourceTaskId: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
          title: "Update marker",
          description: "Change the marker.",
        }],
        contextFiles: [],
        packages: [workPackage, otherPackage],
        risks: [],
        model: "test-model",
        createdAt: "2026-07-16T12:00:00.000Z",
      };
      const dispatchId = "d4978442-f4bd-43ad-8db2-69784a84990f";
      const otherDispatchId = "7e262ac9-e9ad-4e36-b31e-02dad561da81";
      const manager = new ManagedWorktreeService(registry, managedRoot);
      const managed = await manager.create(base, plan, workPackage, dispatchId);
      const otherManaged = await manager.create(base, plan, otherPackage, otherDispatchId);
      const managedPath = managed.registered.selected.root;
      const otherManagedPath = otherManaged.registered.selected.root;
      managedPaths.push(managedPath, otherManagedPath);
      await writeFile(join(managedPath, "feature.txt"), "after\n", "utf8");
      await writeFile(join(otherManagedPath, "other.txt"), "after\n", "utf8");

      const dispatch: DispatchRecord = {
        schemaVersion: 1,
        id: dispatchId,
        providerId: "codex",
        repositoryId: base.selected.repositoryId,
        baseWorktreeId: base.selected.worktreeId,
        worktreeId: managed.registered.selected.worktreeId,
        worktreePath: managedPath,
        branch: managed.branch,
        planId: plan.id,
        planTitle: plan.title,
        packageId: workPackage.id,
        packageLogicalId: workPackage.logicalId,
        packageTitle: workPackage.title,
        repositoryHead: plan.repositoryHead,
        items: [],
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        status: "completed",
        agentOutcome: "succeeded",
        finalResponse: "Done",
        validation: ["Tests passed"],
        risks: [],
        error: null,
        mergeStatus: "unavailable",
        mergeDetail: "Checking",
        mergedAt: null,
        mergeCommit: null,
        transitions: [],
        createdAt: "2026-07-16T12:00:00.000Z",
        updatedAt: "2026-07-16T12:00:00.000Z",
      };
      await expect(manager.finalize(dispatch, workPackage.commitMessage)).resolves.toEqual({
        status: "ready",
        detail: "Committed package is ready to merge",
      });
      const otherDispatch: DispatchRecord = {
        ...dispatch,
        id: otherDispatchId,
        worktreeId: otherManaged.registered.selected.worktreeId,
        worktreePath: otherManagedPath,
        branch: otherManaged.branch,
        packageId: otherPackage.id,
        packageLogicalId: otherPackage.logicalId,
        packageTitle: otherPackage.title,
      };
      await expect(manager.finalize(otherDispatch, otherPackage.commitMessage)).resolves.toEqual({
        status: "ready",
        detail: "Committed package is ready to merge",
      });

      const firstMergeCommit = await manager.merge(dispatch);
      expect(firstMergeCommit).not.toBe(plan.repositoryHead);
      await expect(manager.merge(dispatch)).resolves.toBe(firstMergeCommit);
      await expect(manager.evaluate(otherDispatch)).resolves.toEqual({
        status: "ready",
        detail: "Base advanced; merge will revalidate conflicts",
      });
      const secondMergeCommit = await manager.merge(otherDispatch);
      expect(secondMergeCommit).not.toBe(firstMergeCommit);
      expect(await readFile(join(baseRoot, "feature.txt"), "utf8")).toBe("after\n");
      expect(await readFile(join(baseRoot, "other.txt"), "utf8")).toBe("after\n");
      expect(await git(baseRoot, "status", "--short")).toBe("");
    } finally {
      for (const managedPath of managedPaths) {
        await git(baseRoot, "worktree", "remove", "--force", managedPath).catch(() => undefined);
      }
      store.close();
      await Promise.all([
        rm(baseRoot, { recursive: true, force: true }),
        rm(managedRoot, { recursive: true, force: true }),
      ]);
    }
  });
});
