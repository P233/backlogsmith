import { basename } from "node:path";
import type { DiscoveredProject } from "../shared/rpc";
import {
  type CodexWorkspaceHistoryItem,
  resolveCodexCli,
} from "./codex";
import { probeProject, type ProjectProbeResult } from "./project-probe";

interface ProjectDiscoveryDependencies {
  probe?: (path: string) => Promise<ProjectProbeResult>;
  resolveCodex?: typeof resolveCodexCli;
}

interface WorkspaceHistorySource {
  listWorkspaceHistory(command: string): Promise<CodexWorkspaceHistoryItem[]>;
}

interface ResolvedHistoryProject {
  repositoryKey: string;
  project: DiscoveredProject;
}

const PROBE_CONCURRENCY = 8;

async function mapConcurrent<T, R>(
  values: T[],
  concurrency: number,
  operation: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await operation(values[index]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export class ProjectDiscoveryService {
  private readonly probe: (path: string) => Promise<ProjectProbeResult>;
  private readonly resolveCodex: typeof resolveCodexCli;

  constructor(
    private readonly client: WorkspaceHistorySource,
    dependencies: ProjectDiscoveryDependencies = {},
  ) {
    this.probe = dependencies.probe ?? probeProject;
    this.resolveCodex = dependencies.resolveCodex ?? resolveCodexCli;
  }

  async discover(): Promise<DiscoveredProject[]> {
    const codex = await this.resolveCodex();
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
    item: CodexWorkspaceHistoryItem,
  ): Promise<ResolvedHistoryProject | null> {
    try {
      const result = await this.probe(item.cwd);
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
