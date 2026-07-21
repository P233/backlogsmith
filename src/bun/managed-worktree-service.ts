import { createHash } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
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

type PersistedManagedWorktree = Pick<
  DispatchRecord,
  | "baseWorktreeId"
  | "branch"
  | "repositoryHead"
  | "repositoryId"
  | "worktreeId"
  | "worktreePath"
>;

interface ManagedWorktreeDependencies {
  runGit?: (cwd: string, args: string[]) => Promise<GitResult>;
}

const REVIEW_HASH_CONCURRENCY = 8;

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  operation: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await operation(items[index]!);
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, items.length) },
      () => worker(),
    ),
  );
  return results;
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
  return {
    stdout: stdout.replace(/\r?\n$/, ""),
    stderr: stderr.trim(),
  };
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "package";
}

function reviewFingerprintDigest(
  head: string,
  fileHashes: ReadonlyArray<readonly unknown[]>,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ fileHashes, head }))
    .digest("hex");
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
          "forget",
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
      "forget",
    );
  }

  async cleanupPersisted(dispatch: PersistedManagedWorktree): Promise<void> {
    const base = this.registry.read(dispatch.baseWorktreeId);
    if (!base) {
      throw new Error("The base worktree is no longer registered");
    }
    const managed = this.registry.read(dispatch.worktreeId);
    const alreadyMissing = managed?.project.worktrees.some(
      (worktree) =>
        worktree.id === dispatch.worktreeId && worktree.state === "missing",
    ) ?? false;
    if (
      !alreadyMissing &&
      await this.isGitWorktreeRegistered(base.selected.root, dispatch.worktreePath) &&
      await pathExists(dispatch.worktreePath)
    ) {
      const [head, status] = await Promise.all([
        this.runGit(dispatch.worktreePath, ["rev-parse", "HEAD"]),
        this.runGit(dispatch.worktreePath, [
          "status",
          "--porcelain",
          "--untracked-files=all",
        ]),
      ]);
      if (
        head.stdout.trim() !== dispatch.repositoryHead ||
        status.stdout.trim().length > 0
      ) {
        throw new Error(
          `Managed worktree contains changes and was retained at ${dispatch.worktreePath}`,
        );
      }
    }
    await this.removeGitWorktree(
      base.selected.root,
      dispatch.repositoryId,
      dispatch.worktreePath,
      dispatch.branch,
      "missing",
      alreadyMissing,
    );
  }

  async hasReviewableChanges(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    const status = await this.runGit(managed.selected.root, [
      "status",
      "--porcelain",
      "--untracked-files=all",
    ]);
    return status.stdout.trim().length > 0;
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

  async finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
    expectedFingerprint: string,
  ): Promise<MergeEvaluation & { acceptedWorktreeFingerprint?: string }> {
    if (await this.reviewFingerprint(dispatch) !== expectedFingerprint) {
      return {
        status: "blocked",
        detail: "The managed worktree changed after review; run the review again",
      };
    }
    const managed = await this.registry.resolve(dispatch.worktreeId);
    let finalizedHead = managed.selected.head;
    if (managed.selected.dirty) {
      if (managed.selected.head !== dispatch.repositoryHead) {
        return {
          status: "blocked",
          detail: "Codex left uncommitted changes after creating a package commit",
        };
      }
      try {
        await this.runGit(managed.selected.root, ["add", "--all"]);
        if (await this.reviewFingerprint(dispatch) !== expectedFingerprint) {
          return {
            status: "blocked",
            detail: "The managed worktree changed while preparing the package commit",
          };
        }
        const reviewedTree = (await this.runGit(
          managed.selected.root,
          ["write-tree"],
        )).stdout;
        await this.runGit(managed.selected.root, ["commit", "-m", commitMessage]);
        const committed = (await this.runGit(
          managed.selected.root,
          ["rev-parse", "HEAD", "HEAD^{tree}"],
        )).stdout.split("\n");
        finalizedHead = committed[0] ?? "";
        const committedTree = committed[1] ?? "";
        if (committedTree !== reviewedTree) {
          return {
            status: "blocked",
            detail: "A Git hook changed the package while its commit was being created",
          };
        }
      } catch (error) {
        return {
          status: "blocked",
          detail: error instanceof Error
            ? `BacklogSmith could not create the package commit: ${error.message}`
            : "BacklogSmith could not create the package commit",
        };
      }
    }
    const evaluation = await this.evaluate(dispatch);
    return evaluation.status === "ready"
      ? {
          ...evaluation,
          acceptedWorktreeFingerprint: reviewFingerprintDigest(
            finalizedHead,
            [],
          ),
        }
      : evaluation;
  }

  async reviewFingerprint(dispatch: DispatchRecord): Promise<string> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    const root = managed.selected.root;
    const [head, trackedChanges, untrackedFiles] = await Promise.all([
      this.runGit(root, ["rev-parse", "HEAD"]),
      this.runGit(root, [
        "diff",
        "--name-only",
        "-z",
        "--ignore-submodules=none",
        "HEAD",
      ]),
      this.runGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
    ]);
    const paths = [...new Set(
      `${trackedChanges.stdout}\0${untrackedFiles.stdout}`
        .split("\0")
        .filter(Boolean),
    )].sort((left, right) => left.localeCompare(right));
    const fileHashes = await mapWithConcurrency(
      paths,
      REVIEW_HASH_CONCURRENCY,
      async (path) => {
        const fileType = await lstat(join(root, path))
          .then((stats) => ({
            directory: stats.isDirectory(),
            executable: (stats.mode & 0o111) !== 0,
            symbolicLink: stats.isSymbolicLink(),
          }))
          .catch(() => null);
        const hash = await (
          fileType?.directory
            ? this.runGit(root, ["submodule", "status", "--", path])
                .then((result) =>
                  result.stdout.replace(/^[ +\-U]/, "") || "missing"
                )
            : this.runGit(root, ["hash-object", "--no-filters", "--", path])
                .then((result) => result.stdout)
        ).catch(() => "missing");
        return [path, hash, fileType] as const;
      },
    );
    return reviewFingerprintDigest(head.stdout, fileHashes);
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
    registration: "forget" | "missing",
    alreadyMissing = false,
  ): Promise<void> {
    const errors: string[] = [];
    if (!alreadyMissing) {
      try {
        const registered = await this.isGitWorktreeRegistered(baseRoot, worktreePath);
        if (registered) {
          await this.runGit(baseRoot, [
            "worktree",
            "remove",
            "--force",
            worktreePath,
          ]);
        } else if (await pathExists(worktreePath)) {
          throw new Error(
            `Managed worktree is no longer registered by Git but its directory remains at ${worktreePath}`,
          );
        }
        if (registration === "forget") {
          this.registry.forgetByRoot(repositoryId, worktreePath);
        } else {
          this.registry.markMissingByRoot(repositoryId, worktreePath);
        }
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    try {
      const branches = await this.runGit(baseRoot, ["branch", "--list", branch]);
      if (branches.stdout.trim()) {
        await this.runGit(baseRoot, ["branch", "-D", branch]);
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
    if (errors.length > 0) {
      throw new Error(errors.join("; "));
    }
  }

  private async isGitWorktreeRegistered(
    baseRoot: string,
    worktreePath: string,
  ): Promise<boolean> {
    const worktrees = await this.runGit(baseRoot, [
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]);
    return worktrees.stdout
      .split("\0")
      .some((field) => field === `worktree ${worktreePath}`);
  }
}
