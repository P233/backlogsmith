import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  DispatchRecord,
  MergeStatus,
  PlanRecord,
  WorkPackage,
} from "../shared/rpc";
import type {
  ProjectRegistryService,
  RegisteredProject,
} from "./project-registry-service";

interface GitResult {
  stderr: string;
  stdout: string;
}

interface MergeEvaluation {
  detail: string;
  status: MergeStatus;
}

interface ManagedWorktree {
  branch: string;
  registered: RegisteredProject;
}

interface ManagedWorktreeDependencies {
  runGit?: (cwd: string, args: string[]) => Promise<GitResult>;
}

async function runGit(cwd: string, args: string[]): Promise<GitResult> {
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
    throw new Error(`Git ${args[0] ?? "command"} failed: ${stderr.trim() || `exit ${exitCode}`}`);
  }
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "package";
}

export class ManagedWorktreeService {
  private readonly runGit: (cwd: string, args: string[]) => Promise<GitResult>;

  constructor(
    private readonly registry: ProjectRegistryService,
    private readonly rootDirectory: string,
    dependencies: ManagedWorktreeDependencies = {},
  ) {
    this.runGit = dependencies.runGit ?? runGit;
  }

  async create(
    base: RegisteredProject,
    plan: PlanRecord,
    workPackage: WorkPackage,
    dispatchId: string,
  ): Promise<ManagedWorktree> {
    const refreshedBase = await this.registry.resolve(base.selected.worktreeId);
    if (refreshedBase.selected.dirty || plan.repositoryDirty) {
      throw new Error("Commit or stash base worktree changes before dispatching to a new worktree");
    }
    if (refreshedBase.selected.head !== plan.repositoryHead) {
      throw new Error("The base worktree changed after planning; wait for a fresh plan");
    }
    const shortPlanId = plan.id.replaceAll("-", "").slice(0, 8);
    const shortDispatchId = dispatchId.replaceAll("-", "").slice(0, 8);
    const branch = `backlogsmith/${shortPlanId}-${shortDispatchId}-${slug(workPackage.title)}`;
    const path = join(this.rootDirectory, plan.repositoryId, dispatchId);
    await mkdir(dirname(path), { recursive: true });
    let created = false;
    try {
      await this.runGit(refreshedBase.selected.root, [
        "worktree",
        "add",
        "-b",
        branch,
        path,
        plan.repositoryHead,
      ]);
      created = true;
      return {
        branch,
        registered: await this.registry.register(path),
      };
    } catch (error) {
      if (created) {
        await this.removeGitWorktree(
          refreshedBase.selected.root,
          refreshedBase.selected.repositoryId,
          path,
          branch,
        ).catch((cleanupError) => {
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}; cleanup also failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
            { cause: error },
          );
        });
      }
      throw error;
    }
  }

  async discard(base: RegisteredProject, managed: ManagedWorktree): Promise<void> {
    await this.removeGitWorktree(
      base.selected.root,
      managed.registered.selected.repositoryId,
      managed.registered.selected.root,
      managed.branch,
    );
  }

  async evaluate(dispatch: DispatchRecord): Promise<MergeEvaluation> {
    if (dispatch.mergedAt) {
      return { status: "merged", detail: "Merged into the base worktree" };
    }
    if (dispatch.status !== "completed") {
      return { status: "unavailable", detail: "The coding task has not completed" };
    }
    const [base, managed] = await Promise.all([
      this.registry.resolve(dispatch.baseWorktreeId),
      this.registry.resolve(dispatch.worktreeId),
    ]);
    if (base.selected.dirty) {
      return { status: "blocked", detail: "The base worktree has uncommitted changes" };
    }
    if (managed.selected.dirty) {
      return { status: "blocked", detail: "The package worktree has uncommitted changes" };
    }
    if (managed.selected.head === dispatch.repositoryHead) {
      return { status: "blocked", detail: "The package did not create a commit" };
    }
    try {
      await this.runGit(managed.selected.root, [
        "merge-base",
        "--is-ancestor",
        dispatch.repositoryHead,
        managed.selected.head,
      ]);
    } catch {
      return { status: "blocked", detail: "The package commit is not based on the planned HEAD" };
    }
    const commitCount = Number((await this.runGit(managed.selected.root, [
      "rev-list",
      "--count",
      `${dispatch.repositoryHead}..${managed.selected.head}`,
    ])).stdout);
    if (commitCount !== 1) {
      return {
        status: "blocked",
        detail: `The package must contain exactly one commit; found ${commitCount}`,
      };
    }
    return base.selected.head === dispatch.repositoryHead
      ? { status: "ready", detail: "Committed package is ready to merge" }
      : { status: "ready", detail: "Base advanced; merge will revalidate conflicts" };
  }

  async finalize(dispatch: DispatchRecord, commitMessage: string): Promise<MergeEvaluation> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    if (managed.selected.dirty) {
      if (managed.selected.head !== dispatch.repositoryHead) {
        return {
          status: "blocked",
          detail: "Codex left uncommitted changes after creating a package commit",
        };
      }
      try {
        await this.runGit(managed.selected.root, ["add", "--all"]);
        await this.runGit(managed.selected.root, ["commit", "-m", commitMessage]);
      } catch (error) {
        return {
          status: "blocked",
          detail: error instanceof Error
            ? `BacklogSmith could not create the package commit: ${error.message}`
            : "BacklogSmith could not create the package commit",
        };
      }
    }
    return await this.evaluate(dispatch);
  }

  async merge(dispatch: DispatchRecord): Promise<string> {
    const evaluation = await this.evaluate(dispatch);
    if (evaluation.status !== "ready") {
      throw new Error(evaluation.detail);
    }
    const [base, managed] = await Promise.all([
      this.registry.resolve(dispatch.baseWorktreeId),
      this.registry.resolve(dispatch.worktreeId),
    ]);
    try {
      await this.runGit(base.selected.root, [
        "merge-base",
        "--is-ancestor",
        managed.selected.head,
        base.selected.head,
      ]);
      return base.selected.head;
    } catch {
      // The package is not integrated yet; perform the guarded merge below.
    }
    try {
      await this.runGit(base.selected.root, [
        "merge",
        "--no-ff",
        "--no-commit",
        dispatch.branch,
      ]);
      await this.runGit(base.selected.root, ["commit", "--no-edit"]);
    } catch (error) {
      await this.runGit(base.selected.root, ["merge", "--abort"]).catch(() => undefined);
      throw error;
    }
    const mergeCommit = (await this.runGit(base.selected.root, ["rev-parse", "HEAD"])).stdout;
    await this.registry.register(base.selected.root).catch((error: unknown) => {
      console.warn("Merged package but could not refresh the worktree registry", error);
    });
    return mergeCommit;
  }

  private async removeGitWorktree(
    baseRoot: string,
    repositoryId: string,
    worktreePath: string,
    branch: string,
  ): Promise<void> {
    const errors: string[] = [];
    try {
      await this.runGit(baseRoot, ["worktree", "remove", "--force", worktreePath]);
      this.registry.forgetByRoot(repositoryId, worktreePath);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
    await this.runGit(baseRoot, ["branch", "-D", branch])
      .catch((error: unknown) => errors.push(error instanceof Error ? error.message : String(error)));
    if (errors.length > 0) {
      throw new Error(errors.join("; "));
    }
  }
}
