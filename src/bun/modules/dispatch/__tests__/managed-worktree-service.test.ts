import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import { inspectRepository } from "../../../../../src/bun/infrastructure/repository";
import { ManagedWorktreeService } from "../../../../../src/bun/modules/dispatch";
import { ProjectRegistryService } from "../../../../../src/bun/modules/projects";
import type { DispatchRecord, PlanRecord, WorkPackage } from "../../../../../src/shared/contracts";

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
  return stdout.replace(/\r?\n$/, "");
}

describe("ManagedWorktreeService", () => {
  test("preserves historical ownership only for persisted worktree cleanup", async () => {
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
    const registry = new ProjectRegistryService(store, {
      inspect: async () => {
        throw new Error("Repository inspection is not used by this test");
      },
    });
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

    store.saveProject(project);
    await expect(
      manager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: "/managed/package",
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).rejects.toThrow("branch deletion failed");
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("missing");

    store.saveProject(project);
    const recoveryCalls: string[] = [];
    const recoveryManager = new ManagedWorktreeService(registry, "/unused", {
      runGit: async (_cwd, args) => {
        recoveryCalls.push(args.join(" "));
        if (args[0] === "worktree" && args[1] === "remove") {
          throw new Error("already-removed worktree must not be removed again");
        }
        return { stdout: "", stderr: "" };
      },
    });
    await expect(
      recoveryManager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: "/managed/package",
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).resolves.toBeUndefined();
    expect(recoveryCalls).not.toContain(
      "worktree remove --force /managed/package",
    );
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("missing");

    store.saveProject(project);
    const prunableCalls: string[] = [];
    const prunableManager = new ManagedWorktreeService(registry, "/unused", {
      runGit: async (_cwd, args) => {
        prunableCalls.push(args.join(" "));
        if (args[0] === "worktree" && args[1] === "list") {
          return { stdout: "worktree /managed/package\0prunable gitdir file points to non-existent location\0", stderr: "" };
        }
        if (args[0] === "worktree" && args[1] === "remove") {
          return { stdout: "", stderr: "" };
        }
        if (args[0] === "branch") {
          return { stdout: "", stderr: "" };
        }
        throw new Error("missing worktree directory must not be inspected");
      },
    });
    await expect(
      prunableManager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: "/managed/package",
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).resolves.toBeUndefined();
    expect(prunableCalls).not.toContain("rev-parse HEAD");
    expect(prunableCalls).not.toContain(
      "status --porcelain --untracked-files=all",
    );
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("missing");

    const changedPath = await mkdtemp(
      join(tmpdir(), "backlogsmith-retained-worktree-"),
    );
    const changedProject = {
      ...project,
      worktrees: project.worktrees.map((worktree) =>
        worktree.id === managedWorktreeId
          ? { ...worktree, root: changedPath }
          : worktree
      ),
    };
    store.saveProject(changedProject);
    const changedManager = new ManagedWorktreeService(registry, "/unused", {
      runGit: async (_cwd, args) => {
        if (args[0] === "worktree" && args[1] === "list") {
          return { stdout: `worktree ${changedPath}\0`, stderr: "" };
        }
        if (args[0] === "rev-parse") {
          return { stdout: "abc123", stderr: "" };
        }
        if (args[0] === "status") {
          return { stdout: "?? recovered-change.txt", stderr: "" };
        }
        throw new Error("changed worktree must not be removed");
      },
    });
    await expect(
      changedManager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: changedPath,
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).rejects.toThrow("contains changes and was retained");
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("available");
    await rm(changedPath, { recursive: true, force: true });

    const unregisteredPath = await mkdtemp(
      join(tmpdir(), "backlogsmith-unregistered-worktree-"),
    );
    const unregisteredProject = {
      ...project,
      worktrees: project.worktrees.map((worktree) =>
        worktree.id === managedWorktreeId
          ? { ...worktree, root: unregisteredPath }
          : worktree
      ),
    };
    store.saveProject(unregisteredProject);
    const unregisteredCalls: string[] = [];
    const unregisteredManager = new ManagedWorktreeService(registry, "/unused", {
      runGit: async (_cwd, args) => {
        unregisteredCalls.push(args.join(" "));
        if (args[0] === "worktree" && args[1] === "list") {
          return { stdout: "", stderr: "" };
        }
        if (args[0] === "branch" && args[1] === "--list") {
          return { stdout: "  backlogsmith/package", stderr: "" };
        }
        if (args[0] === "branch" && args[1] === "-D") {
          return { stdout: "", stderr: "" };
        }
        throw new Error(`Unexpected Git command: ${args.join(" ")}`);
      },
    });
    await expect(
      unregisteredManager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: unregisteredPath,
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).rejects.toThrow("directory remains");
    expect(unregisteredCalls).not.toContain("branch -D backlogsmith/package");
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("available");

    store.saveProject({
      ...unregisteredProject,
      worktrees: unregisteredProject.worktrees.map((worktree) =>
        worktree.id === managedWorktreeId
          ? { ...worktree, state: "missing" as const }
          : worktree
      ),
    });
    unregisteredCalls.length = 0;
    await expect(
      unregisteredManager.cleanupPersisted({
        repositoryId,
        baseWorktreeId,
        worktreeId: managedWorktreeId,
        worktreePath: unregisteredPath,
        branch: "backlogsmith/package",
        repositoryHead: "abc123",
      }),
    ).rejects.toThrow("directory remains");
    expect(unregisteredCalls).not.toContain("branch -D backlogsmith/package");
    expect(store.getWorktree(managedWorktreeId)?.state).toBe("missing");
    await rm(unregisteredPath, { recursive: true, force: true });
    store.close();
  });

  test("integrates parallel package worktrees as one linear commit each", async () => {
    const baseRoot = await mkdtemp(join(tmpdir(), "backlogsmith-managed-base-"));
    const managedRoot = await mkdtemp(join(tmpdir(), "backlogsmith-managed-roots-"));
    const submoduleRoot = await mkdtemp(join(tmpdir(), "backlogsmith-managed-submodule-"));
    const store = new AppStore(":memory:");
    const managedPaths: string[] = [];
    try {
      await git(baseRoot, "init", "--initial-branch=main");
      await git(baseRoot, "config", "user.name", "BacklogSmith Test");
      await git(baseRoot, "config", "user.email", "test@backlogsmith.local");
      await git(baseRoot, "config", "commit.gpgsign", "false");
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
        inspect: inspectRepository,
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
      let activeHashProcesses = 0;
      let peakHashProcesses = 0;
      const manager = new ManagedWorktreeService(registry, managedRoot, {
        runGit: async (cwd, args) => {
          const hashesFile = args[0] === "hash-object";
          if (hashesFile) {
            activeHashProcesses += 1;
            peakHashProcesses = Math.max(peakHashProcesses, activeHashProcesses);
          }
          try {
            return { stdout: await git(cwd, ...args), stderr: "" };
          } finally {
            if (hashesFile) {
              activeHashProcesses -= 1;
            }
          }
        },
      });
      const managed = await manager.create(base, plan, workPackage, dispatchId);
      const otherManaged = await manager.create(base, plan, otherPackage, otherDispatchId);
      const managedPath = managed.registered.selected.root;
      const otherManagedPath = otherManaged.registered.selected.root;
      managedPaths.push(managedPath, otherManagedPath);
      expect(await manager.hasReviewableChanges({
        worktreeId: managed.registered.selected.worktreeId,
      })).toBe(false);
      await writeFile(join(managedPath, "feature.txt"), "after\n", "utf8");
      await writeFile(join(otherManagedPath, "other.txt"), "after\n", "utf8");
      expect(await manager.hasReviewableChanges({
        worktreeId: managed.registered.selected.worktreeId,
      })).toBe(true);

      const dispatch: DispatchRecord = {
        schemaVersion: 6,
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
        revisionNumber: 1,
        revisionStartedAt: "2026-07-16T12:00:00.000Z",
        revisionContext: { kind: "implementation" },
        revisionFeedback: [],
        pendingFeedback: [],
        revisions: [],
        activity: [],
        threadId: "thread-1",
        threadPresentationRevision: null,
        turnId: "turn-1",
        model: "test-model",
        reasoningEffort: "medium",
        status: "completed",
        agentOutcome: "succeeded",
        taskResults: [],
        problem: null,
        finalResponse: "Done",
        validation: ["Tests passed"],
        risks: [],
        reviewRequired: true,
        review: null,
        error: null,
        mergeStatus: "unavailable",
        mergeDetail: "Checking",
        mergePreparation: null,
        mergedAt: null,
        mergeCommit: null,
        transitions: [],
        createdAt: "2026-07-16T12:00:00.000Z",
        updatedAt: "2026-07-16T12:00:00.000Z",
      };
      await mkdir(join(managedPath, ".serena"), { recursive: true });
      await writeFile(join(managedPath, ".serena/project.yml"), "project: generated\n", "utf8");
      await expect(manager.discardGeneratedArtifacts(dispatch)).resolves.toEqual([".serena"]);
      expect(await git(managedPath, "status", "--short", "--", ".serena")).toBe("");
      const initialFingerprint = await manager.reviewFingerprint(dispatch);
      const spacedPath = join(managedPath, " leading.txt");
      await writeFile(spacedPath, "first\n", "utf8");
      const spacedFingerprint = await manager.reviewFingerprint(dispatch);
      await writeFile(spacedPath, "second\n", "utf8");
      expect(await manager.reviewFingerprint(dispatch)).not.toBe(spacedFingerprint);
      await rm(spacedPath);
      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          writeFile(join(managedPath, `untracked-${index}.txt`), `${index}\n`, "utf8")
        ),
      );
      await manager.reviewFingerprint(dispatch);
      expect(peakHashProcesses).toBeLessThanOrEqual(8);
      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          rm(join(managedPath, `untracked-${index}.txt`))
        ),
      );
      await writeFile(join(managedPath, "feature.txt"), "changed-during-review\n", "utf8");
      const changedFingerprint = await manager.reviewFingerprint(dispatch);
      expect(changedFingerprint).not.toBe(initialFingerprint);
      await writeFile(join(managedPath, "feature.txt"), "after\n", "utf8");
      expect(await manager.reviewFingerprint(dispatch)).toBe(initialFingerprint);

      await git(submoduleRoot, "init", "--initial-branch=main");
      await git(submoduleRoot, "config", "user.name", "BacklogSmith Test");
      await git(submoduleRoot, "config", "user.email", "test@backlogsmith.local");
      await git(submoduleRoot, "config", "commit.gpgsign", "false");
      await writeFile(join(submoduleRoot, "module.txt"), "before\n", "utf8");
      await git(submoduleRoot, "add", "module.txt");
      await git(submoduleRoot, "commit", "-m", "Initial submodule state");
      await git(
        managedPath,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        submoduleRoot,
        "vendor/module",
      );
      await git(managedPath, "config", "diff.ignoreSubmodules", "all");
      const submoduleFingerprint = await manager.reviewFingerprint(dispatch);
      const managedSubmodulePath = join(managedPath, "vendor/module");
      await git(managedSubmodulePath, "config", "user.name", "BacklogSmith Test");
      await git(managedSubmodulePath, "config", "user.email", "test@backlogsmith.local");
      await git(managedSubmodulePath, "config", "commit.gpgsign", "false");
      await writeFile(join(managedSubmodulePath, "module.txt"), "after\n", "utf8");
      await git(managedSubmodulePath, "add", "module.txt");
      await git(managedSubmodulePath, "commit", "-m", "Update submodule state");
      const updatedSubmoduleFingerprint = await manager.reviewFingerprint(dispatch);
      expect(updatedSubmoduleFingerprint).not.toBe(submoduleFingerprint);

      const finalized = await manager.finalize(
        dispatch,
        workPackage.commitMessage,
        updatedSubmoduleFingerprint,
      );
      expect(finalized).toMatchObject({
        status: "ready",
        detail: "Committed package is ready to merge",
      });
      expect(finalized.acceptedWorktreeFingerprint).toBe(
        await manager.reviewFingerprint(dispatch),
      );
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
      const otherFingerprint = await manager.reviewFingerprint(otherDispatch);
      await expect(
        manager.finalize(otherDispatch, otherPackage.commitMessage, otherFingerprint),
      ).resolves.toMatchObject({
        status: "ready",
        detail: "Committed package is ready to merge",
      });

      const firstPackageCommit = await git(managedPath, "rev-parse", "HEAD");
      const secondPackageCommit = await git(otherManagedPath, "rev-parse", "HEAD");
      const firstMergeCommit = await manager.merge(dispatch);
      expect(firstMergeCommit).toBe(firstPackageCommit);
      await expect(manager.merge(dispatch)).resolves.toBe(firstMergeCommit);
      await expect(manager.evaluate(otherDispatch)).resolves.toEqual({
        status: "ready",
        detail: "Base advanced; merge will revalidate conflicts",
      });
      const secondMergeCommit = await manager.merge(otherDispatch);
      expect(secondMergeCommit).not.toBe(firstMergeCommit);
      expect(secondMergeCommit).not.toBe(secondPackageCommit);
      await expect(manager.merge(otherDispatch)).resolves.toBe(secondMergeCommit);
      expect(
        await git(
          baseRoot,
          "rev-list",
          "--count",
          `${plan.repositoryHead}..${secondMergeCommit}`,
        ),
      ).toBe("2");
      expect(
        await git(
          baseRoot,
          "rev-list",
          "--merges",
          "--count",
          `${plan.repositoryHead}..${secondMergeCommit}`,
        ),
      ).toBe("0");
      expect(
        await git(baseRoot, "log", "-2", "--format=%s"),
      ).toBe(`${otherPackage.commitMessage}\n${workPackage.commitMessage}`);
      expect(await readFile(join(baseRoot, "feature.txt"), "utf8")).toBe("after\n");
      expect(await readFile(join(baseRoot, "other.txt"), "utf8")).toBe("after\n");
      expect(await git(baseRoot, "status", "--short")).toBe("");

      const refreshedBase = await registry.resolve(base.selected.worktreeId);
      const conflictPackage: WorkPackage = {
        ...workPackage,
        id: "conflicting-feature",
        logicalId: "logical-conflicting-feature",
        title: "Conflict with a newer base",
        commitMessage: "feat: conflicting feature",
      };
      const conflictPlan: PlanRecord = {
        ...plan,
        id: "8f0d4f84-2b10-4b91-96f4-63a6b0380260",
        repositoryHead: refreshedBase.selected.head,
        packages: [conflictPackage],
      };
      const conflictDispatchId = "59befd9c-20da-4980-8f09-1a2d19874cf8";
      const conflictManaged = await manager.create(
        refreshedBase,
        conflictPlan,
        conflictPackage,
        conflictDispatchId,
      );
      const conflictManagedPath = conflictManaged.registered.selected.root;
      managedPaths.push(conflictManagedPath);
      await writeFile(join(conflictManagedPath, "feature.txt"), "package-version\n", "utf8");
      const conflictDispatch: DispatchRecord = {
        ...dispatch,
        id: conflictDispatchId,
        baseWorktreeId: refreshedBase.selected.worktreeId,
        worktreeId: conflictManaged.registered.selected.worktreeId,
        worktreePath: conflictManagedPath,
        branch: conflictManaged.branch,
        planId: conflictPlan.id,
        packageId: conflictPackage.id,
        packageLogicalId: conflictPackage.logicalId,
        packageTitle: conflictPackage.title,
        repositoryHead: conflictPlan.repositoryHead,
        mergePreparation: null,
      };
      const conflictFingerprint = await manager.reviewFingerprint(conflictDispatch);
      await expect(
        manager.finalize(
          conflictDispatch,
          conflictPackage.commitMessage,
          conflictFingerprint,
        ),
      ).resolves.toMatchObject({ status: "ready" });

      await writeFile(join(baseRoot, "feature.txt"), "base-version\n", "utf8");
      await git(baseRoot, "add", "feature.txt");
      await git(baseRoot, "commit", "-m", "Advance base feature");

      const conflictPreview = await manager.prepareMerge(conflictDispatch);
      expect(conflictPreview).toMatchObject({
        status: "blocked",
        preparation: {
          conflicts: [{
            path: "feature.txt",
            kind: "Both modified",
          }],
          truncated: false,
        },
      });
      expect(conflictPreview.preparation?.conflicts[0]?.baseDiff).toContain(
        "base-version",
      );
      expect(conflictPreview.preparation?.conflicts[0]?.packageDiff).toContain(
        "package-version",
      );
      expect(conflictPreview.preparation?.conflicts[0]?.conflictDiff).not.toBe("");
      expect(await readFile(join(baseRoot, "feature.txt"), "utf8")).toBe("base-version\n");
      expect(await git(baseRoot, "status", "--short")).toBe("");
      expect(await git(baseRoot, "worktree", "list", "--porcelain")).not.toContain(
        ".merge-previews",
      );
      const preparedConflict = conflictPreview.preparation;
      expect(preparedConflict).toBeDefined();
      const preparedConflictWithTimestamp = {
        ...preparedConflict!,
        checkedAt: "2026-07-16T13:00:00.000Z",
      };
      await manager.beginConflictResolution(conflictDispatch, preparedConflictWithTimestamp);
      expect(await manager.hasUnresolvedConflicts(conflictDispatch)).toBe(true);
      expect(await readFile(join(conflictManagedPath, "feature.txt"), "utf8")).toContain(
        "<<<<<<<",
      );
      await writeFile(join(conflictManagedPath, "feature.txt"), "resolved-version\n", "utf8");
      await writeFile(join(conflictManagedPath, "unrelated-note.txt"), "leave untracked\n", "utf8");
      await manager.stageResolvedConflicts(conflictDispatch, preparedConflictWithTimestamp);
      expect(await manager.hasUnresolvedConflicts(conflictDispatch)).toBe(false);
      expect(await git(conflictManagedPath, "diff", "--cached", "--name-only")).toBe(
        "feature.txt",
      );
      expect(await git(conflictManagedPath, "status", "--short", "--", "unrelated-note.txt"))
        .toBe("?? unrelated-note.txt");
      await rm(join(conflictManagedPath, "unrelated-note.txt"));
      await manager.restoreConflictResolution(
        conflictDispatch,
        preparedConflict!.packageHead,
      );
      expect(await git(conflictManagedPath, "rev-parse", "HEAD")).toBe(
        preparedConflict!.packageHead,
      );
      expect(await git(conflictManagedPath, "status", "--short")).toBe("");
    } finally {
      for (const managedPath of managedPaths) {
        await git(baseRoot, "worktree", "remove", "--force", managedPath).catch(() => undefined);
      }
      store.close();
      await Promise.all([
        rm(baseRoot, { recursive: true, force: true }),
        rm(managedRoot, { recursive: true, force: true }),
        rm(submoduleRoot, { recursive: true, force: true }),
      ]);
    }
  }, 10_000);
});
