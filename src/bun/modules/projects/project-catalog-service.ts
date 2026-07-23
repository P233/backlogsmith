import type {
  DiscoveredProject,
  ProjectCatalogIssue,
  ProjectCatalogState,
  ProjectRecord,
} from "../../../shared/contracts";
import type { ProjectRefreshFailure, RegisteredProject } from "./model";
import type {
  ProjectCatalogRegistry,
  ProjectDiscovery,
  ProjectSelectionStore,
} from "./ports";

interface ProjectCatalogDependencies {
  now?: () => Date;
}

export interface ProjectCatalogSnapshot {
  catalog: ProjectCatalogState;
  discoveredProjects: DiscoveredProject[];
  projects: ProjectRecord[];
  selected: RegisteredProject | null;
}

function availableSelection(
  registered: RegisteredProject | null,
): RegisteredProject | null {
  if (!registered) {
    return null;
  }
  const selected = registered.project.worktrees.find(
    (worktree) => worktree.id === registered.selected.worktreeId,
  );
  return selected?.state === "available" ? registered : null;
}

function refreshFailureIssue(failure: ProjectRefreshFailure): ProjectCatalogIssue {
  return {
    source: "registered",
    message: `${failure.repositoryName}: ${failure.message}`,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class ProjectCatalogService {
  private readonly now: () => Date;
  private discoveredProjects: DiscoveredProject[] = [];
  private mutationTail: Promise<void> = Promise.resolve();
  private refreshPromise: Promise<void> | null = null;
  private selectedWorktreeId: string | null;
  private shuttingDown = false;
  private state: ProjectCatalogState = {
    status: "idle",
    issues: [],
    lastRefreshedAt: null,
  };

  constructor(
    private readonly store: ProjectSelectionStore,
    private readonly discovery: ProjectDiscovery,
    private readonly registry: ProjectCatalogRegistry,
    dependencies: ProjectCatalogDependencies = {},
  ) {
    this.now = dependencies.now ?? (() => new Date());
    const persistedSelection = this.store.getSelectedWorktreeId();
    const restored = persistedSelection
      ? availableSelection(this.registry.read(persistedSelection))
      : null;
    this.selectedWorktreeId = restored?.selected.worktreeId ?? null;
    if (persistedSelection && !restored) {
      this.store.saveSelectedWorktreeId(null);
    }
  }

  getSnapshot(): ProjectCatalogSnapshot {
    const selected = this.selectedWorktreeId
      ? availableSelection(this.registry.read(this.selectedWorktreeId))
      : null;
    return {
      catalog: {
        ...this.state,
        issues: [...this.state.issues],
      },
      discoveredProjects: this.discoveredProjects,
      projects: this.registry.list(),
      selected,
    };
  }

  async refresh(): Promise<void> {
    this.assertRunning();
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    this.state = { ...this.state, status: "refreshing", issues: [] };
    const refresh = this.executeRefresh();
    this.refreshPromise = refresh;
    try {
      await refresh;
    } finally {
      if (this.refreshPromise === refresh) {
        this.refreshPromise = null;
      }
    }
  }

  async open(path: string): Promise<RegisteredProject> {
    this.assertRunning();
    return await this.runMutation(async () => {
      const registered = await this.registry.register(path);
      this.select(registered);
      return registered;
    });
  }

  async selectWorktree(worktreeId: string): Promise<RegisteredProject> {
    this.assertRunning();
    return await this.runMutation(async () => {
      const registered = await this.registry.resolve(worktreeId);
      this.select(registered);
      return registered;
    });
  }

  async resolveSelected(): Promise<RegisteredProject | null> {
    this.assertRunning();
    return await this.runMutation(async () => {
      const worktreeId = this.selectedWorktreeId;
      if (!worktreeId) {
        return null;
      }
      try {
        const registered = await this.registry.resolve(worktreeId);
        this.select(registered);
        return registered;
      } catch (error) {
        if (
          this.selectedWorktreeId === worktreeId &&
          this.selectionIsUnavailable(worktreeId)
        ) {
          this.clearSelection();
        }
        throw error;
      }
    });
  }

  async prepareForShutdown(): Promise<void> {
    this.shuttingDown = true;
    await Promise.allSettled([
      this.mutationTail,
      ...(this.refreshPromise ? [this.refreshPromise] : []),
    ]);
  }

  private select(registered: RegisteredProject): void {
    const worktreeId = registered.selected.worktreeId;
    this.store.saveSelectedWorktreeId(worktreeId);
    this.selectedWorktreeId = worktreeId;
  }

  private clearSelection(): void {
    this.store.saveSelectedWorktreeId(null);
    this.selectedWorktreeId = null;
  }

  private selectionIsUnavailable(worktreeId: string): boolean {
    try {
      return !availableSelection(this.registry.read(worktreeId));
    } catch {
      return false;
    }
  }

  private assertRunning(): void {
    if (this.shuttingDown) {
      throw new Error("Project catalog is shutting down");
    }
  }

  private runMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(operation);
    this.mutationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async executeRefresh(): Promise<void> {
    const registeredRefresh = this.runMutation(async () => {
      const failures = await this.registry.refreshRegistered();
      if (
        this.selectedWorktreeId &&
        !availableSelection(this.registry.read(this.selectedWorktreeId))
      ) {
        this.clearSelection();
      }
      return failures;
    });
    const [registeredResult, discoveryResult] = await Promise.allSettled([
      registeredRefresh,
      this.discovery.discover(),
    ]);
    const issues: ProjectCatalogIssue[] = [];
    if (registeredResult.status === "fulfilled") {
      issues.push(...registeredResult.value.map(refreshFailureIssue));
    } else {
      issues.push({
        source: "registered",
        message: errorMessage(registeredResult.reason),
      });
    }
    if (discoveryResult.status === "fulfilled") {
      this.discoveredProjects = discoveryResult.value;
    } else {
      issues.push({
        source: "discovery",
        message: errorMessage(discoveryResult.reason),
      });
    }
    const successfulSources = Number(registeredResult.status === "fulfilled") +
      Number(discoveryResult.status === "fulfilled");
    this.state = {
      status: issues.length === 0
        ? "ready"
        : successfulSources > 0
        ? "partial"
        : "error",
      issues,
      lastRefreshedAt: this.now().toISOString(),
    };
  }
}
