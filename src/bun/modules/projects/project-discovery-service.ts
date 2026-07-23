import { basename } from "node:path";
import type { DiscoveredProject } from "../../../shared/contracts";
import type {
  ProjectDiscovery,
  ProjectDiscoveryAdapters,
  WorkspaceHistoryItem,
  WorkspaceHistorySource,
} from "./ports";
import { mapConcurrent } from "./map-concurrent";

interface ResolvedHistoryProject {
  repositoryKey: string;
  project: DiscoveredProject;
}

const PROBE_CONCURRENCY = 8;

export class ProjectDiscoveryService implements ProjectDiscovery {
  constructor(
    private readonly client: WorkspaceHistorySource,
    private readonly adapters: ProjectDiscoveryAdapters,
  ) {}

  async discover(): Promise<DiscoveredProject[]> {
    const codex = await this.adapters.resolveCodex();
    const history = await this.client.listWorkspaceHistory(codex.command);
    const projects = new Map<string, DiscoveredProject>();
    const resolved = await mapConcurrent(
      history,
      PROBE_CONCURRENCY,
      (item) => this.resolveHistoryItem(item),
    );
    for (const item of resolved) {
      if (!item) {
        continue;
      }
      const previous = projects.get(item.repositoryKey);
      if (!previous || item.project.lastUsedAt > previous.lastUsedAt) {
        projects.set(item.repositoryKey, item.project);
      }
    }
    return [...projects.values()].sort((left, right) =>
      right.lastUsedAt.localeCompare(left.lastUsedAt),
    );
  }

  private async resolveHistoryItem(
    item: WorkspaceHistoryItem,
  ): Promise<ResolvedHistoryProject | null> {
    try {
      const result = await this.adapters.probe(item.cwd);
      if (
        result.kind !== "git" ||
        !result.commonDirectory ||
        !result.mainWorktreeRoot
      ) {
        return null;
      }
      return {
        repositoryKey: result.commonDirectory,
        project: {
          path: result.mainWorktreeRoot,
          name: basename(result.mainWorktreeRoot),
          originUrl: item.originUrl,
          lastUsedAt: new Date(item.updatedAt * 1_000).toISOString(),
        },
      };
    } catch {
      return null;
    }
  }
}
