import type {
  InspectedRepository,
  InspectedWorktree,
  ProjectRecord,
  WorktreeContext,
  WorktreeRecord,
} from "../../../shared/contracts";
import { mapConcurrent } from "./map-concurrent";
import type { ProjectRefreshFailure, RegisteredProject } from "./model";
import type {
  ProjectCatalogRegistry,
  ProjectRegistryAdapters,
  ProjectRegistryStore,
} from "./ports";

const PROJECT_REFRESH_CONCURRENCY = 4;

interface ProjectRegistryDependencies extends ProjectRegistryAdapters {
  createId?: () => string;
  now?: () => Date;
}

function findExistingWorktree(
  existing: WorktreeRecord[],
  inspected: InspectedWorktree,
): WorktreeRecord | undefined {
  return inspected.gitDirectory.length > 0
    ? existing.find((worktree) => worktree.gitDirectory === inspected.gitDirectory)
    : existing.find((worktree) => worktree.root === inspected.root);
}

function toContext(project: ProjectRecord, worktree: WorktreeRecord): WorktreeContext {
  return {
    repositoryId: project.repository.id,
    worktreeId: worktree.id,
    root: worktree.root,
    name: project.repository.name,
    branch: worktree.branch,
    head: worktree.head,
    dirty: worktree.dirty,
  };
}

export class ProjectRegistryService implements ProjectCatalogRegistry {
  private readonly createId: () => string;
  private readonly inspect: (path: string) => Promise<InspectedRepository>;
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly now: () => Date;

  constructor(
    private readonly store: ProjectRegistryStore,
    dependencies: ProjectRegistryDependencies,
  ) {
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.inspect = dependencies.inspect;
    this.now = dependencies.now ?? (() => new Date());
  }

  list(): ProjectRecord[] {
    return this.store.listProjects();
  }

  async refreshRegistered(): Promise<ProjectRefreshFailure[]> {
    return await this.runMutation(() => this.refreshRegisteredProjects());
  }

  async forgetByRoot(repositoryId: string, root: string): Promise<void> {
    await this.runMutation(async () => {
      this.store.deleteWorktreeByRoot(repositoryId, root);
    });
  }

  async markMissingByRoot(repositoryId: string, root: string): Promise<void> {
    await this.runMutation(async () => {
      this.store.markWorktreeMissingByRoot(repositoryId, root);
    });
  }

  read(worktreeId: string): RegisteredProject | null {
    const worktree = this.store.getWorktree(worktreeId);
    if (!worktree) {
      return null;
    }
    const project = this.store.getProject(worktree.repositoryId);
    return project ? { project, selected: toContext(project, worktree) } : null;
  }

  async register(path: string): Promise<RegisteredProject> {
    return await this.runMutation(() => this.registerProject(path));
  }

  async resolve(worktreeId: string): Promise<RegisteredProject> {
    return await this.runMutation(async () => {
      const worktree = this.store.getWorktree(worktreeId);
      if (!worktree) {
        throw new Error("The selected worktree no longer exists in BacklogSmith");
      }
      if (worktree.state !== "available") {
        throw new Error(`The selected worktree is ${worktree.state}`);
      }
      const refreshed = await this.registerProject(worktree.root);
      const selected = refreshed.project.worktrees.find(
        (item) => item.id === worktreeId,
      );
      if (!selected || selected.state !== "available") {
        throw new Error("The selected worktree is no longer available");
      }
      return {
        project: refreshed.project,
        selected: toContext(refreshed.project, selected),
      };
    });
  }

  private async refreshRegisteredProjects(): Promise<ProjectRefreshFailure[]> {
    const candidates = this.list().flatMap((project) => {
      const worktree = project.worktrees.find(
        (item) => item.isMain && item.state === "available",
      ) ?? project.worktrees.find((item) => item.state === "available");
      return worktree ? [{ project, root: worktree.root }] : [];
    });
    const results = await mapConcurrent(
      candidates,
      PROJECT_REFRESH_CONCURRENCY,
      async ({ project, root }): Promise<ProjectRefreshFailure | null> => {
        try {
          await this.registerProject(root);
          return null;
        } catch (error) {
          return {
            message: error instanceof Error ? error.message : String(error),
            repositoryId: project.repository.id,
            repositoryName: project.repository.name,
          };
        }
      },
    );
    return results.filter((result): result is ProjectRefreshFailure => result !== null);
  }

  private async registerProject(path: string): Promise<RegisteredProject> {
    const inspected = await this.inspect(path);
    const timestamp = this.now().toISOString();
    const existing = this.store.findRepositoryByCommonDirectory(
      inspected.commonDirectory,
    );
    const repositoryId = existing?.repository.id ?? this.createId();
    const currentWorktrees = inspected.worktrees.map((worktree) => {
      const previous = findExistingWorktree(existing?.worktrees ?? [], worktree);
      return {
        id: previous?.id ?? this.createId(),
        repositoryId,
        root: worktree.root,
        gitDirectory: worktree.gitDirectory || previous?.gitDirectory || "",
        branch: worktree.branch,
        head: worktree.head,
        dirty: worktree.dirty,
        state: worktree.state,
        isMain: worktree.isMain,
        lastSeenAt: timestamp,
      } satisfies WorktreeRecord;
    });
    const currentIds = new Set(currentWorktrees.map((worktree) => worktree.id));
    const missingWorktrees = (existing?.worktrees ?? [])
      .filter((worktree) => !currentIds.has(worktree.id))
      .map((worktree) => ({ ...worktree, state: "missing" as const }));
    const project: ProjectRecord = {
      repository: {
        id: repositoryId,
        name: inspected.name,
        commonDirectory: inspected.commonDirectory,
        originUrl: inspected.originUrl,
        createdAt: existing?.repository.createdAt ?? timestamp,
        updatedAt: timestamp,
      },
      worktrees: [...currentWorktrees, ...missingWorktrees],
    };
    this.store.saveProject(project);
    const selected = currentWorktrees.find(
      (worktree) => worktree.root === inspected.selectedRoot,
    );
    if (!selected || selected.state !== "available") {
      throw new Error("The selected Git worktree is not available");
    }
    return { project, selected: toContext(project, selected) };
  }

  private runMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(operation);
    this.mutationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
