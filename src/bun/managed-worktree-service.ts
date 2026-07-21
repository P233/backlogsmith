import { createHash } from "node:crypto";
import { lstat, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  DispatchRecord,
  MergeConflictFile,
  MergePreparation,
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

type MergePreparationSnapshot = Omit<MergePreparation, "checkedAt">;

interface MergePreparationEvaluation extends MergeEvaluation {
  preparation?: MergePreparationSnapshot;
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
const MAX_CONFLICT_FILES = 50;
const MAX_CONFLICT_DIFF_LENGTH = 16_000;
const MAX_CONFLICT_REPORT_LENGTH = 160_000;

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

function boundedDiff(value: string, limit: number): [string, boolean] {
  const suffix = "\n… Diff truncated by BacklogSmith …";
  if (limit <= 0) {
    return ["", value.length > 0];
  }
  return value.length <= limit
    ? [value, false]
    : limit <= suffix.length
      ? [value.slice(0, limit), true]
      : [`${value.slice(0, limit - suffix.length)}${suffix}`, true];
}

function conflictKind(stages: Set<number>): string {
  if (stages.has(1) && stages.has(2) && stages.has(3)) {
    return "Both modified";
  }
  if (!stages.has(1) && stages.has(2) && stages.has(3)) {
    return "Both added";
  }
  if (stages.has(1) && stages.has(2) && !stages.has(3)) {
    return "Deleted by package";
  }
  if (stages.has(1) && !stages.has(2) && stages.has(3)) {
    return "Deleted in base";
  }
  return "File conflict";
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

  async hasUnresolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
  ): Promise<boolean> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    const conflicts = await this.runGit(managed.selected.root, [
      "diff",
      "--name-only",
      "--diff-filter=U",
    ]);
    return conflicts.stdout.trim().length > 0;
  }

  async stageResolvedConflicts(
    dispatch: Pick<DispatchRecord, "worktreeId">,
    preparation: MergePreparation,
  ): Promise<void> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    const root = managed.selected.root;
    const head = await this.runGit(root, ["rev-parse", "HEAD"]);
    if (head.stdout !== preparation.baseHead) {
      throw new Error("The conflict-resolution worktree moved from its prepared base");
    }
    const expectedPaths = [...new Set(
      preparation.conflicts.map((conflict) => conflict.path),
    )].sort((left, right) => left.localeCompare(right));
    if (expectedPaths.length === 0) {
      throw new Error("The conflict-resolution context has no prepared paths");
    }
    const unresolved = await this.runGit(root, [
      "diff",
      "--name-only",
      "--diff-filter=U",
      "-z",
    ]);
    const expected = new Set(expectedPaths);
    const unexpected = unresolved.stdout
      .split("\0")
      .filter(Boolean)
      .filter((path) => !expected.has(path));
    if (unexpected.length > 0) {
      throw new Error(
        `Unprepared merge conflicts remain: ${unexpected.join(", ")}`,
      );
    }
    await this.runGit(root, ["add", "-A", "--", ...expectedPaths]);
    if (await this.hasUnresolvedConflicts(dispatch)) {
      throw new Error("Git still reports unresolved entries after staging prepared conflicts");
    }
    const finalHead = await this.runGit(root, ["rev-parse", "HEAD"]);
    if (finalHead.stdout !== preparation.baseHead) {
      throw new Error("The conflict-resolution worktree HEAD changed while staging conflicts");
    }
  }

  async discardGeneratedArtifacts(dispatch: DispatchRecord): Promise<string[]> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    const root = managed.selected.root;
    const intent = dispatch.items
      .flatMap((item) => [item.title, item.prompt, ...item.acceptanceCriteria])
      .join("\n")
      .toLowerCase();
    const removed: string[] = [];
    for (const path of [".serena"] as const) {
      if (intent.includes(path)) {
        continue;
      }
      const tracked = await this.runGit(root, [
        "ls-tree",
        "-r",
        "--name-only",
        "HEAD",
        "--",
        path,
      ]);
      if (tracked.stdout.trim()) {
        continue;
      }
      const status = await this.runGit(root, [
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--",
        path,
      ]);
      if (!status.stdout) {
        continue;
      }
      await this.runGit(root, ["reset", "--", path]);
      await rm(join(root, path), { recursive: true, force: true });
      removed.push(path);
    }
    return removed;
  }

  async beginConflictResolution(
    dispatch: DispatchRecord,
    preparation: MergePreparation,
  ): Promise<void> {
    if (preparation.conflicts.length === 0) {
      throw new Error("The selected package does not have prepared merge conflicts");
    }
    const [base, managed] = await Promise.all([
      this.registry.resolve(dispatch.baseWorktreeId),
      this.registry.resolve(dispatch.worktreeId),
    ]);
    if (base.selected.dirty || managed.selected.dirty) {
      throw new Error("Commit or stash worktree changes before resolving merge conflicts");
    }
    if (
      base.selected.head !== preparation.baseHead ||
      managed.selected.head !== preparation.packageHead
    ) {
      throw new Error("The conflict preview is stale; check the merge again");
    }
    const acceptedRef = [
      "refs",
      "backlogsmith",
      "accepted",
      dispatch.id,
      String(dispatch.revisionNumber),
    ].join("/");
    await this.runGit(managed.selected.root, [
      "update-ref",
      acceptedRef,
      preparation.packageHead,
    ]);
    await this.runGit(managed.selected.root, [
      "reset",
      "--hard",
      preparation.baseHead,
    ]);
    try {
      await this.runGit(managed.selected.root, [
        "cherry-pick",
        "--no-commit",
        preparation.packageHead,
      ]);
    } catch (error) {
      if (await this.hasUnresolvedConflicts(dispatch)) {
        return;
      }
      await this.restoreConflictResolution(dispatch, preparation.packageHead)
        .catch(() => undefined);
      throw error;
    }
    await this.restoreConflictResolution(dispatch, preparation.packageHead);
    throw new Error("The prepared conflicts no longer reproduce; check the merge again");
  }

  async restoreConflictResolution(
    dispatch: DispatchRecord,
    packageHead: string,
  ): Promise<void> {
    const managed = await this.registry.resolve(dispatch.worktreeId);
    await this.runGit(managed.selected.root, ["cherry-pick", "--abort"])
      .catch(() => undefined);
    await this.runGit(managed.selected.root, ["reset", "--hard", packageHead]);
  }

  async evaluate(dispatch: DispatchRecord): Promise<MergeEvaluation> {
    const packageEvaluation = await this.evaluatePackage(dispatch);
    if ("evaluation" in packageEvaluation) {
      return packageEvaluation.evaluation;
    }
    const base = await this.registry.resolve(dispatch.baseWorktreeId);
    if (base.selected.dirty) {
      return { status: "blocked", detail: "The base worktree has uncommitted changes" };
    }
    return base.selected.head === dispatch.repositoryHead
      ? { status: "ready", detail: "Committed package is ready to merge" }
      : { status: "ready", detail: "Base advanced; merge will revalidate conflicts" };
  }

  async finalize(
    dispatch: DispatchRecord,
    commitMessage: string,
    expectedFingerprint: string,
  ): Promise<MergePreparationEvaluation & { acceptedWorktreeFingerprint?: string }> {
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
    const packageEvaluation = await this.evaluatePackage(dispatch);
    if ("evaluation" in packageEvaluation) {
      return packageEvaluation.evaluation;
    }
    return {
      ...await this.prepareMerge(dispatch),
      acceptedWorktreeFingerprint: reviewFingerprintDigest(finalizedHead, []),
    };
  }

  async prepareMerge(dispatch: DispatchRecord): Promise<MergePreparationEvaluation> {
    const evaluation = await this.evaluate(dispatch);
    if (evaluation.status !== "ready") {
      return evaluation;
    }
    const [base, managed] = await Promise.all([
      this.registry.resolve(dispatch.baseWorktreeId),
      this.registry.resolve(dispatch.worktreeId),
    ]);
    const baseHead = base.selected.head;
    const packageHead = managed.selected.head;
    const mergeBase = (await this.runGit(base.selected.root, [
      "merge-base",
      baseHead,
      packageHead,
    ])).stdout;
    const emptyPreparation = (): MergePreparationSnapshot => ({
      baseHead,
      packageHead,
      mergeBase,
      conflicts: [],
      truncated: false,
    });
    try {
      await this.runGit(base.selected.root, [
        "merge-base",
        "--is-ancestor",
        packageHead,
        baseHead,
      ]);
      return {
        status: "ready",
        detail: "The package is already integrated into the base worktree",
        preparation: emptyPreparation(),
      };
    } catch {
      // The exact package commit is not integrated; check its patch before preflight.
    }
    if (await this.isPackagePatchIntegrated(
      base.selected.root,
      baseHead,
      packageHead,
      dispatch.repositoryHead,
    )) {
      return {
        status: "ready",
        detail: "The package is already integrated into the base worktree",
        preparation: emptyPreparation(),
      };
    }

    const previewRoot = join(
      this.rootDirectory,
      ".merge-previews",
      dispatch.baseWorktreeId,
    );
    await this.cleanupMergePreviews(base.selected.root, previewRoot);
    const previewPath = join(previewRoot, crypto.randomUUID());
    await mkdir(dirname(previewPath), { recursive: true });
    let created = false;
    try {
      await this.runGit(base.selected.root, [
        "worktree",
        "add",
        "--detach",
        previewPath,
        baseHead,
      ]);
      created = true;
      try {
        await this.runGit(previewPath, [
          "cherry-pick",
          "--no-commit",
          packageHead,
        ]);
        return {
          status: "ready",
          detail: baseHead === dispatch.repositoryHead
            ? "Committed package is ready to merge"
            : "Base advanced; conflict preflight passed",
          preparation: emptyPreparation(),
        };
      } catch (mergeError) {
        const conflictPaths = (await this.runGit(previewPath, [
          "diff",
          "--name-only",
          "--diff-filter=U",
          "-z",
        ])).stdout.split("\0").filter(Boolean);
        if (conflictPaths.length === 0) {
          throw mergeError;
        }
        const { conflicts, truncated } = await this.describeConflicts(
          base.selected.root,
          previewPath,
          mergeBase,
          baseHead,
          packageHead,
          conflictPaths,
        );
        return {
          status: "blocked",
          detail: `Merge conflict in ${conflictPaths.length} file${
            conflictPaths.length === 1 ? "" : "s"
          }; inspect the conflict preview`,
          preparation: {
            baseHead,
            packageHead,
            mergeBase,
            conflicts,
            truncated,
          },
        };
      }
    } finally {
      if (created) {
        await this.runGit(previewPath, ["cherry-pick", "--abort"])
          .catch(() => undefined);
        await this.runGit(base.selected.root, [
          "worktree",
          "remove",
          "--force",
          previewPath,
        ]);
      }
      await rm(previewPath, { recursive: true, force: true });
      await this.runGit(base.selected.root, ["worktree", "prune"]);
    }
  }

  private async evaluatePackage(dispatch: DispatchRecord): Promise<
    | { managed: RegisteredProject }
    | { evaluation: MergeEvaluation }
  > {
    if (dispatch.mergedAt) {
      return {
        evaluation: { status: "merged", detail: "Merged into the base worktree" },
      };
    }
    if (dispatch.status !== "completed") {
      return {
        evaluation: { status: "unavailable", detail: "The coding task has not completed" },
      };
    }
    const managed = await this.registry.resolve(dispatch.worktreeId);
    if (managed.selected.dirty) {
      return {
        evaluation: { status: "blocked", detail: "The package worktree has uncommitted changes" },
      };
    }
    if (managed.selected.head === dispatch.repositoryHead) {
      return {
        evaluation: { status: "blocked", detail: "The package did not create a commit" },
      };
    }
    try {
      await this.runGit(managed.selected.root, [
        "merge-base",
        "--is-ancestor",
        dispatch.repositoryHead,
        managed.selected.head,
      ]);
    } catch {
      return {
        evaluation: {
          status: "blocked",
          detail: "The package commit is not based on the planned HEAD",
        },
      };
    }
    const commitCount = Number((await this.runGit(managed.selected.root, [
      "rev-list",
      "--count",
      `${dispatch.repositoryHead}..${managed.selected.head}`,
    ])).stdout);
    return commitCount === 1
      ? { managed }
      : {
          evaluation: {
            status: "blocked",
            detail: `The package must contain exactly one commit; found ${commitCount}`,
          },
        };
  }

  private async isPackagePatchIntegrated(
    baseRoot: string,
    baseHead: string,
    packageHead: string,
    packageBase: string,
  ): Promise<boolean> {
    const result = await this.runGit(baseRoot, [
      "cherry",
      baseHead,
      packageHead,
      packageBase,
    ]);
    const entries = result.stdout.split("\n").filter(Boolean);
    return entries.length === 1 && entries[0]?.startsWith("- ") === true;
  }

  private async cleanupMergePreviews(baseRoot: string, previewRoot: string): Promise<void> {
    const worktrees = await this.runGit(baseRoot, [
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]);
    const previewPrefix = `${previewRoot}/`;
    const paths = worktrees.stdout
      .split("\0")
      .filter((field) => field.startsWith("worktree "))
      .map((field) => field.slice("worktree ".length))
      .filter((path) => path === previewRoot || path.startsWith(previewPrefix));
    for (const path of paths) {
      await this.runGit(baseRoot, ["worktree", "remove", "--force", path]);
    }
    await rm(previewRoot, { recursive: true, force: true });
    await this.runGit(baseRoot, ["worktree", "prune"]);
  }

  private async describeConflicts(
    baseRoot: string,
    previewRoot: string,
    mergeBase: string,
    baseHead: string,
    packageHead: string,
    paths: string[],
  ): Promise<{ conflicts: MergeConflictFile[]; truncated: boolean }> {
    let remaining = MAX_CONFLICT_REPORT_LENGTH;
    let truncated = paths.length > MAX_CONFLICT_FILES;
    const conflicts: MergeConflictFile[] = [];
    for (const path of paths.slice(0, MAX_CONFLICT_FILES)) {
      const [stageResult, baseResult, packageResult, conflictResult] = await Promise.all([
        this.runGit(previewRoot, ["ls-files", "-u", "-z", "--", path]),
        this.runGit(baseRoot, [
          "diff",
          "--no-color",
          "--no-ext-diff",
          "--unified=6",
          `${mergeBase}..${baseHead}`,
          "--",
          path,
        ]),
        this.runGit(baseRoot, [
          "diff",
          "--no-color",
          "--no-ext-diff",
          "--unified=6",
          `${mergeBase}..${packageHead}`,
          "--",
          path,
        ]),
        this.runGit(previewRoot, [
          "diff",
          "--cc",
          "--no-color",
          "--no-ext-diff",
          "--unified=6",
          "--",
          path,
        ]),
      ]);
      const stages = new Set(
        stageResult.stdout
          .split("\0")
          .map((record) => /\s([123])\t/.exec(record)?.[1])
          .filter((stage): stage is string => Boolean(stage))
          .map(Number),
      );
      const take = (value: string): string => {
        const limit = Math.min(MAX_CONFLICT_DIFF_LENGTH, Math.max(0, remaining));
        const [bounded, wasTruncated] = boundedDiff(value, limit);
        remaining -= bounded.length;
        truncated ||= wasTruncated;
        return bounded;
      };
      conflicts.push({
        path,
        kind: conflictKind(stages),
        baseDiff: take(baseResult.stdout),
        packageDiff: take(packageResult.stdout),
        conflictDiff: take(conflictResult.stdout),
      });
    }
    return { conflicts, truncated };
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

  async merge(
    dispatch: DispatchRecord,
    preparation?: MergePreparation,
  ): Promise<string> {
    const evaluation = await this.evaluate(dispatch);
    if (evaluation.status !== "ready") {
      throw new Error(evaluation.detail);
    }
    const [base, managed] = await Promise.all([
      this.registry.resolve(dispatch.baseWorktreeId),
      this.registry.resolve(dispatch.worktreeId),
    ]);
    if (
      preparation &&
      (
        preparation.baseHead !== base.selected.head ||
        preparation.packageHead !== managed.selected.head ||
        preparation.conflicts.length > 0
      )
    ) {
      throw new Error("The merge preparation is stale; check conflicts again");
    }
    try {
      await this.runGit(base.selected.root, [
        "merge-base",
        "--is-ancestor",
        managed.selected.head,
        base.selected.head,
      ]);
      return base.selected.head;
    } catch {
      // The exact package commit is not integrated; check for a prior cherry-pick below.
    }
    if (await this.isPackagePatchIntegrated(
      base.selected.root,
      base.selected.head,
      managed.selected.head,
      dispatch.repositoryHead,
    )) {
      return base.selected.head;
    }
    const canFastForward = await this.runGit(base.selected.root, [
      "merge-base",
      "--is-ancestor",
      base.selected.head,
      managed.selected.head,
    ]).then(() => true).catch(() => false);
    if (canFastForward) {
      await this.runGit(base.selected.root, [
        "merge",
        "--ff-only",
        managed.selected.head,
      ]);
    } else {
      try {
        await this.runGit(base.selected.root, [
          "cherry-pick",
          managed.selected.head,
        ]);
      } catch (error) {
        await this.runGit(base.selected.root, ["cherry-pick", "--abort"])
          .catch(() => undefined);
        throw error;
      }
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
