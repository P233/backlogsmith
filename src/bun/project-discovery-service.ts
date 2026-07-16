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
    for (const item of history) {
      const project = await this.resolveHistoryItem(item);
      if (!project) {
        continue;
      }
      const previous = projects.get(project.path);
      if (!previous || project.lastUsedAt > previous.lastUsedAt) {
        projects.set(project.path, project);
      }
    }
    return [...projects.values()].sort((left, right) =>
      right.lastUsedAt.localeCompare(left.lastUsedAt),
    );
  }

  private async resolveHistoryItem(
    item: CodexWorkspaceHistoryItem,
  ): Promise<DiscoveredProject | null> {
    try {
      const result = await this.probe(item.cwd);
      if (result.kind !== "git" || !result.gitRoot) {
        return null;
      }
      return {
        path: result.gitRoot,
        name: basename(result.gitRoot),
        originUrl: item.originUrl,
        lastUsedAt: new Date(item.updatedAt * 1_000).toISOString(),
      };
    } catch {
      return null;
    }
  }
}
